// src/services/document.service.ts
// Manages document records, in-process PDF ingestion, startup recovery, and cascade deletion.

import { pool, query } from '../db/pool';
import { DocumentRecord, DocumentStatus } from '../types';
import { extractTextFromPdf } from './pdf.service';
import { extractWebpageContent, fetchWebpageHtml } from './website.service';
import { chunkPages, chunkText } from './chunking.service';
import { embedTextsInBatches } from './embedding.service';

interface DocumentRow {
  id: number;
  filename: string;
  source_type: string;
  source_url: string | null;
  file_size: number;
  page_count: number | null;
  chunk_count: number;
  status: DocumentStatus;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
}

const DOCUMENT_SELECT_COLUMNS = `
  id,
  filename,
  source_type,
  source_url,
  file_size,
  page_count,
  chunk_count,
  status,
  error_message,
  created_at,
  updated_at
`;

function mapRow(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    filename: row.filename,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    fileSize: row.file_size,
    pageCount: row.page_count,
    chunkCount: row.chunk_count,
    status: row.status,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type PrepareUploadResult =
  | { action: 'process'; document: DocumentRecord }
  | { action: 'duplicate'; document: DocumentRecord; reason: 'completed' | 'in_progress' };

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === '23505'
  );
}

export async function findDocumentByHash(
  contentHash: string
): Promise<DocumentRecord | null> {
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM documents
     WHERE content_hash = $1
     LIMIT 1`,
    [contentHash]
  );
  return rows.length > 0 ? mapRow(rows[0]) : null;
}

export async function createDocumentRecord(
  filename: string,
  fileSize: number,
  contentHash: string
): Promise<DocumentRecord> {
  const rows = await query<DocumentRow>(
    `INSERT INTO documents (filename, source_type, file_size, content_hash, status)
     VALUES ($1, 'pdf', $2, $3, 'pending')
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [filename, fileSize, contentHash]
  );

  return mapRow(rows[0]);
}

async function resetFailedDocument(
  documentId: number,
  filename: string,
  fileSize: number
): Promise<DocumentRecord | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updated = await client.query<DocumentRow>(
      `UPDATE documents
       SET filename = $2,
           file_size = $3,
           status = 'pending',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1 AND status = 'failed'
       RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
      [documentId, filename, fileSize]
    );

    if (updated.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    // Preserve any already-embedded chunks so retry resumes from where it stopped;
    // keep `source` synced in case the retried file was renamed.
    await client.query(
      `UPDATE document_chunks SET source = $2 WHERE document_id = $1`,
      [documentId, `doc-${documentId}:${filename}`]
    );

    await client.query('COMMIT');
    return mapRow(updated.rows[0]);
  } catch (err: unknown) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function resolveExistingDocument(
  existing: DocumentRecord,
  filename: string,
  fileSize: number,
  contentHash: string
): Promise<PrepareUploadResult> {
  if (existing.status === 'completed') {
    return { action: 'duplicate', reason: 'completed', document: existing };
  }

  if (existing.status === 'pending' || existing.status === 'processing') {
    return { action: 'duplicate', reason: 'in_progress', document: existing };
  }

  const reset = await resetFailedDocument(existing.id, filename, fileSize);
  if (reset) {
    return { action: 'process', document: reset };
  }

  const latest = await findDocumentByHash(contentHash);
  const current = latest ?? existing;
  return {
    action: 'duplicate',
    reason: current.status === 'completed' ? 'completed' : 'in_progress',
    document: current,
  };
}

/**
 * Checks for an existing document with the same SHA-256 hash, retries failed uploads
 * in place, and guards concurrent inserts via PostgreSQL unique violation 23505.
 */
export async function preparePdfUpload(
  filename: string,
  fileSize: number,
  contentHash: string
): Promise<PrepareUploadResult> {
  const existing = await findDocumentByHash(contentHash);
  if (existing) {
    return resolveExistingDocument(existing, filename, fileSize, contentHash);
  }

  try {
    const document = await createDocumentRecord(filename, fileSize, contentHash);
    return { action: 'process', document };
  } catch (err: unknown) {
    if (!isUniqueViolation(err)) {
      throw err;
    }

    const winner = await findDocumentByHash(contentHash);
    if (!winner) {
      throw err;
    }
    return resolveExistingDocument(winner, filename, fileSize, contentHash);
  }
}

export async function findDocumentBySourceUrl(
  sourceUrl: string
): Promise<DocumentRecord | null> {
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM documents
     WHERE source_url = $1
     LIMIT 1`,
    [sourceUrl]
  );
  return rows.length > 0 ? mapRow(rows[0]) : null;
}

