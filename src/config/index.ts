// src/config/index.ts
// Central place for all app configuration — loaded from .env via dotenv

import dotenv from 'dotenv';

// Load .env file into process.env
dotenv.config();

// Helper: throw an error if a required env variable is missing
function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export const config = {
  // Server
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  // Google Gemini — text generation
  gemini: {
    apiKey: requireEnv('GEMINI_API_KEY'),
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    maxTokens: parseInt(process.env.GEMINI_MAX_TOKENS || '1024', 10),
    // Embedding model is separate from the text generation model.
    // gemini-embedding-001 is confirmed to support embedContent on this key.
    embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
  },

  // PostgreSQL database
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    name: requireEnv('DB_NAME'),
    user: requireEnv('DB_USER'),
    password: requireEnv('DB_PASSWORD'),
  },

  // RAG retrieval defaults for uploaded-PDF chat (tunable via .env)
  rag: {
    uploadedDocsDistanceThreshold: (() => {
      const parsed = parseFloat(process.env.RAG_DISTANCE_THRESHOLD || '0.65');
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 2 ? parsed : 0.65;
    })(),
  },
};
