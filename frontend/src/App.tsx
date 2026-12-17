import { useCallback, useEffect, useRef, useState } from 'react';
import { Menu, MessageSquarePlus, Sparkles } from 'lucide-react';
import { ChatInput } from './components/ChatInput';
import { EmptyState } from './components/EmptyState';
import { MessageList } from './components/MessageList';
import { Sidebar } from './components/Sidebar';
import { STARTER_PROMPTS } from './data/mockData';
import { ChatHistoryMessage, sendChatMessage } from './services/chatApi';
import {
  addWebsiteSource,
  deleteDocument,
  listDocuments,
  uploadPdfDocument,
} from './services/documentsApi';
import { ChatMessage, KnowledgeSource } from './types';

const CHAT_STORAGE_KEY = 'rag_assistant_chat_history';
const MAX_HISTORY_MESSAGES = 20;
const POLL_INTERVAL_MS = 2000;

function formatTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function loadStoredMessages(): ChatMessage[] {
  try {
    const raw = window.sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChatMessage =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        typeof item.timestamp === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Extract only completed (user + assistant) pairs from prior messages,
 * excluding any unanswered/failed user turn and capping length for the API.
 */
function buildCompletedHistory(
  priorMessages: ChatMessage[]
): ChatHistoryMessage[] {
  const completed: ChatHistoryMessage[] = [];
  let pendingUser: ChatMessage | null = null;

  for (const msg of priorMessages) {
    if (msg.role === 'user') {
      pendingUser = msg;
    } else if (msg.role === 'assistant' && pendingUser) {
      completed.push(
        { role: 'user', content: pendingUser.content },
        { role: 'assistant', content: msg.content }
      );
      pendingUser = null;
    }
  }

  return completed.slice(-MAX_HISTORY_MESSAGES);
}

export function App() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Knowledge sources (real PostgreSQL-backed PDF documents)
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [isLoadingSources, setIsLoadingSources] = useState(true);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [isAddingWebsite, setIsAddingWebsite] = useState(false);
  const [websiteError, setWebsiteError] = useState<string | null>(null);
  const [websiteDuplicateNotice, setWebsiteDuplicateNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Chat state (sessionStorage-backed)
  const [messages, setMessages] = useState<ChatMessage[]>(loadStoredMessages);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const stored = loadStoredMessages();
    return stored[stored.length - 1]?.role === 'user'
      ? 'Previous response did not complete. Retry or send a new message.'
      : null;
  });

  const isSubmittingRef = useRef(false);
  const requestIdRef = useRef(0);

  const fetchSources = useCallback(async (showSpinner = false) => {
    if (showSpinner) {
      setIsLoadingSources(true);
    }
    try {
      const docs = await listDocuments();
      setSources(docs);
      setSourcesError(null);
    } catch (err: unknown) {
      setSourcesError(
        err instanceof Error ? err.message : 'Failed to load knowledge sources.'
      );
    } finally {
      setIsLoadingSources(false);
    }
  }, []);

  useEffect(() => {
    void fetchSources(true);
  }, [fetchSources]);

  const hasInProgressSources = sources.some(
    (source) => source.status === 'pending' || source.status === 'processing'
  );

  useEffect(() => {
    if (!hasInProgressSources) return;

    const timer = window.setInterval(() => {
      void fetchSources(false);
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [hasInProgressSources, fetchSources]);

  useEffect(() => {
    try {
      if (messages.length === 0) {
        window.sessionStorage.removeItem(CHAT_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages));
      }
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [messages]);

  const handleUploadPdf = async (file: File) => {
    if (isUploading) return;
    setIsUploading(true);
    setUploadError(null);
    setDuplicateNotice(null);

    try {
      const result = await uploadPdfDocument(file);
      if (result.status === 'duplicate') {
        setDuplicateNotice(result.message);
      }
      await fetchSources(false);
    } catch (err: unknown) {
      setUploadError(
        err instanceof Error ? err.message : 'Failed to upload PDF document.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleAddWebsite = async (url: string): Promise<boolean> => {
    if (isAddingWebsite) return false;
    setIsAddingWebsite(true);
    setWebsiteError(null);
    setWebsiteDuplicateNotice(null);

    try {
      const result = await addWebsiteSource(url);
      if (result.status === 'duplicate') {
        setWebsiteDuplicateNotice(result.message);
        await fetchSources(false);
        return false;
      }
      await fetchSources(false);
      return true;
    } catch (err: unknown) {
      setWebsiteError(
        err instanceof Error ? err.message : 'Failed to ingest website URL.'
      );
      return false;
    } finally {
      setIsAddingWebsite(false);
    }
  };

  const handleDeleteSource = async (id: number) => {
    if (deletingId !== null) return;
    setDeletingId(id);

    try {
      await deleteDocument(id);
      await fetchSources(false);
    } catch (err: unknown) {
      setSourcesError(
        err instanceof Error ? err.message : 'Failed to delete document.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const executeChatRequest = async (
    promptText: string,
    priorMessages: ChatMessage[]
  ) => {
    const activeRequestId = ++requestIdRef.current;
    isSubmittingRef.current = true;
    setIsLoading(true);
    setError(null);

    try {
      const history = buildCompletedHistory(priorMessages);
      const result = await sendChatMessage({
        message: promptText,
        history,
      });

      if (requestIdRef.current !== activeRequestId) return;

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        content: result.content,
        timestamp: formatTime(),
        ...(result.citations.length > 0 && { citations: result.citations }),
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err: unknown) {
      if (requestIdRef.current !== activeRequestId) return;
      const errMsg =
        err instanceof Error ? err.message : 'Failed to get a response from Gemini.';
      setError(errMsg);
    } finally {
      if (requestIdRef.current === activeRequestId) {
        isSubmittingRef.current = false;
        setIsLoading(false);
      }
    }
  };

  const handleSendMessage = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isSubmittingRef.current || isLoading) return;

    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: formatTime(),
    };

    const priorMessages = messages;
    setMessages((prev) => [...prev, userMessage]);
    void executeChatRequest(trimmed, priorMessages);
  };

  const handleRetry = () => {
    if (isSubmittingRef.current || isLoading) return;
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== 'user') return;

    const priorMessages = messages.slice(0, -1);
    void executeChatRequest(lastMessage.content, priorMessages);
  };

  const handleNewChat = () => {
    requestIdRef.current += 1;
    isSubmittingRef.current = false;
    setIsLoading(false);
    setError(null);
    setMessages([]);
  };

  const canRetry =
    Boolean(error) &&
    !isLoading &&
    messages.length > 0 &&
    messages[messages.length - 1].role === 'user';

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar
        sources={sources}
        isOpen={sidebarOpen}
        isLoadingSources={isLoadingSources}
        sourcesError={sourcesError}
        isUploading={isUploading}
        uploadError={uploadError}
        duplicateNotice={duplicateNotice}
        isAddingWebsite={isAddingWebsite}
        websiteError={websiteError}
        websiteDuplicateNotice={websiteDuplicateNotice}
        deletingId={deletingId}
        onClose={() => setSidebarOpen(false)}
        onUploadPdf={(file) => {
          void handleUploadPdf(file);
        }}
        onDismissDuplicateNotice={() => setDuplicateNotice(null)}
        onAddWebsite={handleAddWebsite}
        onDismissWebsiteDuplicateNotice={() => setWebsiteDuplicateNotice(null)}
        onDeleteSource={(id) => {
          void handleDeleteSource(id);
        }}
        onRefreshSources={() => {
          void fetchSources(true);
        }}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open knowledge base sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-indigo-600" />
              <span className="text-sm font-semibold text-slate-900">
                AI Knowledge Assistant
              </span>
              <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 sm:inline-flex">
                {sources.length} {sources.length === 1 ? 'source' : 'sources'}
              </span>
            </div>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              New chat
            </button>
          )}
        </header>

        {/* Chat area */}
        {messages.length === 0 && !isLoading ? (
          <EmptyState
            prompts={STARTER_PROMPTS}
            sourceCount={sources.length}
            onSelectPrompt={handleSendMessage}
          />
        ) : (
          <MessageList
            messages={messages}
            isLoading={isLoading}
            error={error}
            canRetry={canRetry}
            onRetry={handleRetry}
          />
        )}

        {/* Composer */}
        <ChatInput isLoading={isLoading} onSendMessage={handleSendMessage} />
      </main>
    </div>
  );
}

export default App;
