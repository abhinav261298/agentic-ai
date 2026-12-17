import { useEffect, useRef } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  ExternalLink,
  FileText,
  Globe,
  RotateCcw,
  User,
} from 'lucide-react';
import { ChatMessage, Citation } from '../types';

interface MessageListProps {
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
  canRetry: boolean;
  onRetry: () => void;
}

function isSafeHttpUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function deduplicateCitations(citations: Citation[]): Citation[] {
  const seen = new Set<string>();
  const unique: Citation[] = [];

  for (const citation of citations) {
    const key =
      citation.sourceType === 'website' && citation.sourceUrl
        ? `web::${citation.sourceUrl}`
        : citation.pageNumber != null
          ? `pdf::${citation.filename ?? citation.source}::p${citation.pageNumber}`
          : `chunk::${citation.filename ?? citation.source}::c${citation.chunkIndex}`;

    if (!seen.has(key)) {
      seen.add(key);
      unique.push(citation);
    }
  }

  return unique;
}

export function MessageList({
  messages,
  isLoading,
  error,
  canRetry,
  onRetry,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, error]);

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-6">
        {messages.map((message) => {
          const isUser = message.role === 'user';

          return (
            <div
              key={message.id}
              className={`flex items-start gap-3 ${
                isUser ? 'justify-end' : 'justify-start'
              }`}
            >
              {!isUser && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
                  <Bot className="h-4 w-4" />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                  isUser
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'border border-slate-200 bg-white text-slate-800 shadow-xs'
                }`}
              >
                <p className="whitespace-pre-wrap">{message.content}</p>

                {!isUser && message.citations && message.citations.length > 0 && (
                  <div className="mt-3 border-t border-slate-100 pt-2.5">
                    <div className="mb-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <BookOpen className="h-3 w-3" />
                      <span>Sources cited</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {deduplicateCitations(message.citations).map((citation) => {
                        if (
                          citation.sourceType === 'website' &&
                          isSafeHttpUrl(citation.sourceUrl)
                        ) {
                          return (
                            <a
                              key={`web-${citation.sourceUrl}`}
                              href={citation.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={citation.filename || citation.sourceUrl}
                              className="inline-flex max-w-full items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 transition hover:bg-emerald-100"
                            >
                              <Globe className="h-3 w-3 shrink-0" />
                              <span className="truncate">{citation.sourceUrl}</span>
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                            </a>
                          );
                        }

                        const label = citation.filename ?? citation.source;
                        const location =
                          citation.pageNumber != null
                            ? ` · p. ${citation.pageNumber}`
                            : `#chunk-${citation.chunkIndex}`;
                        return (
                          <span
                            key={`${label}-${citation.pageNumber ?? citation.chunkIndex}`}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            <FileText className="h-3 w-3 shrink-0 text-slate-500" />
                            <span>
                              {label}
                              {location}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  className={`mt-1.5 text-[10px] ${
                    isUser ? 'text-indigo-100' : 'text-slate-400'
                  }`}
                >
                  {message.timestamp}
                </div>
              </div>

              {isUser && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-slate-700">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          );
        })}

        {isLoading && (
          <div className="flex items-start gap-3" role="status" aria-live="polite">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Bot className="h-4 w-4" />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="flex gap-1">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-500 [animation-delay:-0.2s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-500 [animation-delay:-0.1s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-500" />
                </span>
                <span>Searching knowledge sources &amp; generating answer...</span>
              </div>
            </div>
          </div>
        )}

        {error && !isLoading && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span className="break-words">{error}</span>
            </div>

            {canRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-rose-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
