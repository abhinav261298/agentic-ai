// src/agent/tools/searchKnowledgeBase.ts
//
// Tool A: searchKnowledgeBase
//
// PURPOSE:
//   Given a natural-language query, search the ingested MakerVerse document
//   corpus using the existing semantic retrieval service and return the most
//   relevant chunks with their source metadata.
//
// DESIGN:
//   - Reuses findRelevantChunks() — no second embedding or DB logic here.
//   - Does NOT call Gemini to generate a final answer; raw retrieval only.
//   - topK is bounded server-side regardless of what Gemini requests.

import { findRelevantChunks } from '../../services/retrieval.service';

// ─── Constants ─────────────────────────────────────────────────────────────────

/** Default number of chunks to return when the caller does not specify topK. */
export const DEFAULT_TOP_K = 5;

/** Hard ceiling — prevents Gemini from requesting an absurdly large context. */
export const MAX_TOP_K = 10;

// ─── Input / Output types ──────────────────────────────────────────────────────

export interface SearchKnowledgeBaseInput {
  query: string;        // Natural-language search query
  topK?: number;        // Number of chunks to return (default: DEFAULT_TOP_K, max: MAX_TOP_K)
}

export interface SearchResultChunk {
  source: string;       // e.g. "makerverse.txt"
  chunkIndex: number;   // Position within the source document
  content: string;      // The retrieved text passage
  relevanceScore: number; // 1 − cosine distance, so higher = more relevant (range: [-1, 1])
}

export interface SearchKnowledgeBaseOutput {
  query: string;              // Echo the query for traceability
  chunksFound: number;        // How many chunks were returned
  results: SearchResultChunk[];
}

// ─── Tool implementation ───────────────────────────────────────────────────────

/**
 * Search the MakerVerse knowledge base for chunks relevant to the given query.
 *
 * This is a pure retrieval function — it embeds the query and runs a
 * pgvector cosine-distance search over the ingested document_chunks table.
 * It does NOT synthesize or summarise an answer.
 *
 * @param input  Validated tool arguments (query, optional topK)
 * @returns      Matching chunks with source metadata and relevance scores
 */
export async function searchKnowledgeBase(
  input: SearchKnowledgeBaseInput
): Promise<SearchKnowledgeBaseOutput> {
  const { query } = input;

  // ── Clamp topK ─────────────────────────────────────────────────────────────
  // Even if Gemini requested a larger value we silently cap it. The agent
  // loop already validated the type; this is a safety ceiling, not user-facing.
  const rawTopK = typeof input.topK === 'number' && input.topK > 0 ? input.topK : DEFAULT_TOP_K;
  const topK = Math.min(rawTopK, MAX_TOP_K);

  // ── Retrieve chunks ────────────────────────────────────────────────────────
  // distanceThreshold=1.0 means no filter — return the topK closest regardless.
  // The agent can decide how much weight to give results based on relevanceScore.
  const chunks = await findRelevantChunks(query, topK, 1.0);

  const results: SearchResultChunk[] = chunks.map((chunk) => ({
    source: chunk.source,
    chunkIndex: chunk.chunkIndex,
    content: chunk.chunkText,
    // Convert cosine distance (0=identical, 2=opposite) → relevance score (1=identical, -1=opposite)
    relevanceScore: parseFloat((1 - chunk.distance).toFixed(4)),
  }));

  return {
    query,
    chunksFound: results.length,
    results,
  };
}

