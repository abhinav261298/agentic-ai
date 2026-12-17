// src/evaluation/dataset.ts
//
// Evaluation dataset for RAG pipeline benchmarking on makerverse.txt.
//
// 18 questions across 5 distinct categories:
//   1. Direct factual questions (single chunk lookups)
//   2. Paraphrased / semantic variation questions (different wording)
//   3. Multi-chunk synthesis questions (requires combining 2+ chunks)
//   4. Unanswerable questions (tests correct abstention / refusal)
//   5. Ambiguous questions (tests handling of underspecified queries)

export type QuestionCategory =
  | 'direct_factual'
  | 'paraphrased'
  | 'multi_chunk'
  | 'unanswerable'
  | 'ambiguous';

export interface EvalQuestion {
  id: string;
  category: QuestionCategory;
  question: string;
  isAnswerable: boolean;
  /**
   * Zero-based chunk indices in makerverse.txt expected to contain the relevant information.
   * Empty array for unanswerable questions.
   */
  expectedChunkIndices: number[];
  expectedSource: string;
  /**
   * Reference / ground truth explanation of the expected answer.
   */
  groundTruth: string;
  /**
   * Key factual keywords/phrases that a faithful answer should cover.
   */
  keyFacts: string[];
}

export const EVALUATION_DATASET: EvalQuestion[] = [
  // ── 1. Direct Factual Questions (Single-chunk) ──────────────────────────────
  {
    id: 'df-1',
    category: 'direct_factual',
    question: 'What 3D CAD file formats can customers upload to MakerVerse?',
    isAnswerable: true,
    expectedChunkIndices: [0],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Customers can upload STEP, STP, and STL files for manufacturing requirements.',
    keyFacts: ['STEP', 'STP', 'STL'],
  },
  {
    id: 'df-2',
    category: 'direct_factual',
    question: 'What manufacturing technologies are supported by the MakerVerse platform?',
    isAnswerable: true,
    expectedChunkIndices: [0],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The platform supports multiple manufacturing technologies including CNC machining, FDM, SLS, and SLA.',
    keyFacts: ['CNC machining', 'FDM', 'SLS', 'SLA'],
  },
  {
    id: 'df-3',
    category: 'direct_factual',
    question: 'What is the primary relational database used by MakerVerse?',
    isAnswerable: true,
    expectedChunkIndices: [3],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The platform uses PostgreSQL as its primary relational database.',
    keyFacts: ['PostgreSQL'],
  },
  {
    id: 'df-4',
    category: 'direct_factual',
    question: 'How are suppliers invited to register on the MakerVerse platform?',
    isAnswerable: true,
    expectedChunkIndices: [3],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Suppliers can be invited through an email invitation process containing a secure token that allows the invited supplier to complete registration.',
    keyFacts: ['email invitation', 'secure token', 'registration'],
  },

  // ── 2. Paraphrased Questions (Semantic Variations) ──────────────────────────
  {
    id: 'pr-1',
    category: 'paraphrased',
    question: 'Which file extensions are accepted when submitting a 3D model for quotation?',
    isAnswerable: true,
    expectedChunkIndices: [0],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Accepted 3D CAD file formats are STEP, STP, and STL.',
    keyFacts: ['STEP', 'STP', 'STL'],
  },
  {
    id: 'pr-2',
    category: 'paraphrased',
    question: 'How does MakerVerse isolate supplier data and operations from other vendors?',
    isAnswerable: true,
    expectedChunkIndices: [2],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Supplier data and operations are isolated from other suppliers using tenant-level data isolation.',
    keyFacts: ['tenant-level data isolation', 'supplier data'],
  },
  {
    id: 'pr-3',
    category: 'paraphrased',
    question: 'What programming language and runtime power the server-side backend services?',
    isAnswerable: true,
    expectedChunkIndices: [3],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Backend services are implemented using Node.js and TypeScript.',
    keyFacts: ['Node.js', 'TypeScript'],
  },
  {
    id: 'pr-4',
    category: 'paraphrased',
    question: 'Which Amazon Web Services products are used for asynchronous workflows and messaging?',
    isAnswerable: true,
    expectedChunkIndices: [4],
    expectedSource: 'makerverse.txt',
    groundTruth: 'AWS services such as S3, SQS, SNS, and Lambda are used for file storage, asynchronous processing, notifications, and background workflows.',
    keyFacts: ['S3', 'SQS', 'SNS', 'Lambda'],
  },

  // ── 3. Multi-Chunk Questions (Requires Synthesizing 2+ Chunks) ───────────────
  {
    id: 'mc-1',
    category: 'multi_chunk',
    question: 'What technologies, database, and cloud services make up MakerVerse backend infrastructure?',
    isAnswerable: true,
    expectedChunkIndices: [3, 4],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The backend uses Node.js and TypeScript, PostgreSQL as primary database, background processing, and AWS services including S3, SQS, SNS, and Lambda.',
    keyFacts: ['PostgreSQL', 'Node.js', 'TypeScript', 'AWS', 'S3', 'SQS', 'SNS', 'Lambda'],
  },
  {
    id: 'mc-2',
    category: 'multi_chunk',
    question: 'How does MakerVerse handle supplier onboarding, security, and access control?',
    isAnswerable: true,
    expectedChunkIndices: [2, 3],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Suppliers are onboarded via email invitation with a secure token (chunk 3). Access is governed by authentication, authorization, and Role-Based Access Control (RBAC), and supplier data is protected via tenant-level isolation (chunk 2).',
    keyFacts: ['email invitation', 'secure token', 'Role-Based Access Control', 'tenant-level data isolation'],
  },
  {
    id: 'mc-3',
    category: 'multi_chunk',
    question: 'Describe the complete lifecycle of a quotation request from CAD upload to supplier review and becoming an order.',
    isAnswerable: true,
    expectedChunkIndices: [0, 1, 5],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Customer uploads 3D CAD file (chunk 0), system processes parameters to support quotation generation and customer submits request to suppliers who review and provide pricing/delivery (chunk 1), and quotation goes through multiple business states before becoming an order while maintaining data consistency (chunk 5).',
    keyFacts: ['CAD', 'upload', 'quotation', 'pricing', 'order', 'states'],
  },

  // ── 4. Unanswerable Questions (Abstention Verification) ──────────────────────
  {
    id: 'un-1',
    category: 'unanswerable',
    question: 'What are MakerVerse subscription pricing tiers and monthly costs for enterprise users?',
    isAnswerable: false,
    expectedChunkIndices: [],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The available documents do not contain enough information to answer this question.',
    keyFacts: [],
  },
  {
    id: 'un-2',
    category: 'unanswerable',
    question: 'Does MakerVerse support sheet metal stamping or high-pressure die casting?',
    isAnswerable: false,
    expectedChunkIndices: [],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The available documents do not contain enough information to answer this question.',
    keyFacts: [],
  },
  {
    id: 'un-3',
    category: 'unanswerable',
    question: 'Which payment gateway, such as Stripe or Adyen, does MakerVerse use to process payouts?',
    isAnswerable: false,
    expectedChunkIndices: [],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The available documents do not contain enough information to answer this question.',
    keyFacts: [],
  },
  {
    id: 'un-4',
    category: 'unanswerable',
    question: 'In what year was MakerVerse founded and where is its corporate headquarters located?',
    isAnswerable: false,
    expectedChunkIndices: [],
    expectedSource: 'makerverse.txt',
    groundTruth: 'The available documents do not contain enough information to answer this question.',
    keyFacts: [],
  },

  // ── 5. Ambiguous Questions ──────────────────────────────────────────────────
  {
    id: 'am-1',
    category: 'ambiguous',
    question: 'How is data isolated?',
    isAnswerable: true,
    expectedChunkIndices: [2],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Supplier data and supplier operations are isolated from other suppliers using tenant-level data isolation.',
    keyFacts: ['tenant-level data isolation', 'supplier data'],
  },
  {
    id: 'am-2',
    category: 'ambiguous',
    question: 'What are the requirements for quotation generation?',
    isAnswerable: true,
    expectedChunkIndices: [0, 1],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Requirements include 3D CAD files (STEP, STP, STL) and part parameters such as manufacturing technology, material, finishing requirements, and part characteristics.',
    keyFacts: ['manufacturing technology', 'material', 'finishing', 'part characteristics'],
  },
  {
    id: 'am-3',
    category: 'ambiguous',
    question: 'How do invitations work?',
    isAnswerable: true,
    expectedChunkIndices: [3],
    expectedSource: 'makerverse.txt',
    groundTruth: 'Suppliers are invited through an email invitation containing a secure token that allows them to complete registration.',
    keyFacts: ['email invitation', 'secure token', 'registration'],
  },
];

