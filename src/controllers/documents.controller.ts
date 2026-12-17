// src/controllers/documents.controller.ts
// HTTP handlers for PDF upload, listing, and deletion.

import crypto from 'crypto';
import path from 'path';
import { Request, Response } from 'express';
import * as documentService from '../services/document.service';
import { hasPdfMagicHeader } from '../services/pdf.service';
import {
  resolveAndPinHost,
  UnsafeUrlError,
  validateAndNormalizeUrl,
} from '../services/website.service';
import { ApiResponse, DocumentRecord } from '../types';

export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_PDF_MIME_TYPES = new Set(['application/pdf', 'application/x-pdf']);

/**
 * POST /api/documents/upload
 * Validates uploaded PDF file, creates a pending record, and runs ingestion asynchronously.
 */
export async function uploadPdf(req: Request, res: Response): Promise<void> {
  const file = req.file;
  if (!file) {
    res.status(400).json({
      success: false,
      error: 'A PDF file is required in the `file` field.',
    } satisfies ApiResponse);
    return;
  }

  const safeFilename = path.basename(file.originalname).trim() || 'document.pdf';
  const ext = path.extname(safeFilename).toLowerCase();

  if (ext !== '.pdf' || !ALLOWED_PDF_MIME_TYPES.has(file.mimetype.toLowerCase())) {
    res.status(400).json({
      success: false,
      error: 'Only PDF files (.pdf) are supported.',
    } satisfies ApiResponse);
    return;
  }

  if (file.size === 0 || file.buffer.length === 0) {
    res.status(400).json({
      success: false,
      error: 'Uploaded PDF file is empty.',
    } satisfies ApiResponse);
    return;
  }

  if (file.size > MAX_PDF_UPLOAD_BYTES) {
    res.status(400).json({
      success: false,
      error: 'PDF file exceeds the 10 MB maximum upload size.',
    } satisfies ApiResponse);
    return;
  }

  if (!hasPdfMagicHeader(file.buffer)) {
    res.status(400).json({
      success: false,
      error: 'Invalid PDF file: file contents do not match PDF format.',
    } satisfies ApiResponse);
    return;
  }

  try {
    const contentHash = crypto
      .createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    const result = await documentService.preparePdfUpload(
      safeFilename,
      file.size,
      contentHash
    );

    if (result.action === 'duplicate') {
      const duplicateMessage =
        result.reason === 'completed'
          ? `This PDF has already been uploaded and indexed as "${result.document.filename}".`
          : `This PDF is already queued or being processed as "${result.document.filename}".`;

      res.status(409).json({
        success: false,
        error: duplicateMessage,
        data: result.document,
      } satisfies ApiResponse<DocumentRecord>);
      return;
    }

    // Process asynchronously so large PDFs do not block the upload response.
    setImmediate(() => {
      void documentService.processPdfDocument(
        result.document.id,
        safeFilename,
        file.buffer
      );
    });

    res.status(202).json({
      success: true,
      data: result.document,
    } satisfies ApiResponse<DocumentRecord>);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to queue PDF upload.';
    console.error('[Documents Controller Error]', message);
    res.status(500).json({ success: false, error: message } satisfies ApiResponse);
  }
}

/**
 * GET /api/documents
 * Lists uploaded documents and their current ingestion status.
 */
export async function list(_req: Request, res: Response): Promise<void> {
  try {
    const documents = await documentService.listDocuments();
    res.status(200).json({
      success: true,
      data: documents,
    } satisfies ApiResponse<DocumentRecord[]>);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to list documents.';
    console.error('[Documents Controller Error]', message);
    res.status(500).json({ success: false, error: message } satisfies ApiResponse);
  }
}

/**
 * DELETE /api/documents/:id
 * Deletes an uploaded document and cascades to its document_chunks rows.
 */
export async function remove(req: Request, res: Response): Promise<void> {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({
      success: false,
      error: 'Invalid document ID.',
    } satisfies ApiResponse);
    return;
  }

  try {
    const deleted = await documentService.deleteDocument(id);
    if (!deleted) {
      res.status(404).json({
        success: false,
        error: 'Document not found.',
      } satisfies ApiResponse);
      return;
    }

    res.status(200).json({
      success: true,
      data: { id },
    } satisfies ApiResponse<{ id: number }>);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete document.';
    console.error('[Documents Controller Error]', message);
    res.status(500).json({ success: false, error: message } satisfies ApiResponse);
  }
}

/**
 * POST /api/documents/website
 * Validates URL and SSRF safety, handles duplicate/failed-retry URLs, and ingests webpage asynchronously.
 */
export async function addWebsite(req: Request, res: Response): Promise<void> {
  const { url } = req.body as { url?: unknown };

  if (!url || typeof url !== 'string' || url.trim() === '') {
    res.status(400).json({
      success: false,
      error: '`url` is required and must be a non-empty string.',
    } satisfies ApiResponse);
    return;
  }

  let normalizedUrl: string;
  try {
    normalizedUrl = validateAndNormalizeUrl(url);
    await resolveAndPinHost(new URL(normalizedUrl).hostname);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid or unsafe URL.';
    const statusCode = err instanceof UnsafeUrlError ? 400 : 400;
    res.status(statusCode).json({
      success: false,
      error: message,
    } satisfies ApiResponse);
    return;
  }

  try {
    const result = await documentService.prepareWebsiteUpload(normalizedUrl);

    if (result.action === 'duplicate') {
      const duplicateMessage =
        result.reason === 'completed'
          ? `This webpage has already been indexed as "${result.document.filename}".`
          : `This webpage is already queued or being processed as "${result.document.filename}".`;

      res.status(409).json({
        success: false,
        error: duplicateMessage,
        data: result.document,
      } satisfies ApiResponse<DocumentRecord>);
      return;
    }

    setImmediate(() => {
      void documentService.processWebsiteDocument(
        result.document.id,
        normalizedUrl
      );
    });

    res.status(202).json({
      success: true,
      data: result.document,
    } satisfies ApiResponse<DocumentRecord>);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Failed to queue website ingestion.';
    console.error('[Documents Controller Error]', message);
    res.status(500).json({ success: false, error: message } satisfies ApiResponse);
  }
}

