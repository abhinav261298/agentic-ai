// src/agent/agent.routes.ts
// Route definitions for the /api/agent namespace.

import { Router } from 'express';
import { chat } from './agent.controller';

const router = Router();

// POST /api/agent/chat — send a message to the MakerVerse AI agent
router.post('/chat', chat);

export default router;

