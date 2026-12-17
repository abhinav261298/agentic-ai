// src/evaluation/grounding-evaluator.ts
//
// Evaluates answer faithfulness, grounding against context, and correct abstention.
//
// DESIGN:
//   - Identifies unsupported claims (hallucinations/external facts) using an LLM-as-a-judge prompt.
//   - Identifies missing critical information against reference key facts.
//   - Checks for correct abstention on unanswerable questions.
//   - Deterministic keyword and phrase fallback if LLM verification is disabled or fails.

import { askGemini } from '../services/gemini.service';
import { RetrievedChunk } from '../types';
import { EvalQuestion } from './dataset';

export interface GroundingEvaluation {
  questionId: string;
  isAnswerable: boolean;
  didAbstain: boolean;
  abstentionCorrect: boolean;
  isFaithful: boolean;
  groundingRating: 'grounded' | 'partially_grounded' | 'unsupported';
  unsupportedClaims: string[];
  missingFacts: string[];
  keyFactsCovered: number;
  totalKeyFacts: number;
  keyFactsCoverageRate: number;
  judgeReasoning: string;
}

const ABSTENTION_PATTERNS = [
  /do not contain enough information/i,
  /does not contain enough information/i,
  /cannot be answered/i,
  /not mentioned in/i,
  /not mentioned/i,
  /not enough information/i,
  /no information (provided|available|found)/i,
  /insufficient information/i,
  /documents do not (provide|contain|mention)/i,
];

/**
 * Checks whether an answer is an abstention/refusal statement.
 */
export function isAbstention(answer: string): boolean {
  return ABSTENTION_PATTERNS.some((pattern) => pattern.test(answer));
}

/**
 * Check keyword coverage of required key facts.
 */
export function evaluateKeyFactsCoverage(
  answer: string,
  keyFacts: string[]
): { covered: number; total: number; missing: string[] } {
  if (keyFacts.length === 0) {
    return { covered: 0, total: 0, missing: [] };
  }

  const lowerAnswer = answer.toLowerCase();
  const missing: string[] = [];
  let covered = 0;

  for (const fact of keyFacts) {
    if (lowerAnswer.includes(fact.toLowerCase())) {
      covered++;
    } else {
      missing.push(fact);
    }
  }

  return { covered, total: keyFacts.length, missing };
}

const JUDGE_SYSTEM_PROMPT = `\
You are an expert AI evaluator for RAG (Retrieval-Augmented Generation) systems.
Your job is to strictly evaluate whether a generated answer is grounded in the \
provided context excerpts and identify any unsupported claims or missing facts.

EVALUATION CRITERIA:
1. FAITHFULNESS / GROUNDING:
   - Every factual claim in the generated answer MUST be directly supported by the CONTEXT excerpts.
   - If a claim introduces facts NOT present in the CONTEXT (even if factually true in the real world), it is an UNSUPPORTED claim.
   - Minor conversational transitions or direct quotations are allowed.
2. MISSING FACTS:
   - Identify any critical facts from the REFERENCE GROUND TRUTH that the answer omitted.
3. RATING:
   - "grounded": All claims are supported by context excerpts.
   - "partially_grounded": Some claims supported, but includes 1 or more unsupported claims.
   - "unsupported": The core answer is not supported by context or contains major hallucinations.

You MUST reply with ONLY a valid JSON object in this exact format:
{
  "isFaithful": true,
  "groundingRating": "grounded",
  "unsupportedClaims": [],
  "missingFacts": [],
  "reasoning": "Concise 1-2 sentence explanation of the assessment."
}`;

/**
 * Evaluates answer grounding and support against the retrieved chunks.
 *
 * @param question  The evaluation question definition
 * @param answer    The RAG system's generated answer
 * @param context   The retrieved document chunks
 * @param useLlmJudge Whether to run LLM-as-a-judge verification (default: true)
 */
