// src/services/gemini.service.ts
// All direct communication with Google's Gemini SDK happens here.
// Uses the newer @google/genai SDK (v1 API — stable, not v1beta).

import { Content, GoogleGenAI } from '@google/genai';
import { config } from '../config';
import { ChatHistoryMessage, LLMResult } from '../types';

// ─── Initialise the Gemini client once (singleton) ─────────────────────────────
// Force apiVersion: 'v1' — the SDK defaults to v1beta which doesn't
// serve newer models. The stable v1 endpoint has full model support.
const ai = new GoogleGenAI({
  apiKey: config.gemini.apiKey,
  httpOptions: { apiVersion: 'v1' },
});

// ─── Core helper ───────────────────────────────────────────────────────────────

/**
 * Sends a user message (with optional prior conversation history) to Gemini and returns the response.
 *
 * @param userMessage  - The text the user wants to send
 * @param systemPrompt - Optional system instructions for Gemini's behavior
 * @param history      - Optional prior turns for multi-turn conversation context
 */
export async function askGemini(
  userMessage: string,
  systemPrompt?: string,
  history?: ChatHistoryMessage[]
): Promise<LLMResult> {
  const contents: string | Content[] =
    history && history.length > 0
      ? [
          ...history.map((turn): Content => ({
            role: turn.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: turn.content }],
          })),
          { role: 'user', parts: [{ text: userMessage }] },
        ]
      : userMessage;

  const response = await ai.models.generateContent({
    model: config.gemini.model,
    contents,

    // Config block: system instruction + token limit
    config: {
      ...(systemPrompt && { systemInstruction: systemPrompt }),
      maxOutputTokens: config.gemini.maxTokens,
    },
  });

  const content = response.text ?? '';

  // Token usage from metadata
  const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens = response.usageMetadata?.candidatesTokenCount ?? 0;

  return {
    content,
    inputTokens,
    outputTokens,
    model: config.gemini.model,
  };
}

// ─── Feature-specific wrappers ─────────────────────────────────────────────────
// Thin wrappers around askGemini that inject the right system prompt per feature.

/**
 * Summarize a block of text.
 */
export async function summarizeText(
  text: string,
  style: 'brief' | 'detailed' | 'bullet-points' = 'brief'
): Promise<LLMResult> {
  const styleInstructions: Record<string, string> = {
    brief: 'Summarize the following text in 2-3 concise sentences.',
    detailed: 'Provide a detailed summary covering all key points.',
    'bullet-points': 'Summarize the following text as a list of clear bullet points.',
  };

  const systemPrompt = `You are an expert summarizer. ${styleInstructions[style]} Be clear and accurate.`;
  return askGemini(text, systemPrompt);
}

/**
 * Improve the quality of a piece of text.
 */
export async function improveText(
  text: string,
  goal: 'grammar' | 'clarity' | 'professional' | 'creative' = 'clarity'
): Promise<LLMResult> {
  const goalInstructions: Record<string, string> = {
    grammar: 'Fix all grammar, spelling, and punctuation errors.',
    clarity: 'Rewrite the text to be clearer and easier to understand.',
    professional: 'Rewrite the text to sound professional and polished.',
    creative: 'Rewrite the text to be more engaging, vivid, and creative.',
  };

  const systemPrompt = `You are an expert writing assistant. ${goalInstructions[goal]} Return ONLY the improved text, without explanation.`;
  return askGemini(text, systemPrompt);
}
