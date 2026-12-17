// src/types/index.ts
// Shared TypeScript types & interfaces used across the project

// ─── Request / Response shapes ────────────────────────────────────────────────

/**
 * Single historical turn passed in POST /api/assistant/chat
 */
export interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Body expected by POST /api/assistant/chat
 */
export interface ChatRequest {
  message: string;                // The user's message
  systemPrompt?: string;          // Optional custom system prompt
  history?: ChatHistoryMessage[]; // Optional completed prior turns for multi-turn context
}

/**
 * Body expected by POST /api/assistant/summarize
 */
export interface SummarizeRequest {
  text: string;          // The long text to summarize
  style?: 'brief' | 'detailed' | 'bullet-points'; // Summary style
}

/**
 * Body expected by POST /api/assistant/improve
 */
export interface ImproveTextRequest {
  text: string;                                        // Text to improve
  goal?: 'grammar' | 'clarity' | 'professional' | 'creative'; // Improvement goal
}

// ─── Standard API response wrapper ────────────────────────────────────────────

/**
 * Every API endpoint returns this shape.
 * On success: { success: true, data: T }
 * On error  : { success: false, error: string }
 */
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

// ─── LLM service output ───────────────────────────────────────────────────────

export interface LLMResult {
  content: string;      // The text returned by the model
  inputTokens: number;  // Tokens used in the prompt
  outputTokens: number; // Tokens used in the response
  model: string;        // Which model was used
}

// ─── RAG types ────────────────────────────────────────────────────────────────

/**
 * Body expected by POST /api/rag/ask
 */
export interface AskRequest {
  question: string;                    // The user's natural-language question
  topK?: number;                       // Max chunks to retrieve (default: 5, max: 20)
  distanceThreshold?: number;          // Max cosine distance to include
  history?: ChatHistoryMessage[];      // Completed prior turns for follow-up context
  onlyUploadedDocuments?: boolean;     // Restrict retrieval to completed uploaded PDFs
}

/**
 * A single document chunk returned by the retrieval step.
 * Cosine distance is in [0, 2]: 0 = identical, 2 = opposite.
 */
export interface RetrievedChunk {
  id: number;
  documentId?: number | null;
  filename?: string;
  sourceType?: string;
  sourceUrl?: string | null;
  source: string;       // e.g. "makerverse.txt" or "doc-10:resume.pdf"
  chunkIndex: number;   // Zero-based position within the source document
  pageNumber?: number | null;
  chunkText: string;    // The raw text passage sent to the LLM
  createdAt: Date;
  distance: number;     // Cosine distance from the query embedding
}

/**
 * Citation reference extracted from the generated answer.
 */
export interface Citation {
  source: string;       // e.g. "makerverse.txt" or "doc-10:resume.pdf"
  chunkIndex: number;   // Zero-based chunk position
  documentId?: number | null;
  filename?: string;
  sourceType?: string;
  sourceUrl?: string | null;
  pageNumber?: number | null;
}

/**
 * Full result returned by POST /api/rag/ask
 */
export interface RagResult {
  answer: string;              // Gemini's grounded answer
  sources: RetrievedChunk[];   // Chunks used as context
  citations?: Citation[];      // Specific chunks cited in the answer
  inputTokens: number;
  outputTokens: number;
  model: string;
}

// ─── Document ingestion types ─────────────────────────────────────────────────

export type DocumentStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface DocumentRecord {
  id: number;
  filename: string;
  sourceType: string;
  sourceUrl: string | null;
  fileSize: number;
  pageCount: number | null;
  chunkCount: number;
  status: DocumentStatus;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface TextChunk {
  chunkIndex: number;
  pageNumber: number | null;
  text: string;
}