export async function evaluateAnswerGrounding(
  question: EvalQuestion,
  answer: string,
  context: RetrievedChunk[],
  useLlmJudge = true
): Promise<GroundingEvaluation> {
  const didAbstain = isAbstention(answer);
  const abstentionCorrect = question.isAnswerable ? !didAbstain : didAbstain;

  // Check key facts coverage
  const factCheck = evaluateKeyFactsCoverage(answer, question.keyFacts);

  // If question was unanswerable and system correctly abstained:
  if (!question.isAnswerable && didAbstain) {
    return {
      questionId: question.id,
      isAnswerable: false,
      didAbstain: true,
      abstentionCorrect: true,
      isFaithful: true,
      groundingRating: 'grounded',
      unsupportedClaims: [],
      missingFacts: [],
      keyFactsCovered: 0,
      totalKeyFacts: 0,
      keyFactsCoverageRate: 1.0,
      judgeReasoning: 'System correctly abstained on an unanswerable question.',
    };
  }

  // If question was unanswerable but system hallucinated an answer instead of abstaining:
  if (!question.isAnswerable && !didAbstain) {
    return {
      questionId: question.id,
      isAnswerable: false,
      didAbstain: false,
      abstentionCorrect: false,
      isFaithful: false,
      groundingRating: 'unsupported',
      unsupportedClaims: ['System generated an answer for an unanswerable question instead of abstaining.'],
      missingFacts: [],
      keyFactsCovered: 0,
      totalKeyFacts: 0,
      keyFactsCoverageRate: 0.0,
      judgeReasoning: 'Failed abstention: system generated an unsupported answer from ungrounded sources.',
    };
  }

  // If question was answerable but system abstained:
  if (question.isAnswerable && didAbstain) {
    return {
      questionId: question.id,
      isAnswerable: true,
      didAbstain: true,
      abstentionCorrect: false,
      isFaithful: true, // Abstention itself is not a hallucination, but it is an omission failure
      groundingRating: 'unsupported',
      unsupportedClaims: [],
      missingFacts: question.keyFacts,
      keyFactsCovered: 0,
      totalKeyFacts: question.keyFacts.length,
      keyFactsCoverageRate: 0.0,
      judgeReasoning: 'System prematurely abstained on a question that had supporting context.',
    };
  }

  // For answerable questions, evaluate grounding against context
  if (useLlmJudge) {
    try {
      const contextText = context
        .map((c, i) => `[Chunk ${c.chunkIndex} (${c.source})]: ${c.chunkText}`)
        .join('\n\n');

      const judgePrompt = `\
QUESTION: ${question.question}

CONTEXT EXCERPTS:
${contextText || '(No context retrieved)'}

REFERENCE GROUND TRUTH:
${question.groundTruth}

GENERATED ANSWER TO EVALUATE:
${answer}`;

      const judgeResult = await askGemini(judgePrompt, JUDGE_SYSTEM_PROMPT);
      const cleaned = judgeResult.content
        .replace(/^```json\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();

      const parsed = JSON.parse(cleaned);

      return {
        questionId: question.id,
        isAnswerable: true,
        didAbstain: false,
        abstentionCorrect: true,
        isFaithful: Boolean(parsed.isFaithful),
        groundingRating: parsed.groundingRating || (parsed.isFaithful ? 'grounded' : 'partially_grounded'),
        unsupportedClaims: Array.isArray(parsed.unsupportedClaims) ? parsed.unsupportedClaims : [],
        missingFacts: Array.isArray(parsed.missingFacts) && parsed.missingFacts.length > 0
          ? parsed.missingFacts
          : factCheck.missing,
        keyFactsCovered: factCheck.covered,
        totalKeyFacts: factCheck.total,
        keyFactsCoverageRate: factCheck.total > 0 ? factCheck.covered / factCheck.total : 1.0,
        judgeReasoning: parsed.reasoning || 'Evaluated via LLM grounding judge.',
      };
    } catch (err: unknown) {
      console.warn(`[GroundingJudge] LLM judge fallback for ${question.id}:`, err instanceof Error ? err.message : err);
    }
  }

  // Fallback heuristic evaluation
  const isFaithful = factCheck.missing.length === 0;
  return {
    questionId: question.id,
    isAnswerable: true,
    didAbstain: false,
    abstentionCorrect: true,
    isFaithful,
    groundingRating: isFaithful ? 'grounded' : 'partially_grounded',
    unsupportedClaims: [],
    missingFacts: factCheck.missing,
    keyFactsCovered: factCheck.covered,
    totalKeyFacts: factCheck.total,
    keyFactsCoverageRate: factCheck.total > 0 ? factCheck.covered / factCheck.total : 1.0,
    judgeReasoning: 'Heuristic keyword coverage verification.',
  };
}
