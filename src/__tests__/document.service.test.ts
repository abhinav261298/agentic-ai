// src/__tests__/document.service.test.ts
// Unit tests for SHA-256 duplicate detection, failed retry cleanup, and 23505 handling.

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();

jest.mock('../db/pool', () => ({
  query: jest.fn(),
  pool: {
    connect: jest.fn(async () => ({
      query: mockClientQuery,
      release: mockClientRelease,
    })),
  },
}));

jest.mock('../services/pdf.service', () => ({
  extractTextFromPdf: jest.fn(),
}));

jest.mock('../services/website.service', () => ({
  fetchWebpageHtml: jest.fn(),
  extractWebpageContent: jest.fn(),
}));

jest.mock('../services/chunking.service', () => ({
  chunkPages: jest.fn(),
  chunkText: jest.fn(),
}));

jest.mock('../services/embedding.service', () => ({
  embedTextsInBatches: jest.fn(),
}));

import { query } from '../db/pool';
import {
  preparePdfUpload,
  prepareWebsiteUpload,
  processPdfDocument,
  processWebsiteDocument,
} from '../services/document.service';
import { extractTextFromPdf } from '../services/pdf.service';
import {
  extractWebpageContent,
  fetchWebpageHtml,
} from '../services/website.service';
import { chunkPages, chunkText } from '../services/chunking.service';
import { embedTextsInBatches } from '../services/embedding.service';

const mockQuery = query as jest.MockedFunction<typeof query>;
const mockExtractTextFromPdf = extractTextFromPdf as jest.MockedFunction<typeof extractTextFromPdf>;
const mockFetchWebpageHtml = fetchWebpageHtml as jest.MockedFunction<typeof fetchWebpageHtml>;
const mockExtractWebpageContent = extractWebpageContent as jest.MockedFunction<typeof extractWebpageContent>;
const mockChunkPages = chunkPages as jest.MockedFunction<typeof chunkPages>;
const mockChunkText = chunkText as jest.MockedFunction<typeof chunkText>;
const mockEmbedTextsInBatches = embedTextsInBatches as jest.MockedFunction<typeof embedTextsInBatches>;

function makeRow(overrides: Partial<{
  id: number;
  filename: string;
  source_type: string;
  source_url: string | null;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  chunk_count: number;
  error_message: string | null;
}> = {}) {
  return {
    id: overrides.id ?? 10,
    filename: overrides.filename ?? 'manual.pdf',
    source_type: overrides.source_type ?? 'pdf',
    source_url: overrides.source_url ?? null,
    file_size: 2048,
    page_count: null,
    chunk_count: overrides.chunk_count ?? 0,
    status: overrides.status ?? 'pending',
    error_message: overrides.error_message ?? null,
    created_at: new Date('2026-12-01T10:00:00Z'),
    updated_at: new Date('2026-12-01T10:00:00Z'),
  };
}

