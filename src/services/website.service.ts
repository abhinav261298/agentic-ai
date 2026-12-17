// src/services/website.service.ts
// Validates website URLs, prevents SSRF (with per-hop DNS validation and IP pinning),
// fetches single-page HTML safely, and extracts meaningful text with cheerio.

import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';
import * as cheerio from 'cheerio';

export const FETCH_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 3;
export const MAX_HTML_BYTES = 2 * 1024 * 1024; // 2 MB
export const MIN_EXTRACTED_CHARS = 100;
const MAX_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
]);

const ALLOWED_CONTENT_TYPES = [
  'text/html',
  'application/xhtml+xml',
  'text/plain',
];

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

export interface FetchedWebpage {
  finalUrl: string;
  contentType: string;
  byteLength: number;
  body: string;
}

export interface ExtractedWebpage {
  title: string;
  text: string;
  charCount: number;
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

function unbracketHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function isUnsafeIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return true;

  const octets = parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b, c] = octets;

  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved)

  return false;
}

function parseIpv6Groups(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  const doubleColonParts = lower.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segmentStr: string): number[] | null => {
    if (!segmentStr) return [];
    const tokens = segmentStr.split(':');
    const groups: number[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.includes('.')) {
        // Dotted IPv4 suffix must appear only at the very end
        if (i !== tokens.length - 1 || net.isIPv4(token) === false) {
          return null;
        }
        const octets = token.split('.').map(Number);
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        groups.push(parseInt(token, 16));
      }
    }

    return groups;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegmentList(doubleColonParts[0]);
  const right = parseSegmentList(doubleColonParts[1]);
  if (!left || !right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function groupsToIpv4(high: number, low: number): string {
  return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
}

function isUnsafeIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  const isAllZeroExceptLast =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (isAllZeroExceptLast && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }

  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
  if (
    (groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0)) ||
    // NAT64 64:ff9b::/96
    (groups[0] === 0x0064 &&
      groups[1] === 0xff9b &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0)
  ) {
    return isUnsafeIpv4(groupsToIpv4(groups[6], groups[7]));
  }

  // NAT64 local-use 64:ff9b:1::/48
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0x0001) {
    return true;
  }

  // fc00::/7 (unique local IPv6)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (link-local) & fec0::/10 (site-local)
  if ((groups[0] & 0xffc0) === 0xfe80 || (groups[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;

  // 2001:db8::/32 (documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  return false;
}

/**
 * Returns true if an IPv4 or IPv6 address is loopback, private, link-local,
 * unspecified, multicast, or otherwise unsafe for outbound server fetches.
 */
export function isUnsafeIp(rawIp: string): boolean {
  if (!rawIp || rawIp.includes('%')) return true;

  const ipVersion = net.isIP(rawIp);
  if (ipVersion === 4) return isUnsafeIpv4(rawIp);
  if (ipVersion === 6) return isUnsafeIpv6(rawIp);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = unbracketHost(hostname).toLowerCase();
  if (!lower) return true;
  if (BLOCKED_HOSTNAMES.has(lower)) return true;
  if (
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  return false;
}

/**
 * Validates and canonicalizes an external HTTP/HTTPS URL.
 * Rejects unsupported schemes, credentials, localhost, internal hostnames, and unsafe literal IPs.
 */
export function validateAndNormalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new UnsafeUrlError('Website URL is required.');
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new UnsafeUrlError(`Website URL must be at most ${MAX_URL_LENGTH} characters.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeUrlError('Please enter a valid HTTP or HTTPS URL (e.g., https://docs.example.com).');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new UnsafeUrlError('URLs containing embedded credentials are not allowed.');
  }

  if (isBlockedHostname(parsed.hostname)) {
    throw new UnsafeUrlError('Localhost and internal hostnames are not allowed.');
  }

  const hostWithoutBrackets = unbracketHost(parsed.hostname);
  if (net.isIP(hostWithoutBrackets) !== 0 && isUnsafeIp(hostWithoutBrackets)) {
    throw new UnsafeUrlError('Private, loopback, or restricted IP addresses are not allowed.');
  }

  parsed.hash = '';
  return parsed.toString();
}

/**
 * Resolves a hostname via DNS and verifies every returned IP is public.
 * Returns pinned IP records so the actual socket connection never re-queries DNS.
 */
export async function resolveAndPinHost(hostname: string): Promise<PinnedAddress[]> {
  if (isBlockedHostname(hostname)) {
    throw new UnsafeUrlError('Localhost and internal hostnames are not allowed.');
  }

  const cleanHost = unbracketHost(hostname);
  const literalVersion = net.isIP(cleanHost);
  if (literalVersion !== 0) {
    if (isUnsafeIp(cleanHost)) {
      throw new UnsafeUrlError('Private, loopback, or restricted IP addresses are not allowed.');
    }
    return [{ address: cleanHost, family: literalVersion as 4 | 6 }];
  }

  const records = await dns.lookup(cleanHost, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Could not resolve hostname "${cleanHost}".`);
  }

  for (const record of records) {
    if (isUnsafeIp(record.address)) {
      throw new UnsafeUrlError(
        `URL hostname "${cleanHost}" resolves to a restricted or private IP address.`
      );
    }
  }

  // Prefer IPv4 first when available for reliable connectivity in local environments.
  const sorted = [...records].sort((a, b) => a.family - b.family);
  return sorted.map((record) => ({
    address: record.address,
    family: record.family as 4 | 6,
  }));
}

function createPinnedLookup(pinned: PinnedAddress[]): net.LookupFunction {
  return (_hostname, options, callback) => {
    if (options && options.all) {
      (callback as unknown as (err: NodeJS.ErrnoException | null, addresses: PinnedAddress[]) => void)(
        null,
        pinned
      );
      return;
    }

    const requestedFamily =
      options && (options.family === 4 || options.family === 6)
        ? options.family
        : undefined;
    const match = requestedFamily
      ? pinned.find((item) => item.family === requestedFamily) ?? pinned[0]
      : pinned[0];

    callback(null, match.address, match.family);
  };
}

function isAllowedContentType(contentTypeHeader: string): boolean {
  const mime = contentTypeHeader.split(';')[0].trim().toLowerCase();
  if (!mime) return true; // Some servers omit Content-Type on simple HTML
  return ALLOWED_CONTENT_TYPES.includes(mime);
}

interface SingleHopResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  bodyBuffer: Buffer;
}

