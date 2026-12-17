// src/controllers/rag.controller.ts
// HTTP layer for the RAG endpoint. No business logic here.

import { Request, Response } from 'express';
import { config } from '../config';
import * as ragService from '../services/rag.service';
import { AskRequest, ApiResponse, RagResult } from '../types';
import { MAX_MESSAGE_LENGTH, parseChatHistory } from '../utils/chatValidation';

// ─── Defaults ──────────────────────────────────────────────────────────────────
const DEFAULT_TOP_K = 5;
const DEFAULT_DISTANCE_THRESHOLD = 1.0;
const MAX_TOP_K = 20;

// ─── Helper ────────────────────────────────────────────────────────────────────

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
    console.error('[RAG Controller Error]', message);
    const body: ApiResponse = { success: false, error: message };
    res.status(500).json(body);
  }
}

// ─── POST /api/rag/ask ─────────────────────────────────────────────────────────

/**
 * Ask a question against the ingested document corpus.
 */
export async function ask(req: Request, res: Response): Promise<void> {
  const {
    question,
    topK,
    distanceThreshold,
    history,
    onlyUploadedDocuments,
  } = req.body as AskRequest;

  if (!question || typeof question !== 'string' || question.trim() === '') {
    res.status(400).json({
      success: false,
      error: '`question` is required and must be a non-empty string.',
    });
    return;
  }

  const trimmedQuestion = question.trim();
  if (trimmedQuestion.length > MAX_MESSAGE_LENGTH) {
    res.status(400).json({
      success: false,
      error: `\`question\` must be at most ${MAX_MESSAGE_LENGTH} characters.`,
    });
    return;
  }

  let resolvedTopK = DEFAULT_TOP_K;
  if (topK !== undefined) {
    if (!Number.isInteger(topK) || topK < 1 || topK > MAX_TOP_K) {
      res.status(400).json({
        success: false,
        error: `\`topK\` must be an integer between 1 and ${MAX_TOP_K}.`,
      });
      return;
    }
    resolvedTopK = topK;
  }

  if (
    onlyUploadedDocuments !== undefined &&
    typeof onlyUploadedDocuments !== 'boolean'
  ) {
    res.status(400).json({
      success: false,
      error: '`onlyUploadedDocuments` must be a boolean.',
    });
    return;
  }

  let resolvedThreshold = onlyUploadedDocuments
    ? config.rag.uploadedDocsDistanceThreshold
    : DEFAULT_DISTANCE_THRESHOLD;

  if (distanceThreshold !== undefined) {
    if (
      typeof distanceThreshold !== 'number' ||
      Number.isNaN(distanceThreshold) ||
      distanceThreshold < 0 ||
      distanceThreshold > 2
    ) {
      res.status(400).json({
        success: false,
        error: '`distanceThreshold` must be a number between 0 and 2.',
      });
      return;
    }
    resolvedThreshold = distanceThreshold;
  }

  const { history: validatedHistory, error: historyError } =
    parseChatHistory(history);
  if (historyError) {
    res.status(400).json({ success: false, error: historyError });
    return;
  }

  await handleRequest<RagResult>(res, () =>
    ragService.askWithContext(trimmedQuestion, {
      topK: resolvedTopK,
      distanceThreshold: resolvedThreshold,
      history: validatedHistory,
      onlyUploadedDocuments,
    })
  );
}
