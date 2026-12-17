// src/agent/agent.controller.ts
//
// HTTP layer for the agent endpoint.
// Validates the request and delegates all business logic to agent.service.ts.

import { Request, Response } from 'express';
import { runAgent, AgentResult, MAX_ITERATIONS } from './agent.service';
import { ApiResponse } from '../types';

// ─── Request type ──────────────────────────────────────────────────────────────

interface AgentChatRequest {
  message: string;
}

// ─── Response type ─────────────────────────────────────────────────────────────

interface AgentChatData {
  answer: string;
  toolCallsMade: Array<{
    toolName: string;
    arguments: Record<string, unknown>;
    result: unknown;
    error?: string;
  }>;
  meta: {
    iterationsUsed: number;
    maxIterations: number;
    stoppedDueToIterationLimit: boolean;
    inputTokens: number;
    outputTokens: number;
    model: string;
  };
}

// ─── POST /api/agent/chat ──────────────────────────────────────────────────────

/**
 * Handle a user message and return the agent's final answer plus execution metadata.
 *
 * Request body:
 *   { "message": "What manufacturing technologies does MakerVerse support?" }
 *
 * Response:
 *   {
 *     "success": true,
 *     "data": {
 *       "answer": "...",
 *       "toolCallsMade": [...],
 *       "meta": { ... }
 *     }
 *   }
 */
export async function chat(req: Request, res: Response): Promise<void> {
  const { message } = req.body as AgentChatRequest;

  // ── Validate input ─────────────────────────────────────────────────────────
  if (!message || typeof message !== 'string' || message.trim() === '') {
    res.status(400).json({
      success: false,
      error: '`message` is required and must be a non-empty string.',
    } satisfies ApiResponse);
    return;
  }

  // ── Delegate to agent service ──────────────────────────────────────────────
  try {
    const agentResult: AgentResult = await runAgent(message.trim());

    const responseData: AgentChatData = {
      answer: agentResult.answer,
      toolCallsMade: agentResult.toolCallsMade,
      meta: {
        iterationsUsed: agentResult.iterationsUsed,
        maxIterations: MAX_ITERATIONS,
        stoppedDueToIterationLimit: agentResult.stoppedDueToIterationLimit,
        inputTokens: agentResult.inputTokens,
        outputTokens: agentResult.outputTokens,
        model: agentResult.model,
      },
    };

    res.status(200).json({ success: true, data: responseData } satisfies ApiResponse<AgentChatData>);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'An unexpected error occurred';
    console.error('[Agent Controller Error]', message);
    res.status(500).json({ success: false, error: 'Internal server error' } satisfies ApiResponse);
  }
}

