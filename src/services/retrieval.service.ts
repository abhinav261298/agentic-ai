// src/services/retrieval.service.ts
//
// Pure database concern: given a query embedding, find the nearest stored chunks.
//
// DESIGN PRINCIPLES:
//   - No business logic here. Only the DB query and its result mapping.
//   - Uses the shared pool.query() helper — no second DB connection.
//   - Lets pgvector do all vector math. We never load embeddings into JS memory.
//   - Parameterized SQL throughout — no string interpolation.

import { embedText } from './embedding.service';
import { query } from '../db/pool';
import { RetrievedChunk } from '../types';

// ─── SQL ───────────────────────────────────────────────────────────────────────
//
// Both queries share the exact 3-parameter signature [$1::vector, topK, distanceThreshold]:
//   - SIMILARITY_QUERY_ALL: preserves CLI-ingested chunks (document_id IS NULL) while
//     filtering uploaded PDFs so only `completed` documents are searchable.
//   - SIMILARITY_QUERY_UPLOADED_ONLY: restricts search strictly to uploaded PDFs
//     whose status is `completed`.

const SIMILARITY_QUERY_ALL = `
  SELECT
    dc.id,
    dc.document_id,
    COALESCE(d.filename, dc.source) AS filename,
    d.source_type,
    d.source_url,
    dc.source,
    dc.chunk_index,
    dc.page_number,
    dc.chunk_text,
    dc.created_at,
    (dc.embedding <=> $1::vector) AS distance
  FROM document_chunks dc
  LEFT JOIN documents d ON d.id = dc.document_id
  WHERE (dc.document_id IS NULL OR d.status = 'completed')
    AND (dc.embedding <=> $1::vector) <= $3
  ORDER BY distance ASC
  LIMIT $2
`;

const SIMILARITY_QUERY_UPLOADED_ONLY = `
  SELECT
    dc.id,
    dc.document_id,
    d.filename,
    d.source_type,
    d.source_url,
    dc.source,
    dc.chunk_index,
    dc.page_number,
    dc.chunk_text,
    dc.created_at,
    (dc.embedding <=> $1::vector) AS distance
  FROM document_chunks dc
  INNER JOIN documents d ON d.id = dc.document_id
  WHERE d.status = 'completed'
    AND (dc.embedding <=> $1::vector) <= $3
  ORDER BY distance ASC
  LIMIT $2
`;

// ─── Types ─────────────────────────────────────────────────────────────────────

interface ChunkRow {
  id: number;
  document_id?: number | null;
  filename?: string;
  source_type?: string;
  source_url?: string | null;
  source: string;
  chunk_index: number;
  page_number?: number | null;
  chunk_text: string;
  created_at: Date;
  distance: string; // pg returns numeric columns as strings
}

export interface RetrievalOptions {
  onlyUploadedDocuments?: boolean;
}

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * Find the topK most relevant document chunks for a natural-language question.
 */
export async function findRelevantChunks(
  question: string,
  topK: number = 5,
  distanceThreshold: number = 1.0,
  options: RetrievalOptions = {}
): Promise<RetrievedChunk[]> {
  const queryEmbedding = await embedText(question);
  const embeddingLiteral = JSON.stringify(queryEmbedding);

  const sql = options.onlyUploadedDocuments
    ? SIMILARITY_QUERY_UPLOADED_ONLY
    : SIMILARITY_QUERY_ALL;

  const rows = await query<ChunkRow>(sql, [
    embeddingLiteral,
    topK,
    distanceThreshold,
  ]);

  return rows.map((row) => ({
    id: row.id,
    ...(row.document_id != null && { documentId: row.document_id }),
    ...(row.filename && { filename: row.filename }),
    ...(row.source_type && { sourceType: row.source_type }),
    ...(row.source_url != null && { sourceUrl: row.source_url }),
    source: row.source,
    chunkIndex: row.chunk_index,
    ...(row.page_number != null && { pageNumber: row.page_number }),
    chunkText: row.chunk_text,
    createdAt: row.created_at,
    distance: parseFloat(row.distance),
  }));
}