function formatInitialUrlLabel(sourceUrl: string): string {
  try {
    const parsed = new URL(sourceUrl);
    const suffix = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.hostname}${suffix}`.slice(0, 140);
  } catch {
    return sourceUrl.slice(0, 140);
  }
}

async function createWebsiteDocumentRecord(
  sourceUrl: string
): Promise<DocumentRecord> {
  const displayLabel = formatInitialUrlLabel(sourceUrl);
  const rows = await query<DocumentRow>(
    `INSERT INTO documents (filename, source_type, source_url, file_size, status)
     VALUES ($1, 'website', $2, 0, 'pending')
     RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
    [displayLabel, sourceUrl]
  );
  return mapRow(rows[0]);
}

async function resetFailedWebsiteDocument(
  documentId: number
): Promise<DocumentRecord | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const updated = await client.query<DocumentRow>(
      `UPDATE documents
       SET page_count = NULL,
           extracted_text = NULL,
           chunk_count = 0,
           file_size = 0,
           status = 'pending',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1 AND status = 'failed'
       RETURNING ${DOCUMENT_SELECT_COLUMNS}`,
      [documentId]
    );

    if (updated.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    // Delete any previously stored chunks before refetching so versions never mix.
    await client.query(`DELETE FROM document_chunks WHERE document_id = $1`, [
      documentId,
    ]);

    await client.query('COMMIT');
    return mapRow(updated.rows[0]);
  } catch (err: unknown) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function resolveExistingWebsiteDocument(
  existing: DocumentRecord,
  sourceUrl: string
): Promise<PrepareUploadResult> {
  if (existing.status === 'completed') {
    return { action: 'duplicate', reason: 'completed', document: existing };
  }

  if (existing.status === 'pending' || existing.status === 'processing') {
    return { action: 'duplicate', reason: 'in_progress', document: existing };
  }

  const reset = await resetFailedWebsiteDocument(existing.id);
  if (reset) {
    return { action: 'process', document: reset };
  }

  const latest = await findDocumentBySourceUrl(sourceUrl);
  const current = latest ?? existing;
  return {
    action: 'duplicate',
    reason: current.status === 'completed' ? 'completed' : 'in_progress',
    document: current,
  };
}

/**
 * Checks for an existing document with the same normalized URL, retries failed
 * website ingestions cleanly (deleting old chunks), and guards 23505 races.
 */
export async function prepareWebsiteUpload(
  normalizedUrl: string
): Promise<PrepareUploadResult> {
  const existing = await findDocumentBySourceUrl(normalizedUrl);
  if (existing) {
    return resolveExistingWebsiteDocument(existing, normalizedUrl);
  }

  try {
    const document = await createWebsiteDocumentRecord(normalizedUrl);
    return { action: 'process', document };
  } catch (err: unknown) {
    if (!isUniqueViolation(err)) {
      throw err;
    }

    const winner = await findDocumentBySourceUrl(normalizedUrl);
    if (!winner) {
      throw err;
    }
    return resolveExistingWebsiteDocument(winner, normalizedUrl);
  }
}

export async function listDocuments(): Promise<DocumentRecord[]> {
  const rows = await query<DocumentRow>(
    `SELECT ${DOCUMENT_SELECT_COLUMNS}
     FROM documents
     ORDER BY created_at DESC, id DESC`
  );
  return rows.map(mapRow);
}

/**
 * Deletes an uploaded document by ID.
 * Foreign key ON DELETE CASCADE removes only document_chunks owned by this document_id,
 * leaving CLI-ingested chunks (document_id IS NULL) untouched.
 */
export async function deleteDocument(id: number): Promise<boolean> {
  const rows = await query<{ id: number }>(
    `DELETE FROM documents WHERE id = $1 RETURNING id`,
    [id]
  );
  return rows.length > 0;
}

/**
 * Marks any documents left in pending/processing from a prior server run as failed.
 */
export async function recoverInterruptedDocuments(): Promise<number> {
  const rows = await query<{ id: number }>(
    `UPDATE documents
     SET status = 'failed',
         error_message = 'Ingestion was interrupted by a server restart. Please re-upload the document.',
         updated_at = NOW()
     WHERE status IN ('pending', 'processing')
     RETURNING id`
  );
  return rows.length;
}

async function markDocumentFailed(documentId: number, message: string): Promise<void> {
  try {
    await query(
      `UPDATE documents
       SET status = 'failed',
           error_message = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId, message]
    );
  } catch (updateErr: unknown) {
    console.error(
      `[Document Ingestion] Failed to record failure for document #${documentId}:`,
      updateErr instanceof Error ? updateErr.message : updateErr
    );
  }
}

