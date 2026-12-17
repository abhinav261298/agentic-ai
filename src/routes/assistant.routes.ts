// src/routes/assistant.routes.ts
// Route definitions for the /api/assistant namespace.
// Keeps Express routing separate from controller logic.

import { Router } from 'express';
import * as assistantController from '../controllers/assistant.controller';

const router = Router();

// POST /api/assistant/chat      → free-form conversation with Claude
router.post('/chat', assistantController.chat);

// POST /api/assistant/summarize → summarize a block of text
router.post('/summarize', assistantController.summarize);

// POST /api/assistant/improve   → improve / rewrite text
router.post('/improve', assistantController.improve);

export default router;
