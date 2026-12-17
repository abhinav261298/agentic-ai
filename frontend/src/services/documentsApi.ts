import { KnowledgeSource } from '../types';
import { ApiResponse, getApiBaseUrl } from './apiConfig';

export type SourceSubmitResult =
  | { status: 'accepted'; document: KnowledgeSource }
  | { status: 'duplicate'; message: string; document?: KnowledgeSource };

async function parseJsonBody<T>(response: Response): Promise<ApiResponse<T>> {
  try {
    return (await response.json()) as ApiResponse<T>;
  } catch {
    throw new Error(`Unexpected response from server (HTTP ${response.status}).`);
  }
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const body = await parseJsonBody<T>(response);

  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
  }

  return body.data;
}

async function handleSubmitResponse(
  response: Response,
  duplicateFallback: string
): Promise<SourceSubmitResult> {
  const body = await parseJsonBody<KnowledgeSource>(response);

  if (response.status === 409) {
    return {
      status: 'duplicate',
      message: body.error || duplicateFallback,
      document: body.data,
    };
  }

  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(body.error || `Request failed (HTTP ${response.status}).`);
  }

  return {
    status: 'accepted',
    document: body.data,
  };
}

export async function listDocuments(): Promise<KnowledgeSource[]> {
  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/api/documents`);
  } catch {
    throw new Error('Unable to reach backend to load knowledge sources.');
  }
  return parseJsonResponse<KnowledgeSource[]>(response);
}

export async function uploadPdfDocument(file: File): Promise<SourceSubmitResult> {
  const formData = new FormData();
  formData.append('file', file);

  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/api/documents/upload`, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error('Unable to reach backend to upload PDF.');
  }

  return handleSubmitResponse(response, 'This PDF has already been uploaded.');
}

export async function addWebsiteSource(url: string): Promise<SourceSubmitResult> {
  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/api/documents/website`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new Error('Unable to reach backend to ingest website.');
  }

  return handleSubmitResponse(response, 'This webpage has already been added.');
}

export async function deleteDocument(id: number): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${getApiBaseUrl()}/api/documents/${id}`, {
      method: 'DELETE',
    });
  } catch {
    throw new Error('Unable to reach backend to delete document.');
  }

  await parseJsonResponse<{ id: number }>(response);
}
