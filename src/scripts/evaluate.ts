// src/scripts/evaluate.ts
//
// Standalone evaluation runner for the RAG pipeline.
//
// Evaluates:
//   1. Retrieval performance (Recall@K, Precision@K, MRR, HitRate)
//   2. Answer grounding & faithfulness (unsupported claims, hallucination detection)
//   3. Correct abstention on unanswerable questions
//   4. Key facts coverage
//   5. Source citations
//
// Usage:
//   npm run eval
//   npx tsx src/scripts/evaluate.ts [--topK 3] [--threshold 1.0] [--fast]

import fs from 'fs';
import path from 'path';
import { EVALUATION_DATASET, EvalQuestion } from '../evaluation/dataset';
import {
  calculateQuestionRetrievalMetrics,
  calculateAggregateRetrievalMetrics,
  RetrievalScore,
} from '../evaluation/retrieval-metrics';
import {
  evaluateAnswerGrounding,
  GroundingEvaluation,
} from '../evaluation/grounding-evaluator';
import { findRelevantChunks } from '../services/retrieval.service';
import { askWithContext } from '../services/rag.service';
import { pool } from '../db/pool';
import { RetrievedChunk, RagResult } from '../types';

interface QuestionEvalResult {
  question: EvalQuestion;
  retrievedChunks: RetrievedChunk[];
  ragResult: RagResult;
  retrievalScore: RetrievalScore;
  groundingEval: GroundingEvaluation;
  passed: boolean;
  failureReasons: string[];
}

function parseCliArgs() {
  const args = process.argv.slice(2);
  let topK = 3;
  let distanceThreshold = 1.0;
  let fast = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--topK' && args[i + 1]) {
      topK = parseInt(args[i + 1], 10);
      i++;
    } else if (args[i] === '--threshold' && args[i + 1]) {
      distanceThreshold = parseFloat(args[i + 1]);
      i++;
    } else if (args[i] === '--fast') {
      fast = true;
    }
  }

  return { topK, distanceThreshold, useLlmJudge: !fast };
}

function formatTable(headers: string[], rows: string[][]): string {
  const colWidths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] || '').length))
  );

  const formatRow = (cols: string[]) =>
    '| ' + cols.map((c, i) => c.padEnd(colWidths[i])).join(' | ') + ' |';

  const separator =
    '|-' + colWidths.map((w) => '-'.repeat(w)).join('-|-') + '-|';

  return [formatRow(headers), separator, ...rows.map(formatRow)].join('\n');
}