describe('preparePdfUpload (SHA-256 duplicate detection & retry)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates a new pending document when hash does not exist', async () => {
    const inserted = makeRow({ id: 42, status: 'pending' });
    mockQuery
      .mockResolvedValueOnce([]) // findDocumentByHash -> none
      .mockResolvedValueOnce([inserted] as never); // createDocumentRecord

    const result = await preparePdfUpload('manual.pdf', 2048, 'hash-abc');

    expect(result).toEqual({
      action: 'process',
      document: expect.objectContaining({ id: 42, status: 'pending' }),
    });
  });

  it('returns duplicate (completed) when an indexed document matches the hash', async () => {
    const existing = makeRow({ id: 7, filename: 'original.pdf', status: 'completed', chunk_count: 5 });
    mockQuery.mockResolvedValueOnce([existing] as never);

    const result = await preparePdfUpload('renamed.pdf', 2048, 'hash-abc');

    expect(result).toEqual({
      action: 'duplicate',
      reason: 'completed',
      document: expect.objectContaining({ id: 7, filename: 'original.pdf', status: 'completed' }),
    });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('returns duplicate (in_progress) when a pending or processing document matches the hash', async () => {
    const existing = makeRow({ id: 8, status: 'processing' });
    mockQuery.mockResolvedValueOnce([existing] as never);

    const result = await preparePdfUpload('manual.pdf', 2048, 'hash-abc');

    expect(result).toEqual({
      action: 'duplicate',
      reason: 'in_progress',
      document: expect.objectContaining({ id: 8, status: 'processing' }),
    });
  });

  it('retries a previously failed document using its existing ID and preserves partial chunks for resume', async () => {
    const failed = makeRow({
      id: 15,
      filename: 'old-name.pdf',
      status: 'failed',
      chunk_count: 50,
      error_message: 'Temporary API error',
    });
    const reset = makeRow({
      id: 15,
      filename: 'retry-name.pdf',
      status: 'pending',
      chunk_count: 50,
      error_message: null,
    });

    mockQuery.mockResolvedValueOnce([failed] as never);
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [reset] }) // UPDATE ... WHERE id = $1 AND status = 'failed'
      .mockResolvedValueOnce({ rows: [] }) // UPDATE document_chunks SET source = $2 WHERE document_id = $1
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await preparePdfUpload('retry-name.pdf', 2048, 'hash-abc');

    expect(result).toEqual({
      action: 'process',
      document: expect.objectContaining({ id: 15, filename: 'retry-name.pdf', status: 'pending' }),
    });
    expect(mockClientQuery).toHaveBeenCalledWith(
      'UPDATE document_chunks SET source = $2 WHERE document_id = $1',
      [15, 'doc-15:retry-name.pdf']
    );
    expect(mockClientQuery).not.toHaveBeenCalledWith(
      'DELETE FROM document_chunks WHERE document_id = $1',
      [15]
    );
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it('handles PostgreSQL unique violation 23505 on concurrent inserts by returning duplicate', async () => {
    const winner = makeRow({ id: 99, filename: 'first.pdf', status: 'processing' });
    const uniqueErr = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
    });

    mockQuery
      .mockResolvedValueOnce([]) // initial findDocumentByHash -> race miss
      .mockRejectedValueOnce(uniqueErr) // INSERT hits 23505
      .mockResolvedValueOnce([winner] as never); // fallback findDocumentByHash

    const result = await preparePdfUpload('second.pdf', 2048, 'hash-race');

    expect(result).toEqual({
      action: 'duplicate',
      reason: 'in_progress',
      document: expect.objectContaining({ id: 99, filename: 'first.pdf', status: 'processing' }),
    });
  });
});

describe('processPdfDocument (incremental resume)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('skips already-stored chunk indices and embeds only remaining chunks', async () => {
    mockExtractTextFromPdf.mockResolvedValueOnce({
      pages: [
        { pageNumber: 1, text: 'p1' },
        { pageNumber: 2, text: 'p2' },
      ],
      fullText: 'p1\n\np2',
      pageCount: 2,
    });
    mockChunkPages.mockResolvedValueOnce([
      { chunkIndex: 0, pageNumber: 1, text: 'chunk zero' },
      { chunkIndex: 1, pageNumber: 1, text: 'chunk one' },
      { chunkIndex: 2, pageNumber: 2, text: 'chunk two' },
      { chunkIndex: 3, pageNumber: 2, text: 'chunk three' },
    ]);

    mockQuery
      .mockResolvedValueOnce([]) // UPDATE status = 'processing'
      .mockResolvedValueOnce([]) // UPDATE extracted_text, page_count
      .mockResolvedValueOnce([{ chunk_index: 0 }, { chunk_index: 1 }] as never) // existing chunks
      .mockResolvedValueOnce([]); // final UPDATE status = 'completed'

    mockEmbedTextsInBatches.mockImplementationOnce(
      async (texts, _batchSize, _delayMs, onBatchCompleted) => {
        const vectors = texts.map(() => new Array(3072).fill(0.1));
        if (onBatchCompleted) {
          await onBatchCompleted(vectors, 0);
        }
        return vectors;
      }
    );

    mockClientQuery.mockResolvedValue({ rows: [] });

    await processPdfDocument(11, 'big.pdf', Buffer.from('%PDF-1.4'));

    expect(mockEmbedTextsInBatches).toHaveBeenCalledWith(
      ['chunk two', 'chunk three'],
      10,
      1500,
      expect.any(Function)
    );
  });

  it('parses retryDelay from Gemini 429 error payloads', () => {
    const { parseRetryDelayMs } = jest.requireActual('../services/embedding.service') as {
      parseRetryDelayMs: (err: unknown) => number;
    };

    const delay1 = parseRetryDelayMs(
      new Error('{"error":{"code":429,"details":[{"retryDelay":"32s"}]}}')
    );
    const delay2 = parseRetryDelayMs(
      new Error('Please retry in 32.312411769s.')
    );
    const fallback = parseRetryDelayMs(new Error('429 rate limit'));

    expect(delay1).toBe(34000);
    expect(delay2).toBe(35000);
    expect(fallback).toBe(35000);
  });
});

