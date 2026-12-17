// src/routes/rag.routes.ts
// Route definitions for the /api/rag namespace.

import { Router } from 'express';
import * as ragController from '../controllers/rag.controller';

const router = Router();

// POST /api/rag/ask — answer a question using retrieved document context
router.post('/ask', ragController.ask);

export default router;