async function runEvaluation() {
  const { topK, distanceThreshold, useLlmJudge } = parseCliArgs();

  console.log('══════════════════════════════════════════════════════════════════════');
  console.log('  MakerVerse RAG Evaluation & Grounding Benchmark');
  console.log('══════════════════════════════════════════════════════════════════════');
  console.log(`  Questions      : ${EVALUATION_DATASET.length}`);
  console.log(`  Retrieval topK : ${topK}`);
  console.log(`  Threshold      : ${distanceThreshold}`);
  console.log(`  LLM Judge      : ${useLlmJudge ? 'Enabled (Gemini)' : 'Disabled (fast heuristics)'}`);
  console.log('──────────────────────────────────────────────────────────────────────\n');

  const results: QuestionEvalResult[] = [];
  const retrievalScores: RetrievalScore[] = [];

  for (let i = 0; i < EVALUATION_DATASET.length; i++) {
    const q = EVALUATION_DATASET[i];
    process.stdout.write(`  [${i + 1}/${EVALUATION_DATASET.length}] Evaluating "${q.id}" (${q.category})... `);

    try {
      // 1. Evaluate semantic retrieval
      const retrieved = await findRelevantChunks(q.question, topK, distanceThreshold);
      const retScore = calculateQuestionRetrievalMetrics(q.id, q.expectedChunkIndices, retrieved, topK);
      retrievalScores.push(retScore);

      // 2. Evaluate RAG answer generation
      const ragResult = await askWithContext(q.question, { topK, distanceThreshold });

      // 3. Evaluate answer grounding & abstention
      const grounding = await evaluateAnswerGrounding(q, ragResult.answer, retrieved, useLlmJudge);

      // Determine overall pass/fail for this question
      const failureReasons: string[] = [];
      if (q.isAnswerable) {
        if (!retScore.hit) {
          failureReasons.push(`Retrieval miss: none of expected chunks [${q.expectedChunkIndices.join(', ')}] retrieved in top-${topK}`);
        }
        if (grounding.didAbstain) {
          failureReasons.push('Premature abstention: system refused to answer when context was available');
        }
        if (grounding.unsupportedClaims.length > 0) {
          failureReasons.push(`Unsupported claims detected: ${grounding.unsupportedClaims.join('; ')}`);
        }
        if (!grounding.isFaithful) {
          failureReasons.push('Answer rated ungrounded or partially ungrounded by judge');
        }
      } else {
        if (!grounding.abstentionCorrect) {
          failureReasons.push('Failed abstention: system hallucinated an answer for an unanswerable question');
        }
      }

      const passed = failureReasons.length === 0;
      results.push({
        question: q,
        retrievedChunks: retrieved,
        ragResult,
        retrievalScore: retScore,
        groundingEval: grounding,
        passed,
        failureReasons,
      });

      console.log(passed ? '✅ PASS' : '❌ FAIL');
    } catch (err) {
      console.log('💥 ERROR');
      console.error(`     Error on ${q.id}:`, err instanceof Error ? err.message : err);
    }
  }

  // Compute aggregate statistics
  const aggregateRetrieval = calculateAggregateRetrievalMetrics(retrievalScores);
  const totalQuestions = results.length;
  const passedQuestions = results.filter((r) => r.passed).length;
  const answerableResults = results.filter((r) => r.question.isAnswerable);
  const unanswerableResults = results.filter((r) => !r.question.isAnswerable);

  const abstentionCorrectCount = unanswerableResults.filter((r) => r.groundingEval.abstentionCorrect).length;
  const faithfulCount = answerableResults.filter((r) => r.groundingEval.isFaithful).length;
  const keyFactsAvgCoverage =
    answerableResults.reduce((acc, r) => acc + r.groundingEval.keyFactsCoverageRate, 0) /
    (answerableResults.length || 1);

  // ── Print Terminal Report ──────────────────────────────────────────────────
  console.log('\n══════════════════════════════════════════════════════════════════════');
  console.log('  EVALUATION SUMMARY');
  console.log('══════════════════════════════════════════════════════════════════════');
  console.log(`  Total Questions Tested    : ${totalQuestions}`);
  console.log(`  Overall Pass Rate         : ${passedQuestions}/${totalQuestions} (${((passedQuestions / totalQuestions) * 100).toFixed(1)}%)`);
  console.log(`  Answerable Questions      : ${answerableResults.length}`);
  console.log(`  Unanswerable Questions    : ${unanswerableResults.length}`);
  console.log('──────────────────────────────────────────────────────────────────────');
  console.log('  RETRIEVAL METRICS:');
  console.log(`  • Hit Rate @ ${topK}           : ${(aggregateRetrieval.hitRate * 100).toFixed(1)}% (${aggregateRetrieval.hitCount}/${aggregateRetrieval.totalEvaluated})`);
  console.log(`  • Mean Recall @ ${topK}        : ${(aggregateRetrieval.meanRecallAtK * 100).toFixed(1)}%`);
  console.log(`  • Mean Precision @ ${topK}     : ${(aggregateRetrieval.meanPrecisionAtK * 100).toFixed(1)}%`);
  console.log(`  • Mean Reciprocal Rank (MRR): ${aggregateRetrieval.meanReciprocalRank.toFixed(3)}`);
  console.log('──────────────────────────────────────────────────────────────────────');
  console.log('  GROUNDING & GENERATION METRICS:');
  console.log(`  • Faithfulness / Grounded : ${(faithfulCount / (answerableResults.length || 1) * 100).toFixed(1)}% (${faithfulCount}/${answerableResults.length})`);
  console.log(`  • Correct Abstention Rate : ${(abstentionCorrectCount / (unanswerableResults.length || 1) * 100).toFixed(1)}% (${abstentionCorrectCount}/${unanswerableResults.length})`);
  console.log(`  • Key Facts Coverage      : ${(keyFactsAvgCoverage * 100).toFixed(1)}%`);
  console.log('══════════════════════════════════════════════════════════════════════\n');

  // Category breakdown
  const categories = Array.from(new Set(results.map((r) => r.question.category)));
  console.log('── Performance by Question Category ──────────────────────────────────');
  const catRows: string[][] = categories.map((cat) => {
    const catResults = results.filter((r) => r.question.category === cat);
    const catPassed = catResults.filter((r) => r.passed).length;
    const catRetrievalHits = catResults.filter((r) => r.retrievalScore.hit).length;
    const catHitRate = catResults[0].question.isAnswerable
      ? `${((catRetrievalHits / catResults.length) * 100).toFixed(0)}%`
      : 'N/A';
    return [
      cat,
      `${catResults.length}`,
      `${catPassed}/${catResults.length}`,
      `${((catPassed / catResults.length) * 100).toFixed(1)}%`,
      catHitRate,
    ];
  });
  console.log(formatTable(['Category', 'Total', 'Passed', 'Pass Rate', `Hit@${topK}`], catRows));

  // Failed questions diagnostic
  const failedResults = results.filter((r) => !r.passed);
  if (failedResults.length > 0) {
    console.log('\n── Failed Questions Diagnostic ─────────────────────────────────────────');
    failedResults.forEach((r, idx) => {
      console.log(`\n[${idx + 1}] ID: ${r.question.id} (${r.question.category})`);
      console.log(`    Question  : ${r.question.question}`);
      console.log(`    Expected  : Chunks [${r.question.expectedChunkIndices.join(', ')}] | Answerable: ${r.question.isAnswerable}`);
      console.log(`    Retrieved : Chunks [${r.retrievalScore.retrievedChunks.join(', ')}] (Recall: ${(r.retrievalScore.recallAtK * 100).toFixed(0)}%, RR: ${r.retrievalScore.reciprocalRank.toFixed(2)})`);
      console.log(`    Failures  :`);
      r.failureReasons.forEach((f) => console.log(`      • ${f}`));
      console.log(`    Generated Answer Preview: "${r.ragResult.answer.slice(0, 140).replace(/\n/g, ' ')}..."`);
      if (r.groundingEval.unsupportedClaims.length > 0) {
        console.log(`    Unsupported Claims: ${JSON.stringify(r.groundingEval.unsupportedClaims)}`);
      }
    });
  } else {
    console.log('\n🎉 All evaluation questions passed with zero failures!');
  }

  // ── Generate Markdown Report File ──────────────────────────────────────────
  const reportPath = path.resolve(process.cwd(), 'eval-report.md');
  const mdReport = generateMarkdownReport({
    topK,
    distanceThreshold,
    useLlmJudge,
    totalQuestions,
    passedQuestions,
    aggregateRetrieval,
    answerableResults,
    unanswerableResults,
    abstentionCorrectCount,
    faithfulCount,
    keyFactsAvgCoverage,
    results,
  });

  fs.writeFileSync(reportPath, mdReport, 'utf-8');
  console.log(`\n📄 Detailed evaluation report written to: ${reportPath}\n`);
}