describe('website ingestion & retry (prepareWebsiteUpload / processWebsiteDocument)', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates a new pending website record when source_url is new', async () => {
    const inserted = makeRow({
      id: 30,
      filename: 'docs.example.com/guide',
      source_type: 'website',
      source_url: 'https://docs.example.com/guide',
      status: 'pending',
    });
    mockQuery
      .mockResolvedValueOnce([]) // findDocumentBySourceUrl -> none
      .mockResolvedValueOnce([inserted] as never); // createWebsiteDocumentRecord

    const result = await prepareWebsiteUpload('https://docs.example.com/guide');

    expect(result).toEqual({
      action: 'process',
      document: expect.objectContaining({
        id: 30,
        sourceType: 'website',
        sourceUrl: 'https://docs.example.com/guide',
        status: 'pending',
      }),
    });
  });

  it('returns duplicate when the same website URL is already completed', async () => {
    const existing = makeRow({
      id: 31,
      filename: 'Guide',
      source_type: 'website',
      source_url: 'https://docs.example.com/guide',
      status: 'completed',
    });
    mockQuery.mockResolvedValueOnce([existing] as never);

    const result = await prepareWebsiteUpload('https://docs.example.com/guide');

    expect(result).toEqual({
      action: 'duplicate',
      reason: 'completed',
      document: expect.objectContaining({ id: 31, status: 'completed' }),
    });
  });

  it('reuses failed website document ID and deletes old chunks before retrying', async () => {
    const failed = makeRow({
      id: 32,
      filename: 'Old Title',
      source_type: 'website',
      source_url: 'https://docs.example.com/guide',
      status: 'failed',
      chunk_count: 3,
    });
    const reset = makeRow({
      id: 32,
      filename: 'Old Title',
      source_type: 'website',
      source_url: 'https://docs.example.com/guide',
      status: 'pending',
      chunk_count: 0,
    });

    mockQuery.mockResolvedValueOnce([failed] as never);
    mockClientQuery
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [reset] }) // UPDATE documents ... WHERE id = $1 AND status = 'failed'
      .mockResolvedValueOnce({ rows: [] }) // DELETE FROM document_chunks WHERE document_id = $1
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const result = await prepareWebsiteUpload('https://docs.example.com/guide');

    expect(result).toEqual({
      action: 'process',
      document: expect.objectContaining({ id: 32, status: 'pending', chunkCount: 0 }),
    });
    expect(mockClientQuery).toHaveBeenCalledWith(
      'DELETE FROM document_chunks WHERE document_id = $1',
      [32]
    );
  });

  it('fetches, extracts, chunks, embeds, and completes website ingestion', async () => {
    mockFetchWebpageHtml.mockResolvedValueOnce({
      finalUrl: 'https://docs.example.com/guide',
      contentType: 'text/html',
      byteLength: 1024,
      body: '<html><title>Guide</title><body><main>Long text...</main></body></html>',
    });
    mockExtractWebpageContent.mockReturnValueOnce({
      title: 'Guide',
      text: 'Extracted meaningful webpage text content.',
      charCount: 42,
    });
    mockChunkText.mockResolvedValueOnce(['Chunk one text', 'Chunk two text']);
    mockEmbedTextsInBatches.mockImplementationOnce(
      async (texts, _batchSize, _delayMs, onBatchCompleted) => {
        const vectors = texts.map(() => new Array(3072).fill(0.2));
        if (onBatchCompleted) {
          await onBatchCompleted(vectors, 0);
        }
        return vectors;
      }
    );

    mockQuery
      .mockResolvedValueOnce([]) // UPDATE status = 'processing'
      .mockResolvedValueOnce([]) // UPDATE filename, file_size, extracted_text
      .mockResolvedValueOnce([]); // UPDATE status = 'completed'
    mockClientQuery.mockResolvedValue({ rows: [] });

    await processWebsiteDocument(32, 'https://docs.example.com/guide');

    expect(mockFetchWebpageHtml).toHaveBeenCalledWith('https://docs.example.com/guide');
    expect(mockChunkText).toHaveBeenCalledWith('Extracted meaningful webpage text content.');
    expect(mockEmbedTextsInBatches).toHaveBeenCalledWith(
      ['Chunk one text', 'Chunk two text'],
      10,
      1500,
      expect.any(Function)
    );
    expect(mockQuery).toHaveBeenLastCalledWith(
      expect.stringContaining("status = 'completed'"),
      [32, 2]
    );
  });
});