function performPinnedHttpRequest(
  targetUrl: URL,
  pinned: PinnedAddress[],
  timeoutMs: number
): Promise<SingleHopResponse> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const cleanHost = unbracketHost(targetUrl.hostname);
    const port = targetUrl.port
      ? parseInt(targetUrl.port, 10)
      : isHttps
        ? 443
        : 80;

    let settled = false;
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(
      {
        hostname: cleanHost,
        port,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: 'GET',
        lookup: createPinnedLookup(pinned),
        ...(isHttps && net.isIP(cleanHost) === 0 && { servername: cleanHost }),
        headers: {
          Host: targetUrl.host,
          'User-Agent': 'KnowledgeAssistantBot/1.0',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;

        if (REDIRECT_STATUS_CODES.has(statusCode)) {
          res.resume();
          if (!settled) {
            settled = true;
            resolve({
              statusCode,
              headers: res.headers,
              bodyBuffer: Buffer.alloc(0),
            });
          }
          return;
        }

        const contentLengthRaw = res.headers['content-length'];
        if (contentLengthRaw) {
          const contentLength = Number(contentLengthRaw);
          if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BYTES) {
            res.destroy();
            finishError(
              new Error(`Webpage exceeds the ${MAX_HTML_BYTES / (1024 * 1024)} MB response limit.`)
            );
            return;
          }
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;

        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > MAX_HTML_BYTES) {
            res.destroy();
            finishError(
              new Error(`Webpage exceeds the ${MAX_HTML_BYTES / (1024 * 1024)} MB response limit.`)
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (!settled) {
            settled = true;
            resolve({
              statusCode,
              headers: res.headers,
              bodyBuffer: Buffer.concat(chunks),
            });
          }
        });

        res.on('error', (err) => {
          finishError(err instanceof Error ? err : new Error('Failed reading webpage response.'));
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
    });

    req.on('error', (err) => {
      finishError(err instanceof Error ? err : new Error('Failed to connect to website.'));
    });

    req.end();
  });
}

