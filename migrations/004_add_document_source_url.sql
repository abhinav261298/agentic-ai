-- migrations/004_add_document_source_url.sql
--
-- Adds nullable source_url to documents for single-page website ingestion
-- and a partial unique index for URL-based duplicate detection.

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS source_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_source_url
  ON documents (source_url)
  WHERE source_url IS NOT NULL;
