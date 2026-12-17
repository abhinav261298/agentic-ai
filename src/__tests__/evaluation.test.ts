// src/__tests__/evaluation.test.ts
//
// Unit tests for RAG evaluation metrics, abstention logic, and citation verification.

import {
  calculateQuestionRetrievalMetrics,
  calculateAggregateRetrievalMetrics,
} from '../evaluation/retrieval-metrics';
import {
  isAbstention,
  evaluateKeyFactsCoverage,
} from '../evaluation/grounding-evaluator';
import { extractCitations } from '../services/rag.service';
import { RetrievedChunk } from '../types';

describe('Retrieval Metrics', () => {
  const dummyChunk = (chunkIndex: number): RetrievedChunk => ({
    id: chunkIndex + 1,
    source: 'makerverse.txt',
    chunkIndex,
    chunkText: `Content of chunk ${chunkIndex}`,
    createdAt: new Date(),
    distance: 0.1 * chunkIndex,
  });

  describe('calculateQuestionRetrievalMetrics', () => {
    it('computes 100% recall and RR=1.0 when top result is the only expected chunk', () => {
      const retrieved = [dummyChunk(2), dummyChunk(0), dummyChunk(1)];
      const score = calculateQuestionRetrievalMetrics('q1', [2], retrieved, 3);

      expect(score.hit).toBe(true);
      expect(score.recallAtK).toBe(1.0);
      expect(score.precisionAtK).toBeCloseTo(1 / 3, 2);
      expect(score.reciprocalRank).toBe(1.0); // 1 / 1
    });

    it('computes partial recall and correct RR for multi-chunk retrieval', () => {
      // Expected: [0, 3]. Retrieved: [2, 0, 4]
      // Relevant chunk 0 found at rank 2. Chunk 3 not retrieved.
      const retrieved = [dummyChunk(2), dummyChunk(0), dummyChunk(4)];
      const score = calculateQuestionRetrievalMetrics('q2', [0, 3], retrieved, 3);

      expect(score.hit).toBe(true);
      expect(score.recallAtK).toBe(0.5); // 1 out of 2 found
      expect(score.precisionAtK).toBeCloseTo(1 / 3, 2);
      expect(score.reciprocalRank).toBe(0.5); // 1 / 2
    });

    it('computes zero metrics when no relevant chunks are retrieved', () => {
      const retrieved = [dummyChunk(1), dummyChunk(4)];
      const score = calculateQuestionRetrievalMetrics('q3', [3], retrieved, 2);

      expect(score.hit).toBe(false);
      expect(score.recallAtK).toBe(0.0);
      expect(score.precisionAtK).toBe(0.0);
      expect(score.reciprocalRank).toBe(0.0);
    });

    it('handles unanswerable questions (empty expected chunks) without penalizing', () => {
      const retrieved = [dummyChunk(0), dummyChunk(1)];
      const score = calculateQuestionRetrievalMetrics('un-1', [], retrieved, 2);

      expect(score.hit).toBe(true);
      expect(score.recallAtK).toBe(0.0);
      expect(score.reciprocalRank).toBe(0.0);
    });
  });

  describe('calculateAggregateRetrievalMetrics', () => {
    it('accurately aggregates recall, precision, MRR, and hit rate', () => {
      const scores = [
        {
          questionId: 'q1',
          expectedChunks: [0],
          retrievedChunks: [0, 1],
          hit: true,
          recallAtK: 1.0,
          precisionAtK: 0.5,
          reciprocalRank: 1.0, // rank 1
        },
        {
          questionId: 'q2',
          expectedChunks: [2],
          retrievedChunks: [1, 2],
          hit: true,
          recallAtK: 1.0,
          precisionAtK: 0.5,
          reciprocalRank: 0.5, // rank 2
        },
        {
          questionId: 'q3',
          expectedChunks: [3],
          retrievedChunks: [1, 2],
          hit: false,
          recallAtK: 0.0,
          precisionAtK: 0.0,
          reciprocalRank: 0.0, // not retrieved
        },
      ];

      const agg = calculateAggregateRetrievalMetrics(scores);
      expect(agg.totalEvaluated).toBe(3);
      expect(agg.hitCount).toBe(2);
      expect(agg.hitRate).toBeCloseTo(2 / 3, 2);
      expect(agg.meanRecallAtK).toBeCloseTo((1.0 + 1.0 + 0.0) / 3, 2);
      expect(agg.meanReciprocalRank).toBeCloseTo((1.0 + 0.5 + 0.0) / 3, 2); // 0.5
    });
  });
});

describe('Grounding & Abstention Logic', () => {
  describe('isAbstention', () => {
    it('detects standard abstention phrases', () => {
      expect(
        isAbstention('The available documents do not contain enough information to answer this question.')
      ).toBe(true);

      expect(
        isAbstention('This information is not mentioned in the provided documents.')
      ).toBe(true);

      expect(
        isAbstention('There is not enough information available to answer.')
      ).toBe(true);
    });

    it('does not flag grounded factual answers as abstentions', () => {
      expect(
        isAbstention('MakerVerse uses PostgreSQL as its primary relational database.')
      ).toBe(false);

      expect(
        isAbstention('Supported CAD formats include STEP, STP, and STL.')
      ).toBe(false);
    });
  });

  describe('evaluateKeyFactsCoverage', () => {
    it('detects present and missing key facts correctly', () => {
      const answer = 'MakerVerse supports STEP and STL formats for CAD upload.';
      const keyFacts = ['STEP', 'STP', 'STL'];

      const result = evaluateKeyFactsCoverage(answer, keyFacts);
      expect(result.covered).toBe(2);
      expect(result.total).toBe(3);
      expect(result.missing).toEqual(['STP']);
    });
  });
});

describe('Citation Extraction & Grounding Verification', () => {
  const availableChunks: RetrievedChunk[] = [
    {
      id: 1,
      source: 'makerverse.txt',
      chunkIndex: 0,
      chunkText: 'Text of chunk 0',
      createdAt: new Date(),
      distance: 0.1,
    },
    {
      id: 2,
      source: 'makerverse.txt',
      chunkIndex: 3,
      chunkText: 'Text of chunk 3',
      createdAt: new Date(),
      distance: 0.2,
    },
  ];

  it('extracts valid [source#chunk-N] citations', () => {
    const answer = 'PostgreSQL is used [makerverse.txt#chunk-3] and STEP files are supported [makerverse.txt#chunk-0].';
    const citations = extractCitations(answer, availableChunks);

    expect(citations).toHaveLength(2);
    expect(citations).toContainEqual({ source: 'makerverse.txt', chunkIndex: 3 });
    expect(citations).toContainEqual({ source: 'makerverse.txt', chunkIndex: 0 });
  });

  it('rejects citations for chunks that were NOT in the retrieved context', () => {
    // chunk 5 was not in availableChunks!
    const answer = 'Hallucinated citation [makerverse.txt#chunk-5].';
    const citations = extractCitations(answer, availableChunks);

    expect(citations).toHaveLength(0);
  });
});