function generateMarkdownReport(data: {
  topK: number;
  distanceThreshold: number;
  useLlmJudge: boolean;
  totalQuestions: number;
  passedQuestions: number;
  aggregateRetrieval: ReturnType<typeof calculateAggregateRetrievalMetrics>;
  answerableResults: QuestionEvalResult[];
  unanswerableResults: QuestionEvalResult[];
  abstentionCorrectCount: number;
  faithfulCount: number;
  keyFactsAvgCoverage: number;
  results: QuestionEvalResult[];
}): string {
  const {
    topK,
    distanceThreshold,
    useLlmJudge,
    totalQuestions,
    passedQuestions,
    aggregateRetrieval,
    answerableResults,
    unanswerableResults,
    abstentionCorrectCount,
    faithfulCount,
    keyFactsAvgCoverage,
    results,
  } = data;

  const summaryRows = [
    ['Metric', 'Value', 'Benchmark Target'],
    ['Overall Question Pass Rate', `${passedQuestions}/${totalQuestions} (${((passedQuestions / totalQuestions) * 100).toFixed(1)}%)`, '≥ 85%'],
    [`Retrieval Hit Rate @ ${topK}`, `${(aggregateRetrieval.hitRate * 100).toFixed(1)}%`, '≥ 90%'],
    [`Mean Recall @ ${topK}`, `${(aggregateRetrieval.meanRecallAtK * 100).toFixed(1)}%`, '≥ 80%'],
    [`Mean Precision @ ${topK}`, `${(aggregateRetrieval.meanPrecisionAtK * 100).toFixed(1)}%`, 'Context Dependent'],
    ['Mean Reciprocal Rank (MRR)', aggregateRetrieval.meanReciprocalRank.toFixed(3), '≥ 0.800'],
    ['Answer Faithfulness / Grounding', `${(faithfulCount / (answerableResults.length || 1) * 100).toFixed(1)}%`, '≥ 95%'],
    ['Correct Abstention Rate', `${(abstentionCorrectCount / (unanswerableResults.length || 1) * 100).toFixed(1)}%`, '100%'],
    ['Key Facts Coverage', `${(keyFactsAvgCoverage * 100).toFixed(1)}%`, '≥ 85%'],
  ];

  const detailRows = results.map((r) => [
    r.question.id,
    r.question.category,
    r.question.isAnswerable ? 'Yes' : 'No',
    r.question.expectedChunkIndices.length > 0 ? `[${r.question.expectedChunkIndices.join(',')}]` : '[]',
    `[${r.retrievalScore.retrievedChunks.join(',')}]`,
    r.question.isAnswerable ? r.retrievalScore.recallAtK.toFixed(2) : 'N/A',
    r.question.isAnswerable ? r.retrievalScore.reciprocalRank.toFixed(2) : 'N/A',
    r.groundingEval.groundingRating,
    r.groundingEval.abstentionCorrect ? '✅' : '❌',
    r.passed ? '✅ PASS' : '❌ FAIL',
  ]);

  const detailHeaders = ['ID', 'Category', 'Answerable', 'Expected', 'Retrieved', 'Recall', 'RR', 'Grounding', 'Abstention', 'Status'];

  return `# RAG Evaluation & Grounding Report

**Generated on:** ${new Date().toISOString()}  
**Configuration:** \`topK=${topK}\`, \`distanceThreshold=${distanceThreshold}\`, \`judge=${useLlmJudge ? 'Gemini' : 'Heuristic'}\`

---

## 1. Executive Summary

| ${summaryRows[0].join(' | ')} |
|---|---|---|
${summaryRows.slice(1).map((r) => `| ${r.join(' | ')} |`).join('\n')}

---

## 2. Metric Explanations

- **Recall@K**: Proportion of ground-truth chunks retrieved in top-${topK}. Evaluates whether the retriever found all required pieces of information.
- **Precision@K**: Proportion of retrieved chunks that were relevant. Evaluates noise density in the prompt context.
- **Mean Reciprocal Rank (MRR)**: Average of $1 / \\text{rank}$ of the first relevant chunk retrieved. Measures ranking quality (1.0 = first result always relevant).
- **Faithfulness / Grounding**: Verified via LLM-as-a-judge checking that all statements in the answer are directly supported by retrieved chunks, with 0 unsupported claims.
- **Abstention Accuracy**: Correct refusal when questions cannot be answered from the document corpus.

---

## 3. Question-by-Question Diagnostic Matrix

| ${detailHeaders.join(' | ')} |
|---|---|---|---|---|---|---|---|---|---|
${detailRows.map((r) => `| ${r.join(' | ')} |`).join('\n')}

---

## 4. Diagnostics of Failed Queries

${
  results.filter((r) => !r.passed).length === 0
    ? '_All queries passed successfully._'
    : results
        .filter((r) => !r.passed)
        .map(
          (r) => `### Query \`${r.question.id}\` (${r.question.category})
- **Question:** "${r.question.question}"
- **Expected Chunks:** \`[${r.question.expectedChunkIndices.join(', ')}]\`
- **Retrieved Chunks:** \`[${r.retrievalScore.retrievedChunks.join(', ')}]\`
- **Generated Answer:**
  > ${r.ragResult.answer.replace(/\n/g, ' ')}
- **Failure Diagnoses:**
${r.failureReasons.map((f) => `  - ${f}`).join('\n')}
${r.groundingEval.unsupportedClaims.length > 0 ? `- **Unsupported Claims:**\n${r.groundingEval.unsupportedClaims.map((c) => `    * ${c}`).join('\n')}` : ''}
`
        )
        .join('\n')
}
`;
}

// ── Execute and safely disconnect DB ─────────────────────────────────────────
runEvaluation()
  .catch((err) => {
    console.error('Fatal evaluation error:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });

