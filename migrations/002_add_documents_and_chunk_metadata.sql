-- migrations/002_add_documents_and_chunk_metadata.sql
--
-- Non-destructive migration for Phase 3 (PDF ingestion):
--   1. Creates the `documents` table for file metadata, extracted text, and ingestion status.
--   2. Adds nullable `document_id` (FK -> documents.id ON DELETE CASCADE) and `page_number`
--      columns to `document_chunks`, preserving all existing CLI-ingested rows.

CREATE TABLE IF NOT EXISTS documents (
  id             SERIAL PRIMARY KEY,
  filename       TEXT        NOT NULL,
  source_type    TEXT        NOT NULL DEFAULT 'pdf',
  file_size      INTEGER     NOT NULL,
  page_count     INTEGER,
  extracted_text TEXT,
  chunk_count    INTEGER     NOT NULL DEFAULT 0,
  status         TEXT        NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  error_message  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE document_chunks
  ADD COLUMN IF NOT EXISTS document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS page_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_document_chunks_document_id
  ON document_chunks (document_id);

