import { Citation } from '../types';
import { ApiResponse, getApiBaseUrl } from './apiConfig';

export interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ChatRequestBody {
  message: string;
  history?: ChatHistoryMessage[];
}

interface RagApiResult {
  answer: string;
  citations?: Citation[];
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export interface ChatReplyResult {
  content: string;
  citations: Citation[];
  inputTokens: number;
  outputTokens: number;
  model: string;
}

/**
 * Send a question and completed conversation history to POST /api/rag/ask
 * scoped to completed uploaded PDF documents.
 */
export async function sendChatMessage(
  payload: ChatRequestBody
): Promise<ChatReplyResult> {
  const apiUrl = `${getApiBaseUrl()}/api/rag/ask`;

  let response: Response;
  try {
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        question: payload.message,
        history: payload.history,
        topK: 5,
        onlyUploadedDocuments: true,
      }),
    });
  } catch {
    throw new Error(
      'Unable to reach the backend server. Ensure the Express API is running.'
    );
  }

  let body: ApiResponse<RagApiResult>;
  try {
    body = (await response.json()) as ApiResponse<RagApiResult>;
  } catch {
    throw new Error(`Unexpected response from server (HTTP ${response.status}).`);
  }

  if (!response.ok || !body.success || !body.data) {
    throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
  }

  return {
    content: body.data.answer,
    citations: body.data.citations ?? [],
    inputTokens: body.data.inputTokens,
    outputTokens: body.data.outputTokens,
    model: body.data.model,
  };
}
