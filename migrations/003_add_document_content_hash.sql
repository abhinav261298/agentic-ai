-- migrations/003_add_document_content_hash.sql
--
-- Adds SHA-256 content_hash to documents for content-based duplicate detection.
-- A partial unique index guards against concurrent identical uploads while leaving
-- any legacy NULL rows valid.

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_content_hash
  ON documents (content_hash)
  WHERE content_hash IS NOT NULL;

