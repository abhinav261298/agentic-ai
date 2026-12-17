// src/services/chunking.service.ts
// Reusable token-based text chunking service built on @langchain/textsplitters.
// Independent of PDF parsing so it can be reused for website ingestion later.

import { TokenTextSplitter } from '@langchain/textsplitters';
import { ExtractedPage, TextChunk } from '../types';

export const DEFAULT_CHUNK_SIZE_TOKENS = 800;
export const DEFAULT_CHUNK_OVERLAP_TOKENS = 120;

export interface ChunkingOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

function createSplitter(options: ChunkingOptions = {}): TokenTextSplitter {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE_TOKENS;
  const chunkOverlap = options.chunkOverlap ?? DEFAULT_CHUNK_OVERLAP_TOKENS;

  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error('chunkSize must be a positive integer.');
  }
  if (!Number.isInteger(chunkOverlap) || chunkOverlap < 0 || chunkOverlap >= chunkSize) {
    throw new Error('chunkOverlap must be a non-negative integer smaller than chunkSize.');
  }

  return new TokenTextSplitter({
    chunkSize,
    chunkOverlap,
  });
}

/**
 * Splits a single block of plain text into token-bounded chunks.
 */
export async function chunkText(
  text: string,
  options: ChunkingOptions = {}
): Promise<string[]> {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const splitter = createSplitter(options);
  const chunks = await splitter.splitText(trimmed);
  return chunks.map((chunk) => chunk.trim()).filter((chunk) => chunk.length > 0);
}

/**
 * Splits each page independently so every chunk retains an accurate single pageNumber.
 * Assigns sequential document-wide chunkIndex values (0..N-1).
 */
export async function chunkPages(
  pages: ExtractedPage[],
  options: ChunkingOptions = {}
): Promise<TextChunk[]> {
  const splitter = createSplitter(options);
  const result: TextChunk[] = [];
  let nextChunkIndex = 0;

  for (const page of pages) {
    const trimmed = page.text.trim();
    if (!trimmed) continue;

    const pageChunks = await splitter.splitText(trimmed);
    for (const rawChunk of pageChunks) {
      const text = rawChunk.trim();
      if (!text) continue;

      result.push({
        chunkIndex: nextChunkIndex++,
        pageNumber: page.pageNumber,
        text,
      });
    }
  }

  return result;
}

