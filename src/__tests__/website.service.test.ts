// src/__tests__/website.service.test.ts
// Unit tests for URL validation, SSRF/IP-pinning, unsafe redirects, and HTML extraction.

import { EventEmitter } from 'events';
import dns from 'dns/promises';
import https from 'https';
import {
  extractWebpageContent,
  fetchWebpageHtml,
  isUnsafeIp,
  resolveAndPinHost,
  UnsafeUrlError,
  validateAndNormalizeUrl,
} from '../services/website.service';

describe('website.service SSRF and URL validation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes valid HTTP/HTTPS URLs and strips hash fragments', () => {
    expect(validateAndNormalizeUrl('HTTPS://Docs.Example.COM:443/guide#intro')).toBe(
      'https://docs.example.com/guide'
    );
    expect(validateAndNormalizeUrl('http://example.com/docs?page=2#top')).toBe(
      'http://example.com/docs?page=2'
    );
  });

  it('rejects unsupported schemes, credentials, localhost, and internal hostnames', () => {
    expect(() => validateAndNormalizeUrl('file:///etc/passwd')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('ftp://example.com/file')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('javascript:alert(1)')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('https://user:pass@example.com')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('http://localhost:3000')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('http://service.internal/api')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('http://printer.local')).toThrow(UnsafeUrlError);
    expect(() => validateAndNormalizeUrl('http://metadata.google.internal')).toThrow(UnsafeUrlError);
  });

  it('detects unsafe IPv4 and IPv6 addresses while allowing public IPs', () => {
    expect(isUnsafeIp('127.0.0.1')).toBe(true);
    expect(isUnsafeIp('10.0.0.5')).toBe(true);
    expect(isUnsafeIp('172.16.0.1')).toBe(true);
    expect(isUnsafeIp('192.168.1.1')).toBe(true);
    expect(isUnsafeIp('169.254.169.254')).toBe(true);
    expect(isUnsafeIp('100.64.0.1')).toBe(true);
    expect(isUnsafeIp('0.0.0.0')).toBe(true);
    expect(isUnsafeIp('::1')).toBe(true);
    expect(isUnsafeIp('fe80::1')).toBe(true);
    expect(isUnsafeIp('fc00::1')).toBe(true);
    expect(isUnsafeIp('::ffff:127.0.0.1')).toBe(true);
    expect(isUnsafeIp('::ffff:7f00:1')).toBe(true);

    expect(isUnsafeIp('93.184.216.34')).toBe(false);
    expect(isUnsafeIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('rejects hostnames whose DNS records resolve to private IPs', async () => {
    jest.spyOn(dns, 'lookup').mockResolvedValueOnce([
      { address: '169.254.169.254', family: 4 },
    ] as never);

    await expect(resolveAndPinHost('evil-rebind.example.com')).rejects.toThrow(
      UnsafeUrlError
    );
  });

  it('pins the validated public IP on socket lookup while preserving TLS servername and Host', async () => {
    jest.spyOn(dns, 'lookup').mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 },
    ] as never);

    let capturedOptions: https.RequestOptions | undefined;
    jest.spyOn(https, 'request').mockImplementation(((
      options: https.RequestOptions,
      cb: (res: EventEmitter) => void
    ) => {
      capturedOptions = options;
      const req = new EventEmitter() as EventEmitter & {
        setTimeout: jest.Mock;
        end: jest.Mock;
        destroy: jest.Mock;
      };
      req.setTimeout = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          resume: jest.Mock;
          destroy: jest.Mock;
        };
        res.statusCode = 200;
        res.headers = { 'content-type': 'text/html; charset=utf-8' };
        res.resume = jest.fn();
        res.destroy = jest.fn();
        cb(res);
        res.emit(
          'data',
          Buffer.from(
            '<html><head><title>Pinned Page</title></head><body><main><p>' +
              'Meaningful documentation content that is long enough to pass extraction checks.' +
              ' More details about APIs and usage.' +
              '</p></main></body></html>'
          )
        );
        res.emit('end');
      });
      return req as never;
    }) as never);

    const fetched = await fetchWebpageHtml('https://docs.example.com/guide');

    expect(fetched.finalUrl).toBe('https://docs.example.com/guide');
    expect(capturedOptions?.servername).toBe('docs.example.com');
    expect((capturedOptions?.headers as Record<string, string>)?.Host).toBe('docs.example.com');

    // Verify custom lookup returns the pinned IP directly
    const lookupFn = capturedOptions?.lookup as (
      host: string,
      opts: { all?: boolean },
      cb: (err: Error | null, addrs: Array<{ address: string; family: number }>) => void
    ) => void;
    let pinnedAddresses: Array<{ address: string; family: number }> = [];
    lookupFn('docs.example.com', { all: true }, (_err, addrs) => {
      pinnedAddresses = addrs;
    });
    expect(pinnedAddresses).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('blocks unsafe redirects targeting private/metadata IPs or localhost', async () => {
    jest.spyOn(dns, 'lookup').mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 },
    ] as never);

    jest.spyOn(https, 'request').mockImplementation(((
      _options: https.RequestOptions,
      cb: (res: EventEmitter) => void
    ) => {
      const req = new EventEmitter() as EventEmitter & {
        setTimeout: jest.Mock;
        end: jest.Mock;
        destroy: jest.Mock;
      };
      req.setTimeout = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        const res = new EventEmitter() as EventEmitter & {
          statusCode: number;
          headers: Record<string, string>;
          resume: jest.Mock;
        };
        res.statusCode = 302;
        res.headers = { location: 'http://169.254.169.254/latest/meta-data/' };
        res.resume = jest.fn();
        cb(res);
      });
      return req as never;
    }) as never);

    await expect(fetchWebpageHtml('https://public.example.com/redirect')).rejects.toThrow(
      UnsafeUrlError
    );
  });
});

describe('website.service HTML extraction', () => {
  it('strips navigation, scripts, styles, and footers while preserving main content and title', () => {
    const html = `
      <html>
        <head>
          <title>MakerVerse Guide</title>
          <style>body { color: red; }</style>
        </head>
        <body>
          <header><nav>Home Pricing Login</nav></header>
          <script>console.log("ignore me");</script>
          <main>
            <h1>Getting Started</h1>
            <p>Upload your 3D CAD models in STEP or STL format to receive automated manufacturability feedback and pricing.</p>
          </main>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `;

    const extracted = extractWebpageContent(html, 'https://docs.example.com/start');

    expect(extracted.title).toBe('MakerVerse Guide');
    expect(extracted.text).toContain('Getting Started');
    expect(extracted.text).toContain('Upload your 3D CAD models');
    expect(extracted.text).not.toContain('Home Pricing Login');
    expect(extracted.text).not.toContain('console.log');
    expect(extracted.text).not.toContain('Copyright 2026');
  });

  it('rejects empty or JS-shell pages with insufficient extracted text', () => {
    const jsShell = `
      <html>
        <head><title>App</title></head>
        <body>
          <div id="root"></div>
          <script>window.__INIT__ = true;</script>
        </body>
      </html>
    `;

    expect(() => extractWebpageContent(jsShell, 'https://spa.example.com')).toThrow(
      /meaningful text/i
    );
  });
});
