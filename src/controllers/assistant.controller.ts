// src/controllers/assistant.controller.ts
// Controllers handle HTTP — parse the request, call the service, send the response.
// They contain NO business logic, only HTTP-layer concerns.

import { Request, Response } from 'express';
import * as geminiService from '../services/gemini.service';
import {
  ChatRequest,
  SummarizeRequest,
  ImproveTextRequest,
  ApiResponse,
  LLMResult,
} from '../types';
import {
  MAX_MESSAGE_LENGTH,
  parseChatHistory,
} from '../utils/chatValidation';

// ─── Helper ────────────────────────────────────────────────────────────────────

/**
 * Wraps a service call with try/catch so every controller stays clean.
 * On success → 200 with { success: true, data }
 * On error   → 500 with { success: false, error }
 */
async function handleRequest<T>(
  res: Response,
  fn: () => Promise<T>
): Promise<void> {
  try {
    const data = await fn();
    const body: ApiResponse<T> = { success: true, data };
    res.status(200).json(body);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'An unexpected error occurred';
    console.error('[Controller Error]', message);
    const body: ApiResponse = { success: false, error: message };
    res.status(500).json(body);
  }
}

// ─── Controllers ──────────────────────────────────────────────────────────────

/**
 * POST /api/assistant/chat
 * Free-form chat with Gemini.
 */
export async function chat(req: Request, res: Response): Promise<void> {
  const { message, systemPrompt, history } = req.body as ChatRequest;

  if (!message || typeof message !== 'string' || message.trim() === '') {
    res.status(400).json({ success: false, error: '`message` is required and must be a non-empty string.' });
    return;
  }

  const trimmedMessage = message.trim();
  if (trimmedMessage.length > MAX_MESSAGE_LENGTH) {
    res.status(400).json({
      success: false,
      error: `\`message\` must be at most ${MAX_MESSAGE_LENGTH} characters.`,
    });
    return;
  }

  const { history: validatedHistory, error: historyError } = parseChatHistory(history);
  if (historyError) {
    res.status(400).json({ success: false, error: historyError });
    return;
  }

  await handleRequest<LLMResult>(res, () =>
    geminiService.askGemini(trimmedMessage, systemPrompt, validatedHistory)
  );
}

/**
 * POST /api/assistant/summarize
 * Summarize a block of text.
 */
export async function summarize(req: Request, res: Response): Promise<void> {
  const { text, style } = req.body as SummarizeRequest;

  if (!text || typeof text !== 'string' || text.trim() === '') {
    res.status(400).json({ success: false, error: '`text` is required and must be a non-empty string.' });
    return;
  }

  await handleRequest<LLMResult>(res, () =>
    geminiService.summarizeText(text.trim(), style)
  );
}

/**
 * POST /api/assistant/improve
 * Improve / rewrite a piece of text.
 */
export async function improve(req: Request, res: Response): Promise<void> {
  const { text, goal } = req.body as ImproveTextRequest;

  if (!text || typeof text !== 'string' || text.trim() === '') {
    res.status(400).json({ success: false, error: '`text` is required and must be a non-empty string.' });
    return;
  }

  await handleRequest<LLMResult>(res, () =>
    geminiService.improveText(text.trim(), goal)
  );
}
