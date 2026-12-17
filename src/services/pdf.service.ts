// src/services/pdf.service.ts
// Validates PDF buffers and extracts text page-by-page using pdf-parse v2.

import { InvalidPDFException, PasswordException, PDFParse } from 'pdf-parse';
import { ExtractedPage } from '../types';

export interface PdfExtractionResult {
  pages: ExtractedPage[];
  fullText: string;
  pageCount: number;
}

/**
 * Checks whether a buffer starts with the standard "%PDF-" magic header.
 */
export function hasPdfMagicHeader(buffer: Buffer): boolean {
  if (buffer.length < 5) return false;
  return buffer.subarray(0, 16).toString('latin1').trimStart().startsWith('%PDF-');
}

/**
 * Extracts text per page from a PDF buffer while preserving 1-based page numbers.
 * Throws descriptive errors for invalid, encrypted, empty, or scanned PDFs.
 */
export async function extractTextFromPdf(buffer: Buffer): Promise<PdfExtractionResult> {
  if (!hasPdfMagicHeader(buffer)) {
    throw new Error('Invalid PDF file: missing PDF header signature.');
  }

  const parser = new PDFParse({ data: new Uint8Array(buffer) });

  try {
    const result = await parser.getText();
    const pages: ExtractedPage[] = (result.pages ?? []).map((page) => ({
      pageNumber: page.num,
      text: page.text.trim(),
    }));

    const nonEmptyPages = pages.filter((page) => page.text.length > 0);
    if (result.total === 0 || nonEmptyPages.length === 0) {
      throw new Error(
        'No extractable text found in this PDF. Empty or scanned image-only PDFs are not supported without OCR.'
      );
    }

    const fullText = nonEmptyPages.map((page) => page.text).join('\n\n');

    return {
      pages,
      fullText,
      pageCount: result.total,
    };
  } catch (err: unknown) {
    if (err instanceof PasswordException) {
      throw new Error('Password-protected PDFs are not supported.');
    }
    if (err instanceof InvalidPDFException) {
      throw new Error('Invalid or corrupted PDF file.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Failed to extract text from PDF.');
  } finally {
    await parser.destroy();
  }
}

