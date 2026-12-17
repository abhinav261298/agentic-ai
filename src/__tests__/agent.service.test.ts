// src/__tests__/agent.service.test.ts
//
// Tests for the MakerVerse AI agent — covers all 7 scenarios from task.md §6.
//
// MOCK STRATEGY (@swc/jest):
//   @swc/jest hoists jest.mock() calls, but variables initialised with jest.fn()
//   in the outer scope are NOT available inside the factory (they evaluate to
//   undefined at hoist time). The correct pattern is:
//     - Define mock functions INSIDE the jest.mock factory.
//     - Retrieve them back via jest.mocked() after import.
//   See: https://jestjs.io/docs/es6-class-mocks#calling-jestmock-with-the-module-factory-parameter

// ─── Module mocks ─────────────────────────────────────────────────────────────

// Mock @google/genai. We define generateContent inside the factory so it
// is available when the module is first evaluated.
jest.mock('@google/genai', () => {
  const generateContent = jest.fn();
  const mockInstance = { models: { generateContent } };
  const MockGoogleGenAI = jest.fn(() => mockInstance);
  // Store on the constructor so tests can access it via MockGoogleGenAI.mockInstance
  (MockGoogleGenAI as unknown as Record<string, unknown>).__mockInstance = mockInstance;

  return {
    __esModule: true,
    GoogleGenAI: MockGoogleGenAI,
    // Type enum used by agent.service.ts
    Type: {
      TYPE_UNSPECIFIED: 'TYPE_UNSPECIFIED',
      STRING: 'STRING',
      NUMBER: 'NUMBER',
      INTEGER: 'INTEGER',
      BOOLEAN: 'BOOLEAN',
      ARRAY: 'ARRAY',
      OBJECT: 'OBJECT',
    },
  };
});

// Mock the retrieval service.
jest.mock('../services/retrieval.service', () => ({
  __esModule: true,
  findRelevantChunks: jest.fn(),
}));

// ─── Imports (after mocks) ─────────────────────────────────────────────────────

import { GoogleGenAI } from '@google/genai';
import { findRelevantChunks } from '../services/retrieval.service';
import { runAgent, MAX_ITERATIONS } from '../agent/agent.service';

// ─── Typed mock handles ────────────────────────────────────────────────────────

// Retrieve the shared mock instance that GoogleGenAI returns.
const mockGoogleGenAIConstructor = jest.mocked(GoogleGenAI);
// The constructor returns the same object every time, grab it from the first call after import.
// We access generateContent via the shared __mockInstance stored in factory.
const mockInstance = (mockGoogleGenAIConstructor as unknown as Record<string, unknown>).__mockInstance as {
  models: { generateContent: jest.Mock };
};
const mockGenerateContent = mockInstance.models.generateContent;

const mockFindRelevantChunks = jest.mocked(findRelevantChunks);

// ─── Helpers ───────────────────────────────────────────────────────────────────

/** Build a mock Gemini response that returns a final text answer. */
function makeTextResponse(
  text: string,
  usage = { promptTokenCount: 10, candidatesTokenCount: 20 }
) {
  return {
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: usage,
  };
}

/** Build a mock Gemini response that requests one or more function calls. */
function makeFunctionCallResponse(
  calls: Array<{ name: string; args: Record<string, unknown>; id?: string }>,
  usage = { promptTokenCount: 10, candidatesTokenCount: 5 }
) {
  return {
    candidates: [{
      content: {
        parts: calls.map(({ name, args, id }) => ({
          functionCall: { name, args, id: id ?? `call_${name}` },
        })),
      },
    }],
    usageMetadata: usage,
  };
}

/** Minimal RetrievedChunk for the retrieval mock. */
function makeChunk(overrides: {
  source?: string; chunkIndex?: number; chunkText?: string; distance?: number;
} = {}) {
  return {
    id: 1,
    source: overrides.source ?? 'makerverse.txt',
    chunkIndex: overrides.chunkIndex ?? 0,
    chunkText: overrides.chunkText ?? 'MakerVerse supports CNC machining, FDM, SLS, SLA.',
    createdAt: new Date(),
    distance: overrides.distance ?? 0.1,
  };
}

