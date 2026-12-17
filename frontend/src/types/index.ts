export type SourceStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface KnowledgeSource {
  id: number;
  filename: string;
  sourceType: string;
  sourceUrl: string | null;
  fileSize: number;
  pageCount: number | null;
  chunkCount: number;
  status: SourceStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Citation {
  source: string;
  chunkIndex: number;
  documentId?: number | null;
  filename?: string;
  sourceType?: string;
  sourceUrl?: string | null;
  pageNumber?: number | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  citations?: Citation[];
}

export interface StarterPrompt {
  title: string;
  description: string;
  prompt: string;
}
