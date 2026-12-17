-- migrations/001_create_document_chunks.sql
--
-- Creates the table that stores document chunks and their vector embeddings.
--
-- Run this ONCE against your database before running the ingestion pipeline:
--   psql -U <user> -d <dbname> -f migrations/001_create_document_chunks.sql

-- ── 1. Enable pgvector extension ──────────────────────────────────────────────
-- pgvector adds the VECTOR data type and similarity-search operators (<->, <=>, <#>).
-- CREATE EXTENSION is idempotent with IF NOT EXISTS.
CREATE EXTENSION IF NOT EXISTS vector;

-- ── 2. Create the chunks table ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS document_chunks (
  id            SERIAL PRIMARY KEY,

  -- Which file this chunk came from (e.g. "makerverse.txt").
  -- Allows multiple documents to coexist in the same table.
  source        TEXT        NOT NULL,

  -- Zero-based position of this chunk within its source document.
  -- Together with source, this uniquely identifies a chunk.
  chunk_index   INTEGER     NOT NULL,

  -- The raw text of this chunk — what gets sent to the LLM at query time.
  chunk_text    TEXT        NOT NULL,

  -- The vector embedding produced by gemini-embedding-001.
  -- Dimension MUST match the model output. gemini-embedding-001 → 3072.
  -- Mismatched dimensions will cause an INSERT error.
  embedding     VECTOR(3072) NOT NULL,

  -- Metadata: when was this chunk ingested?
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── 3. Unique constraint for idempotency ──────────────────────────────────────
-- This index enforces that each (source, chunk_index) pair exists only once.
-- The ingestion script uses ON CONFLICT (source, chunk_index) DO NOTHING,
-- so rerunning ingest is safe — it skips already-stored chunks.
CREATE UNIQUE INDEX IF NOT EXISTS uq_document_chunks_source_index
  ON document_chunks (source, chunk_index);

-- ── 4. IVFFlat index for fast approximate nearest-neighbour search ─────────────
-- Without this, similarity search does a full table scan (slow at scale).
-- IVFFlat (Inverted File with Flat quantisation) is pgvector's ANN index.
-- ── 4. ANN index note ──────────────────────────────────────────────────────────
--
-- lists = number of clusters. Rule of thumb: sqrt(row_count).
-- For a small learning dataset (< 1000 rows), lists=10 is fine.
-- You'll add more documents and tune this later.
-- pgvector's IVFFlat and HNSW indexes have a hard 2000-dimension ceiling.
-- gemini-embedding-001 produces 3072-dimensional vectors, so neither ANN
-- index can be created on this column.
--
-- This index is for cosine similarity (vector_cosine_ops) which is the
-- standard metric for sentence/document embeddings from Gemini.
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding
  ON document_chunks
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 10);
-- For this learning project (< 100 rows) this is fine:
--   pgvector performs an EXACT sequential scan for <=> queries, which is
--   correct and takes microseconds over a small table.
--
-- When you need an ANN index at scale, the options are:
--   (a) Switch to an embedding model that outputs ≤ 2000 dims and use HNSW:
--         CREATE INDEX ON document_chunks
--           USING hnsw (embedding vector_cosine_ops)
--           WITH (m = 16, ef_construction = 64);
--
--   (b) Use pgvector ≥ 0.7 with the halfvec type (up to 4000 dims via HNSW):
--         ALTER TABLE document_chunks ALTER COLUMN embedding TYPE halfvec(3072);
--         CREATE INDEX ON document_chunks
--           USING hnsw (embedding halfvec_cosine_ops);
--
-- No index is created here intentionally.
