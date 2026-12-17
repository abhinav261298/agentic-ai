// src/evaluation/retrieval-metrics.ts
//
// Calculates information retrieval metrics for evaluating vector search performance:
//   - Recall@K
//   - Precision@K
//   - Reciprocal Rank (RR) and Mean Reciprocal Rank (MRR)
//   - Hit@K (Retrieval Pass)

import { RetrievedChunk } from '../types';

export interface RetrievalScore {
  questionId: string;
  expectedChunks: number[];
  retrievedChunks: number[];
  hit: boolean;          // Was at least 1 expected chunk retrieved?
  recallAtK: number;     // Proportion of expected chunks retrieved (0.0 to 1.0)
  precisionAtK: number;  // Proportion of retrieved chunks that were expected (0.0 to 1.0)
  reciprocalRank: number;// 1 / rank of first relevant chunk (0.0 if none)
}

export interface AggregateRetrievalMetrics {
  totalEvaluated: number;
  hitCount: number;
  hitRate: number;            // Percentage of queries where at least 1 expected chunk was retrieved
  meanRecallAtK: number;      // Average Recall@K across all evaluated queries
  meanPrecisionAtK: number;   // Average Precision@K across all evaluated queries
  meanReciprocalRank: number; // Average Reciprocal Rank across all evaluated queries (MRR)
}

/**
 * Compute retrieval metrics for a single question.
 *
 * @param questionId       Unique identifier for reporting
 * @param expectedIndices  Zero-based indices of ground-truth chunks
 * @param retrievedChunks  Retrieved chunks in ranked order (rank 1 = index 0)
 * @param k                Cutoff rank K (default: retrievedChunks.length)
 */
export function calculateQuestionRetrievalMetrics(
  questionId: string,
  expectedIndices: number[],
  retrievedChunks: RetrievedChunk[],
  k?: number
): RetrievalScore {
  const effectiveK = k ? Math.min(k, retrievedChunks.length) : retrievedChunks.length;
  const topKChunks = retrievedChunks.slice(0, effectiveK);
  const retrievedIndices = topKChunks.map((c) => c.chunkIndex);

  // If question has no expected chunks (unanswerable question), retrieval metrics are not applicable
  if (expectedIndices.length === 0) {
    return {
      questionId,
      expectedChunks: [],
      retrievedChunks: retrievedIndices,
      hit: true, // Not penalized as no chunk was expected
      recallAtK: 0.0,
      precisionAtK: 0.0,
      reciprocalRank: 0.0,
    };
  }

  const expectedSet = new Set(expectedIndices);
  const matchedChunks = retrievedIndices.filter((idx) => expectedSet.has(idx));
  const uniqueMatched = new Set(matchedChunks);

  // 1. Recall@K = |Retrieved ∩ Expected| / |Expected|
  const recallAtK = expectedIndices.length > 0 ? uniqueMatched.size / expectedIndices.length : 0;

  // 2. Precision@K = |Retrieved ∩ Expected| / K
  const precisionAtK = effectiveK > 0 ? matchedChunks.length / effectiveK : 0;

  // 3. Reciprocal Rank = 1 / rank of FIRST relevant chunk (1-based)
  let reciprocalRank = 0;
  for (let rank = 0; rank < retrievedIndices.length; rank++) {
    if (expectedSet.has(retrievedIndices[rank])) {
      reciprocalRank = 1 / (rank + 1);
      break;
    }
  }

  const hit = matchedChunks.length > 0;

  return {
    questionId,
    expectedChunks: expectedIndices,
    retrievedChunks: retrievedIndices,
    hit,
    recallAtK,
    precisionAtK,
    reciprocalRank,
  };
}

/**
 * Compute aggregate retrieval metrics across all evaluated queries.
 *
 * @param scores Array of individual RetrievalScore objects
 */
export function calculateAggregateRetrievalMetrics(
  scores: RetrievalScore[]
): AggregateRetrievalMetrics {
  // Only evaluate queries that have expected chunks (i.e. answerable queries)
  const relevantScores = scores.filter((s) => s.expectedChunks.length > 0);

  if (relevantScores.length === 0) {
    return {
      totalEvaluated: 0,
      hitCount: 0,
      hitRate: 0,
      meanRecallAtK: 0,
      meanPrecisionAtK: 0,
      meanReciprocalRank: 0,
    };
  }

  const total = relevantScores.length;
  const hitCount = relevantScores.filter((s) => s.hit).length;
  const sumRecall = relevantScores.reduce((acc, s) => acc + s.recallAtK, 0);
  const sumPrecision = relevantScores.reduce((acc, s) => acc + s.precisionAtK, 0);
  const sumRR = relevantScores.reduce((acc, s) => acc + s.reciprocalRank, 0);

  return {
    totalEvaluated: total,
    hitCount,
    hitRate: hitCount / total,
    meanRecallAtK: sumRecall / total,
    meanPrecisionAtK: sumPrecision / total,
    meanReciprocalRank: sumRR / total,
  };
}

