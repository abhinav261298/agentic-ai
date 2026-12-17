# RAG Evaluation & Grounding Report

**Generated on:** 2026-11-13T07:29:45.803Z  
**Configuration:** `topK=3`, `distanceThreshold=1`, `judge=Gemini`

---

## 1. Executive Summary

| Metric | Value | Benchmark Target |
|---|---|---|
| Overall Question Pass Rate | 18/18 (100.0%) | ≥ 85% |
| Retrieval Hit Rate @ 3 | 100.0% | ≥ 90% |
| Mean Recall @ 3 | 100.0% | ≥ 80% |
| Mean Precision @ 3 | 45.2% | Context Dependent |
| Mean Reciprocal Rank (MRR) | 0.821 | ≥ 0.800 |
| Answer Faithfulness / Grounding | 100.0% | ≥ 95% |
| Correct Abstention Rate | 100.0% | 100% |
| Key Facts Coverage | 100.0% | ≥ 85% |

---

## 2. Metric Explanations

- **Recall@K**: Proportion of ground-truth chunks retrieved in top-3. Evaluates whether the retriever found all required pieces of information.
- **Precision@K**: Proportion of retrieved chunks that were relevant. Evaluates noise density in the prompt context.
- **Mean Reciprocal Rank (MRR)**: Average of $1 / \text{rank}$ of the first relevant chunk retrieved. Measures ranking quality (1.0 = first result always relevant).
- **Faithfulness / Grounding**: Verified via LLM-as-a-judge checking that all statements in the answer are directly supported by retrieved chunks, with 0 unsupported claims.
- **Abstention Accuracy**: Correct refusal when questions cannot be answered from the document corpus.

---

## 3. Question-by-Question Diagnostic Matrix

| ID | Category | Answerable | Expected | Retrieved | Recall | RR | Grounding | Abstention | Status |
|---|---|---|---|---|---|---|---|---|---|
| df-1 | direct_factual | Yes | [0] | [0,1,4] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| df-2 | direct_factual | Yes | [0] | [0,1,4] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| df-3 | direct_factual | Yes | [3] | [0,3,5] | 1.00 | 0.50 | grounded | ✅ | ✅ PASS |
| df-4 | direct_factual | Yes | [3] | [0,3,1] | 1.00 | 0.50 | grounded | ✅ | ✅ PASS |
| pr-1 | paraphrased | Yes | [0] | [1,0,5] | 1.00 | 0.50 | grounded | ✅ | ✅ PASS |
| pr-2 | paraphrased | Yes | [2] | [2,0,3] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| pr-3 | paraphrased | Yes | [3] | [3,5,4] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| pr-4 | paraphrased | Yes | [4] | [4,5,3] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| mc-1 | multi_chunk | Yes | [3,4] | [0,3,4] | 1.00 | 0.50 | grounded | ✅ | ✅ PASS |
| mc-2 | multi_chunk | Yes | [2,3] | [0,2,3] | 1.00 | 0.50 | grounded | ✅ | ✅ PASS |
| mc-3 | multi_chunk | Yes | [0,1,5] | [1,0,5] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| un-1 | unanswerable | No | [] | [0,1,5] | N/A | N/A | grounded | ✅ | ✅ PASS |
| un-2 | unanswerable | No | [] | [0,1,4] | N/A | N/A | grounded | ✅ | ✅ PASS |
| un-3 | unanswerable | No | [] | [0,3,4] | N/A | N/A | grounded | ✅ | ✅ PASS |
| un-4 | unanswerable | No | [] | [0,4,1] | N/A | N/A | grounded | ✅ | ✅ PASS |
| am-1 | ambiguous | Yes | [2] | [2,5,3] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| am-2 | ambiguous | Yes | [0,1] | [1,5,0] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |
| am-3 | ambiguous | Yes | [3] | [3,1,2] | 1.00 | 1.00 | grounded | ✅ | ✅ PASS |

---

## 4. Diagnostics of Failed Queries

_All queries passed successfully._