// ─── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  mockGenerateContent.mockReset();
  mockFindRelevantChunks.mockReset();
});

// ─── Scenario 1: Question that uses getPlatformCapabilities ───────────────────

describe('Scenario 1 — getPlatformCapabilities tool', () => {
  it('calls getPlatformCapabilities when asked about manufacturing technologies', async () => {
    // First call: Gemini requests getPlatformCapabilities
    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'getPlatformCapabilities',
          args: { category: 'manufacturingTechnologies' },
        }])
      )
      // Second call: Gemini synthesises a text answer from tool results
      .mockResolvedValueOnce(makeTextResponse(
        'MakerVerse supports CNC machining, FDM, SLS, and SLA.'
      ));

    const result = await runAgent('What manufacturing technologies does MakerVerse support?');

    expect(result.toolCallsMade).toHaveLength(1);
    expect(result.toolCallsMade[0].toolName).toBe('getPlatformCapabilities');
    expect(result.toolCallsMade[0].arguments).toEqual({ category: 'manufacturingTechnologies' });
    expect(result.toolCallsMade[0].error).toBeUndefined();
    expect(result.answer).toContain('CNC');
    expect(result.stoppedDueToIterationLimit).toBe(false);
    expect(result.iterationsUsed).toBe(2);
  });
});

// ─── Scenario 2: Question that uses searchKnowledgeBase ──────────────────────

describe('Scenario 2 — searchKnowledgeBase tool', () => {
  it('calls searchKnowledgeBase for a detailed document question', async () => {
    mockFindRelevantChunks.mockResolvedValueOnce([
      makeChunk({ chunkText: 'Suppliers can review quotation requests.' }),
    ]);

    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'searchKnowledgeBase',
          args: { query: 'supplier quotation review workflow', topK: 3 },
        }])
      )
      .mockResolvedValueOnce(makeTextResponse(
        'Suppliers can review quotation requests and provide pricing and delivery information.'
      ));

    const result = await runAgent('How do suppliers review quotation requests?');

    expect(result.toolCallsMade).toHaveLength(1);
    expect(result.toolCallsMade[0].toolName).toBe('searchKnowledgeBase');
    expect(result.toolCallsMade[0].error).toBeUndefined();
    // Verify retrieval service was called with the right arguments
    expect(mockFindRelevantChunks).toHaveBeenCalledWith(
      'supplier quotation review workflow', 3, 1.0
    );
    expect(result.answer).toContain('Suppliers');
  });
});

// ─── Scenario 3: Question requiring both tools ────────────────────────────────

describe('Scenario 3 — both tools called', () => {
  it('calls both tools in sequence', async () => {
    mockFindRelevantChunks.mockResolvedValueOnce([
      makeChunk({ chunkText: 'AWS S3 is used for file storage.' }),
    ]);

    mockGenerateContent
      // First call: Gemini requests getPlatformCapabilities
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'getPlatformCapabilities',
          args: { category: 'backgroundProcessing' },
        }])
      )
      // Second call: Gemini requests searchKnowledgeBase for more detail
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'searchKnowledgeBase',
          args: { query: 'AWS S3 SQS SNS Lambda file storage' },
        }])
      )
      // Third call: Gemini gives final answer
      .mockResolvedValueOnce(makeTextResponse(
        'MakerVerse uses S3 for storage, SQS for async processing, SNS for notifications, and Lambda for workflows.'
      ));

    const result = await runAgent(
      'What AWS services does MakerVerse use and how are they used?'
    );

    expect(result.toolCallsMade).toHaveLength(2);
    expect(result.toolCallsMade[0].toolName).toBe('getPlatformCapabilities');
    expect(result.toolCallsMade[1].toolName).toBe('searchKnowledgeBase');
    expect(result.stoppedDueToIterationLimit).toBe(false);
  });
});

// ─── Scenario 4: Unrelated question — no tool call ───────────────────────────

describe('Scenario 4 — unrelated question', () => {
  it('returns an answer without calling any tool for an unrelated question', async () => {
    mockGenerateContent.mockResolvedValueOnce(
      makeTextResponse('The capital of France is Paris.')
    );

    const result = await runAgent('What is the capital of France?');

    expect(result.toolCallsMade).toHaveLength(0);
    expect(result.answer).toContain('Paris');
    expect(result.iterationsUsed).toBe(1);
  });
});

// ─── Scenario 5: Tool failure ─────────────────────────────────────────────────

describe('Scenario 5 — tool failure', () => {
  it('passes tool error back to Gemini and continues to a final answer', async () => {
    // DB is down — retrieval service throws
    mockFindRelevantChunks.mockRejectedValueOnce(new Error('DB connection refused'));

    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'searchKnowledgeBase',
          args: { query: 'any query' },
        }])
      )
      .mockResolvedValueOnce(makeTextResponse(
        'I could not retrieve information due to a database error.'
      ));

    const result = await runAgent('Tell me about MakerVerse quotations');

    // Tool error should be recorded but NOT thrown
    expect(result.toolCallsMade).toHaveLength(1);
    expect(result.toolCallsMade[0].error).toContain('DB connection refused');
    expect(result.answer).toBeTruthy();
    expect(result.stoppedDueToIterationLimit).toBe(false);
  });
});

// ─── Scenario 6: Invalid tool arguments ──────────────────────────────────────

describe('Scenario 6 — invalid tool arguments', () => {
  it('reports a validation error when Gemini passes an empty query to searchKnowledgeBase', async () => {
    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'searchKnowledgeBase',
          args: { query: '' },   // Empty string — fails validation
        }])
      )
      .mockResolvedValueOnce(makeTextResponse(
        'I could not search because the query was empty.'
      ));

    const result = await runAgent('Search with empty query test');

    expect(result.toolCallsMade[0].error).toMatch(/non-empty string/);
    // The retrieval service should NOT be called for an invalid query
    expect(mockFindRelevantChunks).not.toHaveBeenCalled();
    expect(result.stoppedDueToIterationLimit).toBe(false);
  });

  it('reports a validation error for an unknown getPlatformCapabilities category', async () => {
    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'getPlatformCapabilities',
          args: { category: 'nonExistentCategory' },
        }])
      )
      .mockResolvedValueOnce(makeTextResponse('I could not get capabilities.'));

    const result = await runAgent('Test with invalid category');

    expect(result.toolCallsMade[0].error).toMatch(/unknown category/);
  });

  it('reports an error for an unregistered tool name', async () => {
    mockGenerateContent
      .mockResolvedValueOnce(
        makeFunctionCallResponse([{
          name: 'dropTable',       // Not a registered tool (security: should be blocked)
          args: { table: 'users' },
        }])
      )
      .mockResolvedValueOnce(makeTextResponse('I cannot do that.'));

    const result = await runAgent('Test with unknown tool');

    expect(result.toolCallsMade[0].error).toMatch(/not registered/);
  });
});

// ─── Scenario 7: Maximum tool iteration limit ─────────────────────────────────

describe('Scenario 7 — iteration limit', () => {
  it('stops and returns a limit-reached message after MAX_ITERATIONS', async () => {
    // Every Gemini call returns a tool call — it never produces a text answer.
    mockFindRelevantChunks.mockResolvedValue([makeChunk()]);
    mockGenerateContent.mockResolvedValue(
      makeFunctionCallResponse([{
        name: 'searchKnowledgeBase',
        args: { query: 'infinite loop test' },
      }])
    );

    const result = await runAgent('Keep calling tools forever please');

    expect(result.stoppedDueToIterationLimit).toBe(true);
    expect(result.iterationsUsed).toBe(MAX_ITERATIONS);
    expect(result.answer).toMatch(/maximum iteration limit/i);
  });
});
