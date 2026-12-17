// src/__tests__/rag.service.test.ts
//
// Unit tests for the RAG orchestration service.
// Mocks both retrieval and Gemini so tests are fast, deterministic, and free.

import {
  askWithContext,
  buildRetrievalQuery,
  extractCitations,
  INSUFFICIENT_CONTEXT_ANSWER,
} from '../services/rag.service';

// ─── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock('../services/retrieval.service');
jest.mock('../services/gemini.service');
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

import { findRelevantChunks } from '../services/retrieval.service';
import { askGemini } from '../services/gemini.service';

const mockFindChunks = findRelevantChunks as jest.MockedFunction<typeof findRelevantChunks>;
const mockAskGemini = askGemini as jest.MockedFunction<typeof askGemini>;

// ─── Sample fixtures ───────────────────────────────────────────────────────────

const sampleChunks = [
  {
    id: 1,
    source: 'makerverse.txt',
    chunkIndex: 2,
    chunkText: 'MakerVerse uses row-level security to isolate supplier data.',
    createdAt: new Date('2024-01-01'),
    distance: 0.12,
  },
];

const sampleLLMResult = {
  content: 'MakerVerse isolates supplier data through row-level security (RLS).',
  inputTokens: 150,
  outputTokens: 30,
  model: 'gemini-3.5-flash-lite',
};

// ─── Tests ─────────────────────────────────────────────────────────────────────

describe('askWithContext', () => {
  afterEach(() => jest.clearAllMocks());

  it('returns an answer and sources when relevant chunks are found', async () => {
    mockFindChunks.mockResolvedValueOnce(sampleChunks);
    mockAskGemini.mockResolvedValueOnce(sampleLLMResult);

    const result = await askWithContext('How does MakerVerse isolate supplier data?');

    expect(result.answer).toBe(sampleLLMResult.content);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].chunkIndex).toBe(2);
    expect(result.inputTokens).toBe(150);
    expect(result.outputTokens).toBe(30);
  });

  it('skips the LLM call and returns a "not enough info" message when no chunks are found', async () => {
    mockFindChunks.mockResolvedValueOnce([]);

    const result = await askWithContext('Something completely unrelated');

    expect(mockAskGemini).not.toHaveBeenCalled();
    expect(result.answer).toMatch(/do not contain enough information/i);
    expect(result.sources).toHaveLength(0);
    expect(result.inputTokens).toBe(0);
  });

  it('passes retrieved chunk text as context in the user message to Gemini', async () => {
    mockFindChunks.mockResolvedValueOnce(sampleChunks);
    mockAskGemini.mockResolvedValueOnce(sampleLLMResult);

    await askWithContext('How does MakerVerse isolate supplier data?');

    const [userMessage] = mockAskGemini.mock.calls[0];
    expect(userMessage).toContain('CONTEXT:');
    expect(userMessage).toContain(sampleChunks[0].chunkText);
    expect(userMessage).toContain('QUESTION: How does MakerVerse isolate supplier data?');
  });

  it('sends a system prompt that instructs Gemini to answer only from context', async () => {
    mockFindChunks.mockResolvedValueOnce(sampleChunks);
    mockAskGemini.mockResolvedValueOnce(sampleLLMResult);

    await askWithContext('How does MakerVerse isolate supplier data?');

    const [, systemPrompt] = mockAskGemini.mock.calls[0];
    expect(systemPrompt).toBeDefined();
    // Must instruct Gemini to confine itself to context
    expect(systemPrompt).toMatch(/only/i);
    expect(systemPrompt).toMatch(/context/i);
    // Must have prompt injection defence
    expect(systemPrompt).toMatch(/data|plain|not.*command/i);
  });

  it('applies topK and distanceThreshold options to the retrieval call', async () => {
    mockFindChunks.mockResolvedValueOnce(sampleChunks);
    mockAskGemini.mockResolvedValueOnce(sampleLLMResult);

    await askWithContext('test question', { topK: 3, distanceThreshold: 0.4 });

    expect(mockFindChunks).toHaveBeenCalledWith('test question', 3, 0.4);
  });

  it('propagates retrieval errors', async () => {
    mockFindChunks.mockRejectedValueOnce(new Error('DB timeout'));

    await expect(askWithContext('any question')).rejects.toThrow('DB timeout');
    expect(mockAskGemini).not.toHaveBeenCalled();
  });

  it('propagates Gemini errors', async () => {
    mockFindChunks.mockResolvedValueOnce(sampleChunks);
    mockAskGemini.mockRejectedValueOnce(new Error('Gemini 503'));

    await expect(askWithContext('any question')).rejects.toThrow('Gemini 503');
  });

  it('forwards completed history to Gemini and onlyUploadedDocuments to retrieval', async () => {
    const pdfChunk = {
      id: 7,
      documentId: 10,
      filename: 'resume.pdf',
      source: 'doc-10:resume.pdf',
      chunkIndex: 0,
      pageNumber: 1,
      chunkText: 'Abhinav worked on Node.js and PostgreSQL.',
      createdAt: new Date('2026-12-01'),
      distance: 0.22,
    };
    mockFindChunks.mockResolvedValueOnce([pdfChunk]);
    mockAskGemini.mockResolvedValueOnce({
      content: 'He used Node.js and PostgreSQL [Excerpt 1].',
      inputTokens: 120,
      outputTokens: 20,
      model: 'gemini-3.5-flash-lite',
    });

    const history = [
      { role: 'user' as const, content: 'Who is the candidate in the resume?' },
      { role: 'assistant' as const, content: 'The candidate is Abhinav.' },
    ];

    const result = await askWithContext('What stack did he use?', {
      topK: 5,
      distanceThreshold: 0.65,
      history,
      onlyUploadedDocuments: true,
    });

    expect(mockFindChunks).toHaveBeenCalledWith(
      expect.stringContaining('Who is the candidate in the resume?'),
      5,
      0.65,
      { onlyUploadedDocuments: true }
    );
    expect(mockAskGemini).toHaveBeenCalledWith(
      expect.stringContaining('file: resume.pdf, page 1'),
      expect.any(String),
      history
    );
    expect(result.citations).toEqual([
      {
        documentId: 10,
        filename: 'resume.pdf',
        source: 'doc-10:resume.pdf',
        chunkIndex: 0,
        pageNumber: 1,
      },
    ]);
  });

  it('cites both PDF and website sources with distinct metadata', async () => {
    const mixedChunks = [
      {
        id: 7,
        documentId: 10,
        filename: 'resume.pdf',
        sourceType: 'pdf',
        sourceUrl: null,
        source: 'doc-10:resume.pdf',
        chunkIndex: 0,
        pageNumber: 2,
        chunkText: 'Abhinav built backend APIs.',
        createdAt: new Date('2026-12-01'),
        distance: 0.21,
      },
      {
        id: 8,
        documentId: 20,
        filename: 'PostgreSQL Vector Docs',
        sourceType: 'website',
        sourceUrl: 'https://docs.example.com/pgvector',
        source: 'doc-20:https://docs.example.com/pgvector',
        chunkIndex: 1,
        pageNumber: null,
        chunkText: 'pgvector supports cosine distance via <=>.',
        createdAt: new Date('2026-12-02'),
        distance: 0.28,
      },
    ];
    mockFindChunks.mockResolvedValueOnce(mixedChunks);
    mockAskGemini.mockResolvedValueOnce({
      content:
        'Abhinav built backend APIs [Excerpt 1], and pgvector uses <=> [Excerpt 2].',
      inputTokens: 140,
      outputTokens: 30,
      model: 'gemini-3.5-flash-lite',
    });

    const result = await askWithContext('How does his backend use pgvector?', {
      onlyUploadedDocuments: true,
    });

    expect(result.citations).toEqual([
      {
        documentId: 10,
        filename: 'resume.pdf',
        sourceType: 'pdf',
        source: 'doc-10:resume.pdf',
        chunkIndex: 0,
        pageNumber: 2,
      },
      {
        documentId: 20,
        filename: 'PostgreSQL Vector Docs',
        sourceType: 'website',
        sourceUrl: 'https://docs.example.com/pgvector',
        source: 'doc-20:https://docs.example.com/pgvector',
        chunkIndex: 1,
      },
    ]);
  });

  it('does not synthesize citations when Gemini omits [Excerpt N] markers or mentions filenames in prose', () => {
    const chunks = [
      {
        id: 7,
        documentId: 10,
        filename: 'resume.pdf',
        source: 'doc-10:resume.pdf',
        chunkIndex: 0,
        pageNumber: 1,
        chunkText: 'Node.js backend experience.',
        createdAt: new Date(),
        distance: 0.2,
      },
    ];

    const citations = extractCitations(
      'According to resume.pdf, the candidate has Node.js experience.',
      chunks
    );
    expect(citations).toEqual([]);
  });

  it('returns no citations when Gemini returns the insufficient context refusal', () => {
    const citations = extractCitations(
      `${INSUFFICIENT_CONTEXT_ANSWER} [Excerpt 1]`,
      sampleChunks
    );
    expect(citations).toEqual([]);
  });
});

describe('buildRetrievalQuery', () => {
  const history = [
    { role: 'user' as const, content: 'Tell me about the CGL 2026 notice.' },
    { role: 'assistant' as const, content: 'It covers exam dates and eligibility.' },
  ];

  it('enriches pronoun or short follow-up queries with recent user turns', () => {
    const enriched = buildRetrievalQuery('What is the fee for it?', history);
    expect(enriched).toContain('Tell me about the CGL 2026 notice.');
    expect(enriched).toContain('What is the fee for it?');
  });

  it('keeps standalone descriptive questions unchanged on topic switches', () => {
    const standalone =
      'Summarize the manufacturing capabilities and supported CAD file formats';
    expect(buildRetrievalQuery(standalone, history)).toBe(standalone);
  });
});

