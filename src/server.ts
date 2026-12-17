// src/server.ts
// Entry point — starts the HTTP server.
// We import `app` from app.ts to keep concerns separate.

import app from './app';
import { config } from './config';
import { recoverInterruptedDocuments } from './services/document.service';

const PORT = config.port;

async function startServer(): Promise<void> {
  try {
    const recovered = await recoverInterruptedDocuments();
    if (recovered > 0) {
      console.log(`⚠️  Marked ${recovered} interrupted document(s) as failed after restart.`);
    }
  } catch (err: unknown) {
    console.error(
      '[Startup Recovery Warning]',
      err instanceof Error ? err.message : err
    );
  }

  app.listen(PORT, () => {
    console.log('─────────────────────────────────────────');
    console.log(`🚀  AI Text Assistant API is running`);
    console.log(`📡  http://localhost:${PORT}`);
    console.log(`🌱  Environment : ${config.nodeEnv}`);
    console.log(`🤖  Gemini model: ${config.gemini.model}`);
    console.log('─────────────────────────────────────────');
    console.log('Endpoints:');
    console.log(`  GET    /health`);
    console.log(`  POST   /api/assistant/chat`);
    console.log(`  POST   /api/assistant/summarize`);
    console.log(`  POST   /api/assistant/improve`);
    console.log(`  POST   /api/rag/ask`);
    console.log(`  GET    /api/documents`);
    console.log(`  POST   /api/documents/upload`);
    console.log(`  POST   /api/documents/website`);
    console.log(`  DELETE /api/documents/:id`);
    console.log('─────────────────────────────────────────');
  });
}

void startServer();