/**
 * Fetches a single webpage safely:
 *   - Validates scheme, hostnames, and DNS resolutions on initial URL and every redirect.
 *   - Pins resolved public IPs on the underlying socket while preserving TLS SNI and Host.
 *   - Enforces timeout, redirect cap, Content-Type, and max response size.
 */
export async function fetchWebpageHtml(
  normalizedUrl: string,
  options: { timeoutMs?: number; maxRedirects?: number } = {}
): Promise<FetchedWebpage> {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  let currentUrl = validateAndNormalizeUrl(normalizedUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsedUrl = new URL(currentUrl);
    const pinned = await resolveAndPinHost(parsedUrl.hostname);
    const response = await performPinnedHttpRequest(parsedUrl, pinned, timeoutMs);

    if (REDIRECT_STATUS_CODES.has(response.statusCode)) {
      const location = response.headers.location;
      if (!location) {
        throw new Error(`Website returned redirect (${response.statusCode}) without a Location header.`);
      }
      if (hop >= maxRedirects) {
        throw new Error(`Too many redirects (maximum ${maxRedirects} allowed).`);
      }

      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = validateAndNormalizeUrl(nextUrl);
      continue;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Website returned HTTP ${response.statusCode}.`);
    }

    const contentType = String(response.headers['content-type'] ?? '');
    if (!isAllowedContentType(contentType)) {
      throw new Error(
        `Unsupported content type "${contentType.split(';')[0]}". Only HTML and plain text webpages are supported.`
      );
    }

    return {
      finalUrl: currentUrl,
      contentType,
      byteLength: response.bodyBuffer.length,
      body: response.bodyBuffer.toString('utf-8'),
    };
  }

  throw new Error(`Too many redirects (maximum ${maxRedirects} allowed).`);
}

function buildFallbackTitle(pageUrl: string): string {
  try {
    const u = new URL(pageUrl);
    const suffix = u.pathname && u.pathname !== '/' ? u.pathname : '';
    return `${u.hostname}${suffix}`.slice(0, 140);
  } catch {
    return pageUrl.slice(0, 140);
  }
}

/**
 * Extracts title and meaningful body text from HTML (or plain text),
 * stripping navigation, scripts, styles, headers, footers, and boilerplate.
 */
export function extractWebpageContent(
  rawBody: string,
  pageUrl: string,
  contentType = 'text/html'
): ExtractedWebpage {
  const mime = contentType.split(';')[0].trim().toLowerCase();

  if (mime === 'text/plain') {
    const normalized = rawBody
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (normalized.length < MIN_EXTRACTED_CHARS) {
      throw new Error(
        'Webpage contains too little meaningful text to index (minimum 100 characters).'
      );
    }

    return {
      title: buildFallbackTitle(pageUrl),
      text: normalized,
      charCount: normalized.length,
    };
  }

  const $ = cheerio.load(rawBody);
  const rawTitle = $('title').first().text().replace(/\s+/g, ' ').trim();
  const title = rawTitle ? rawTitle.slice(0, 180) : buildFallbackTitle(pageUrl);

  $(
    [
      'script',
      'style',
      'noscript',
      'svg',
      'canvas',
      'iframe',
      'template',
      'nav',
      'header',
      'footer',
      'aside',
      'form',
      'button',
      '[role="navigation"]',
      '[role="banner"]',
      '[role="contentinfo"]',
      '[aria-hidden="true"]',
    ].join(', ')
  ).remove();

  // Preserve clear line boundaries across block elements before reading text
  $('br').replaceWith('\n');
  $('p, div, section, article, li, h1, h2, h3, h4, h5, h6, tr, pre, blockquote').each(
    (_idx, el) => {
      $(el).append('\n');
    }
  );

  const mainContainer = $('main, article, [role="main"]').first();
  const mainText = mainContainer.length > 0 ? mainContainer.text() : '';
  const bodyText = $('body').length > 0 ? $('body').text() : $.root().text();
  const chosenRaw = mainText.trim().length >= MIN_EXTRACTED_CHARS ? mainText : bodyText;

  const cleanedText = chosenRaw
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleanedText.length < MIN_EXTRACTED_CHARS) {
    throw new Error(
      'Could not extract enough meaningful text from this webpage. Empty or JavaScript-rendered pages are not supported.'
    );
  }

  return {
    title,
    text: cleanedText,
    charCount: cleanedText.length,
  };
}
