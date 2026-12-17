// src/__tests__/retrieval.service.test.ts
//
// Unit tests for the retrieval service.
// All external dependencies (embedding API, DB) are mocked — no network or
// database needed to run these tests.

import { findRelevantChunks } from '../services/retrieval.service';

// ─── Mock: embedding.service ───────────────────────────────────────────────────
// We don't want real API calls during unit tests.
jest.mock('../services/embedding.service', () => ({
  embedText: jest.fn().mockResolvedValue(new Array(3072).fill(0.1)),
}));

// ─── Mock: db/pool ─────────────────────────────────────────────────────────────
// Control exactly what the DB returns for each test.
jest.mock('../db/pool', () => ({
  query: jest.fn(),
}));

// ─── Mock: config ──────────────────────────────────────────────────────────────
jest.mock('../config', () => ({
  config: {
    gemini: {
      apiKey: 'test-key',
      model: 'gemini-3.5-flash-lite',
      embeddingModel: 'gemini-embedding-001',
      maxTokens: 1024,
    },
    db: { host: 'localhost', port: 5432, name: 'test', user: 'test', password: 'test' },
    port: 3000,
    nodeEnv: 'test',
  },
}));

import { query } from '../db/pool';
const mockQuery = query as jest.MockedFunction<typeof query>;

// ─── Sample DB rows ────────────────────────────────────────────────────────────

const sampleRows = [
  {
    id: 1,
    source: 'makerverse.txt',
    chunk_index: 2,
    chunk_text: 'MakerVerse isolates supplier data using row-level security.',
    created_at: new Date('2024-01-01'),
    distance: '0.12',
  },
  {
    id: 2,
    source: 'makerverse.txt',
    chunk_index: 3,
    chunk_text: 'Each tenant sees only their own rows via RLS policies.',
    created_at: new Date('2024-01-01'),
    distance: '0.25',
  },
];

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe('findRelevantChunks', () => {
  afterEach(() => jest.clearAllMocks());

  it('returns mapped RetrievedChunk objects when chunks are found', async () => {
    mockQuery.mockResolvedValueOnce(sampleRows as never);

    const results = await findRelevantChunks('supplier data isolation', 5, 1.0);

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      id: 1,
      source: 'makerverse.txt',
      chunkIndex: 2,
      chunkText: 'MakerVerse isolates supplier data using row-level security.',
      distance: 0.12,
    });
    expect(results[1].distance).toBe(0.25);
  });

  it('returns an empty array when no chunks are found', async () => {
    mockQuery.mockResolvedValueOnce([]);

    const results = await findRelevantChunks('unrelated question', 5, 0.3);

    expect(results).toHaveLength(0);
  });

  it('passes topK and distanceThreshold as SQL parameters', async () => {
    mockQuery.mockResolvedValueOnce([]);

    await findRelevantChunks('test question', 3, 0.5);

    expect(mockQuery).toHaveBeenCalledWith(
      expect.any(String),         // SQL string
      [
        expect.any(String),        // embedding literal '[...]'
        3,                         // topK
        0.5,                       // distanceThreshold
      ]
    );
  });

  it('propagates embedding API errors', async () => {
    const { embedText } = require('../services/embedding.service');
    (embedText as jest.Mock).mockRejectedValueOnce(
      new Error('Embedding API error: 429 rate limit')
    );

    await expect(findRelevantChunks('any question')).rejects.toThrow(
      'Embedding API error: 429 rate limit'
    );
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('DB connection refused'));

    await expect(findRelevantChunks('any question')).rejects.toThrow(
      'DB connection refused'
    );
  });

  it('filters to completed uploaded PDFs and maps filename and pageNumber when onlyUploadedDocuments is true', async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: 11,
        document_id: 10,
        filename: 'resume.pdf',
        source: 'doc-10:resume.pdf',
        chunk_index: 1,
        page_number: 2,
        chunk_text: 'Built distributed TypeScript services.',
        created_at: new Date('2026-12-01'),
        distance: '0.31',
      },
    ] as never);

    const results = await findRelevantChunks('TypeScript experience', 5, 0.65, {
      onlyUploadedDocuments: true,
    });

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('INNER JOIN documents');
    expect(sql).toContain("d.status = 'completed'");
    expect(params).toEqual([expect.any(String), 5, 0.65]);
    expect(results[0]).toMatchObject({
      id: 11,
      documentId: 10,
      filename: 'resume.pdf',
      pageNumber: 2,
      chunkIndex: 1,
      distance: 0.31,
    });
  });

  it('preserves CLI chunks while excluding incomplete uploaded documents by default', async () => {
    mockQuery.mockResolvedValueOnce([]);

    await findRelevantChunks('makerverse');

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain('LEFT JOIN documents');
    expect(sql).toContain("dc.document_id IS NULL OR d.status = 'completed'");
  });
});

