// src/app.ts
// Express application setup — middleware, routes, error handling.
// Kept separate from server.ts so it's easy to test without starting a real port.

import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { config } from './config';
import assistantRoutes from './routes/assistant.routes';
import ragRoutes from './routes/rag.routes';
import agentRoutes from './agent/agent.routes';
import documentsRoutes from './routes/documents.routes';

const app: Application = express();

// Pretty-print JSON responses with 2-space indentation.
// This makes curl output readable directly in the terminal without piping to jq.
// In production you'd remove this (smaller payload), but for a learning POC it's ideal.
app.set('json spaces', 2);

// ─── Middleware ────────────────────────────────────────────────────────────────

// Parse incoming JSON bodies
app.use(express.json());

// Parse URL-encoded bodies (for form submissions)
app.use(express.urlencoded({ extended: true }));

// Enable CORS for configured frontend origins
app.use(
  cors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  })
);

// ─── Routes ───────────────────────────────────────────────────────────────────

// Health check — useful to verify the server is alive
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Mount assistant routes under /api/assistant
app.use('/api/assistant', assistantRoutes);

// Mount RAG routes under /api/rag
app.use('/api/rag', ragRoutes);

// Mount agent routes under /api/agent
app.use('/api/agent', agentRoutes);

// Mount documents routes under /api/documents
app.use('/api/documents', documentsRoutes);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
// Catches any request that didn't match a route above
app.use((_req: Request, res: Response) => {
  res.status(404).json({ success: false, error: 'Route not found' });
});

// ─── Global Error Handler ──────────────────────────────────────────────────────
// Express catches errors thrown in route handlers and passes them here
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Unhandled Error]', err.message);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

export default app;
