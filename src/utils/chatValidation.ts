// src/utils/chatValidation.ts
// Shared validation helper for bounded chat messages and conversation history.

import { ChatHistoryMessage } from '../types';

export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_HISTORY_MESSAGES = 20;

/**
 * Validates optional chat history turns and returns normalized entries or an error string.
 */
export function parseChatHistory(
  rawHistory: unknown
): { history?: ChatHistoryMessage[]; error?: string } {
  if (rawHistory === undefined) {
    return {};
  }
  if (!Array.isArray(rawHistory)) {
    return { error: '`history` must be an array.' };
  }
  if (rawHistory.length > MAX_HISTORY_MESSAGES) {
    return { error: `\`history\` cannot exceed ${MAX_HISTORY_MESSAGES} messages.` };
  }

  const parsed: ChatHistoryMessage[] = [];
  for (let i = 0; i < rawHistory.length; i++) {
    const item = rawHistory[i] as Record<string, unknown> | null;
    if (
      !item ||
      typeof item !== 'object' ||
      (item.role !== 'user' && item.role !== 'assistant') ||
      typeof item.content !== 'string' ||
      item.content.trim() === ''
    ) {
      return {
        error: `\`history[${i}]\` must have role ('user' | 'assistant') and non-empty string content.`,
      };
    }

    const trimmedContent = item.content.trim();
    if (trimmedContent.length > MAX_MESSAGE_LENGTH) {
      return {
        error: `\`history[${i}].content\` must be at most ${MAX_MESSAGE_LENGTH} characters.`,
      };
    }

    parsed.push({ role: item.role, content: trimmedContent });
  }

  return { history: parsed };
}

