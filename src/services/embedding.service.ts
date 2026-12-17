// src/services/embedding.service.ts
// Generates vector embeddings using Google's dedicated embedding model.
//
// IMPORTANT DISTINCTION:
//   gemini-3.5-flash-lite   → generateContent  → produces TEXT (answers, summaries)
//   gemini-embedding-001    → embedContent     → produces VECTORS (float arrays)
//
// These are completely different operations on different model endpoints.
// The text generation model CANNOT produce usable embeddings for similarity search.

import { GoogleGenAI } from '@google/genai';
import { config } from '../config';

// Reuse the same GoogleGenAI client pattern from gemini.service.ts
// Force v1 API — v1beta doesn't reliably serve the embedding models on this key.
const ai = new GoogleGenAI({
  apiKey: config.gemini.apiKey,
  httpOptions: { apiVersion: 'v1' },
});

// The embedding model returns 3072-dimensional vectors.
// This constant documents the expected size so other modules can reference it.
export const EMBEDDING_DIMENSION = 3072;

/**
 * Generate an embedding vector for a single piece of text.
 *
 * HOW IT WORKS:
 *   We call the embedContent endpoint with our chunk text.
 *   Gemini converts the text into a 3072-float array — a point in
 *   high-dimensional space where semantically similar texts are geometrically
 *   close to each other. This is what enables similarity search later.
 *
 * @param text - The text to embed (one document chunk)
 * @returns    - Array of 3072 floats (the embedding vector)
 */
export async function embedText(text: string): Promise<number[]> {
  const response = await ai.models.embedContent({
    model: config.gemini.embeddingModel,
    contents: text,
  });

  const values = response.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error(`Embedding API returned no values for model: ${config.gemini.embeddingModel}`);
  }

  return values;
}

/**
 * Embed multiple texts sequentially with a small delay between calls.
 *
 * WHY NOT PARALLEL (Promise.all)?
 *   The free-tier Gemini API has rate limits (requests per minute).
 *   Firing all chunks in parallel would hit the limit and cause 429 errors.
 *   Sequential embedding with a delay is slower but reliable and free-tier safe.
 *
 * WHY NOT batchEmbedContents?
 *   The @google/genai SDK v2 exposes asyncBatchEmbedContent for large batches,
 *   but it's asynchronous (returns a job ID, not immediate results).
 *   For a small document like makerverse.txt (< 20 chunks), sequential is simpler.
 *
 * @param texts         - Array of chunk texts to embed
 * @param delayMs       - Milliseconds to wait between API calls (default: 500ms)
 * @returns             - Array of embedding vectors, same order as input texts
 */
export async function embedTexts(
  texts: string[],
  delayMs = 500
): Promise<number[][]> {
  const embeddings: number[][] = [];

  for (let i = 0; i < texts.length; i++) {
    console.log(`  Embedding chunk ${i + 1}/${texts.length}...`);
    const embedding = await embedText(texts[i]);
    embeddings.push(embedding);

    // Throttle: skip delay after the last item
    if (i < texts.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return embeddings;
}

function isRateLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return msg.includes('429') || msg.includes('rate') || msg.includes('resource_exhausted');
}

/**
 * Extracts retry wait time from Gemini 429 error payloads (e.g. "retryDelay":"32s"
 * or "Please retry in 32.312s"), adding a small buffer. Defaults to 35s if absent.
 */
export function parseRetryDelayMs(err: unknown): number {
  const DEFAULT_WAIT_MS = 35_000;
  const MIN_WAIT_MS = 5_000;
  const MAX_WAIT_MS = 90_000;

  if (!(err instanceof Error)) return DEFAULT_WAIT_MS;

  const match =
    err.message.match(/retryDelay["']?\s*:\s*["'](\d+(?:\.\d+)?)s/i) ??
    err.message.match(/retry in\s+(\d+(?:\.\d+)?)s/i);

  if (!match) return DEFAULT_WAIT_MS;

  const parsedSeconds = parseFloat(match[1]);
  if (!Number.isFinite(parsedSeconds) || parsedSeconds <= 0) {
    return DEFAULT_WAIT_MS;
  }

  const withBufferMs = Math.ceil(parsedSeconds) * 1000 + 2000;
  return Math.min(Math.max(withBufferMs, MIN_WAIT_MS), MAX_WAIT_MS);
}

async function embedBatchWithRetry(
  batch: string[],
  maxRetries = 3
): Promise<number[][]> {
  let attempt = 0;
  while (true) {
    try {
      const response = await ai.models.embedContent({
        model: config.gemini.embeddingModel,
        contents: batch,
      });

      const vectors = (response.embeddings ?? []).map((item) => item.values ?? []);
      if (vectors.length !== batch.length) {
        throw new Error(
          `Embedding API returned ${vectors.length} vectors for a batch of ${batch.length} chunks.`
        );
      }

      for (const vec of vectors) {
        if (vec.length !== EMBEDDING_DIMENSION) {
          throw new Error(
            `Expected ${EMBEDDING_DIMENSION}-dim embedding vector, got ${vec.length}.`
          );
        }
      }

      return vectors;
    } catch (err: unknown) {
      if (attempt < maxRetries && isRateLimitError(err)) {
        attempt++;
        const waitMs = parseRetryDelayMs(err);
        console.log(
          `[Embeddings] Rate limit hit (429). Waiting ${Math.round(waitMs / 1000)}s before retry ${attempt}/${maxRetries}...`
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Embeds an array of chunk texts in batches using the existing Gemini client and model.
 * Supports an optional per-batch callback so callers can persist progress incrementally.
 */
export async function embedTextsInBatches(
  texts: string[],
  batchSize = 10,
  delayMs = 1500,
  onBatchCompleted?: (batchVectors: number[][], batchStartIndex: number) => Promise<void>
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const totalBatches = Math.ceil(texts.length / batchSize);
  const allEmbeddings: number[][] = [];

  for (let start = 0; start < texts.length; start += batchSize) {
    const batchNumber = Math.floor(start / batchSize) + 1;
    const batch = texts.slice(start, start + batchSize);
    console.log(
      `[Embeddings] Processing batch ${batchNumber}/${totalBatches} (${batch.length} chunk${batch.length === 1 ? '' : 's'})`
    );

    const batchVectors = await embedBatchWithRetry(batch);
    if (onBatchCompleted) {
      await onBatchCompleted(batchVectors, start);
    }
    allEmbeddings.push(...batchVectors);

    if (start + batchSize < texts.length && delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return allEmbeddings;
}