async function persistChunkBatch(
  documentId: number,
  chunkSourceKey: string,
  batchChunks: Array<{ chunkIndex: number; pageNumber: number | null; text: string }>,
  batchVectors: number[][]
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (let i = 0; i < batchChunks.length; i++) {
      const chunk = batchChunks[i];
      await client.query(
        `INSERT INTO document_chunks (document_id, source, chunk_index, page_number, chunk_text, embedding)
         VALUES ($1, $2, $3, $4, $5, $6::vector)
         ON CONFLICT (source, chunk_index) DO NOTHING`,
        [
          documentId,
          chunkSourceKey,
          chunk.chunkIndex,
          chunk.pageNumber,
          chunk.text,
          JSON.stringify(batchVectors[i]),
        ]
      );
    }

    await client.query(
      `UPDATE documents
       SET chunk_count = (SELECT count(*)::int FROM document_chunks WHERE document_id = $1),
           updated_at = NOW()
       WHERE id = $1`,
      [documentId]
    );

    await client.query('COMMIT');
  } catch (dbErr: unknown) {
    await client.query('ROLLBACK');
    throw dbErr;
  } finally {
    client.release();
  }
}

/**
 * Runs PDF extraction -> page-level token chunking -> incremental batch embeddings & storage.
 * Already-stored chunks from an earlier partial attempt are skipped so retries resume seamlessly.
 */
export async function processPdfDocument(
  documentId: number,
  filename: string,
  buffer: Buffer
): Promise<void> {
  try {
    await query(
      `UPDATE documents
       SET status = 'processing',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId]
    );

    const extracted = await extractTextFromPdf(buffer);
    const chunks = await chunkPages(extracted.pages);

    if (chunks.length === 0) {
      throw new Error('No text chunks could be generated from this PDF.');
    }

    await query(
      `UPDATE documents
       SET extracted_text = $2,
           page_count = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId, extracted.fullText, extracted.pageCount]
    );

    const existingRows = await query<{ chunk_index: number }>(
      `SELECT chunk_index
       FROM document_chunks
       WHERE document_id = $1
       ORDER BY chunk_index ASC`,
      [documentId]
    );

    const existingIndices = new Set(existingRows.map((row) => row.chunk_index));
    if (existingIndices.size > chunks.length) {
      await query(`DELETE FROM document_chunks WHERE document_id = $1`, [documentId]);
      existingIndices.clear();
    }

    const pendingChunks = chunks.filter((c) => !existingIndices.has(c.chunkIndex));
    const chunkSourceKey = `doc-${documentId}:${filename}`;

    if (existingIndices.size > 0 && pendingChunks.length > 0) {
      console.log(
        `[Document Ingestion] Document #${documentId}: resuming (${existingIndices.size}/${chunks.length} chunks already stored, ${pendingChunks.length} remaining).`
      );
    }

    if (pendingChunks.length > 0) {
      await embedTextsInBatches(
        pendingChunks.map((c) => c.text),
        10,
        1500,
        async (batchVectors, batchStart) => {
          await persistChunkBatch(
            documentId,
            chunkSourceKey,
            pendingChunks.slice(batchStart, batchStart + batchVectors.length),
            batchVectors
          );
        }
      );
    }

    await query(
      `UPDATE documents
       SET chunk_count = $2,
           status = 'completed',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId, chunks.length]
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'PDF ingestion failed unexpectedly.';
    console.error(`[Document Ingestion] Document #${documentId} failed:`, message);
    await markDocumentFailed(documentId, message);
  }
}

/**
 * Runs website fetch -> HTML extraction -> token chunking -> batch embeddings & DB storage.
 */
export async function processWebsiteDocument(
  documentId: number,
  normalizedUrl: string
): Promise<void> {
  try {
    await query(
      `UPDATE documents
       SET status = 'processing',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId]
    );

    const fetched = await fetchWebpageHtml(normalizedUrl);
    const extracted = extractWebpageContent(
      fetched.body,
      fetched.finalUrl,
      fetched.contentType
    );

    const rawChunks = await chunkText(extracted.text);
    if (rawChunks.length === 0) {
      throw new Error('No text chunks could be generated from this webpage.');
    }

    const chunks = rawChunks.map((text, index) => ({
      chunkIndex: index,
      pageNumber: null as number | null,
      text,
    }));

    await query(
      `UPDATE documents
       SET filename = $2,
           file_size = $3,
           extracted_text = $4,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId, extracted.title, fetched.byteLength, extracted.text]
    );

    const chunkSourceKey = `doc-${documentId}:${normalizedUrl.slice(0, 180)}`;
    await embedTextsInBatches(
      chunks.map((c) => c.text),
      10,
      1500,
      async (batchVectors, batchStart) => {
        await persistChunkBatch(
          documentId,
          chunkSourceKey,
          chunks.slice(batchStart, batchStart + batchVectors.length),
          batchVectors
        );
      }
    );

    await query(
      `UPDATE documents
       SET chunk_count = $2,
           status = 'completed',
           error_message = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [documentId, chunks.length]
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Website ingestion failed unexpectedly.';
    console.error(`[Website Ingestion] Document #${documentId} failed:`, message);
    await markDocumentFailed(documentId, message);
  }
}

