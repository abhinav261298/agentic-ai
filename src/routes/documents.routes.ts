// src/routes/documents.routes.ts
// Route definitions for /api/documents (PDF upload, listing, deletion).

import { NextFunction, Request, Response, Router } from 'express';
import multer, { MulterError } from 'multer';
import * as documentsController from '../controllers/documents.controller';
import { ApiResponse } from '../types';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: documentsController.MAX_PDF_UPLOAD_BYTES,
    files: 1,
  },
});

function handleSinglePdfUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }

    if (err instanceof MulterError) {
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'PDF file exceeds the 10 MB maximum upload size.'
          : err.message;
      res.status(400).json({ success: false, error: message } satisfies ApiResponse);
      return;
    }

    const message = err instanceof Error ? err.message : 'Invalid file upload.';
    res.status(400).json({ success: false, error: message } satisfies ApiResponse);
  });
}

// POST /api/documents/upload — upload a PDF for ingestion
router.post('/upload', handleSinglePdfUpload, documentsController.uploadPdf);

// POST /api/documents/website — ingest a single webpage URL
router.post('/website', documentsController.addWebsite);

// GET /api/documents — list uploaded documents and ingestion status
router.get('/', documentsController.list);

// DELETE /api/documents/:id — delete a document and its chunks/embeddings
router.delete('/:id', documentsController.remove);

export default router;

