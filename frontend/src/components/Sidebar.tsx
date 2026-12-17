import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  AlertCircle,
  Database,
  FileText,
  Globe,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { KnowledgeSource, SourceStatus } from '../types';

const MAX_PDF_BYTES = 10 * 1024 * 1024;

interface SidebarProps {
  sources: KnowledgeSource[];
  isOpen: boolean;
  isLoadingSources: boolean;
  sourcesError: string | null;
  isUploading: boolean;
  uploadError: string | null;
  duplicateNotice: string | null;
  isAddingWebsite: boolean;
  websiteError: string | null;
  websiteDuplicateNotice: string | null;
  deletingId: number | null;
  onClose: () => void;
  onUploadPdf: (file: File) => void;
  onDismissDuplicateNotice: () => void;
  onAddWebsite: (url: string) => Promise<boolean>;
  onDismissWebsiteDuplicateNotice: () => void;
  onDeleteSource: (id: number) => void;
  onRefreshSources: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STATUS_BADGE_MAP: Record<
  SourceStatus,
  { label: string; className: string }
> = {
  pending: {
    label: 'Pending',
    className: 'bg-amber-50 text-amber-700',
  },
  processing: {
    label: 'Processing',
    className: 'bg-indigo-50 text-indigo-700',
  },
  completed: {
    label: 'Completed',
    className: 'bg-emerald-50 text-emerald-700',
  },
  failed: {
    label: 'Failed',
    className: 'bg-rose-50 text-rose-700',
  },
};

export function Sidebar({
  sources,
  isOpen,
  isLoadingSources,
  sourcesError,
  isUploading,
  uploadError,
  duplicateNotice,
  isAddingWebsite,
  websiteError,
  websiteDuplicateNotice,
  deletingId,
  onClose,
  onUploadPdf,
  onDismissDuplicateNotice,
  onAddWebsite,
  onDismissWebsiteDuplicateNotice,
  onDeleteSource,
  onRefreshSources,
}: SidebarProps) {
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [localUrlError, setLocalUrlError] = useState<string | null>(null);
  const [localFileError, setLocalFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isPdfExt = file.name.toLowerCase().endsWith('.pdf');
    if (!isPdfExt) {
      setLocalFileError('Only PDF files (.pdf) are supported right now.');
      return;
    }

    if (file.size === 0) {
      setLocalFileError('Selected PDF file is empty.');
      return;
    }

    if (file.size > MAX_PDF_BYTES) {
      setLocalFileError('PDF file must be 10 MB or smaller.');
      return;
    }

    setLocalFileError(null);
    onUploadPdf(file);
  };

  const handleUrlSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isAddingWebsite) return;

    const trimmed = websiteUrl.trim();
    if (!trimmed) {
      setLocalUrlError('Enter a valid http:// or https:// URL.');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      setLocalUrlError('Please enter a valid URL starting with http:// or https://.');
      return;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      setLocalUrlError('Only http:// and https:// URLs are supported.');
      return;
    }

    setLocalUrlError(null);
    const accepted = await onAddWebsite(trimmed);
    if (accepted) {
      setWebsiteUrl('');
    }
  };

  const displayedUploadError = localFileError ?? uploadError;
  const displayedWebsiteError = localUrlError ?? websiteError;

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-80 max-w-[85vw] flex-col border-r border-slate-200 bg-white transition-transform duration-200 ease-out lg:static lg:z-auto lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Knowledge base sidebar"
      >
        {/* Brand header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
              <Database className="h-4.5 w-4.5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-slate-900">
                Knowledge Base
              </h1>
              <p className="text-xs text-slate-500">RAG Assistant Workspace</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Ingestion actions */}
        <div className="space-y-5 border-b border-slate-200 p-4">
          {/* PDF upload */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Upload PDF
              </span>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700">
                Max 10 MB
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={handleFileChange}
              disabled={isUploading}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="group flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-4 text-center transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-70"
            >
              <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-white text-indigo-600 shadow-xs ring-1 ring-slate-200 transition group-hover:ring-indigo-200">
                {isUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
              </div>
              <span className="text-xs font-medium text-slate-700">
                {isUploading ? 'Uploading PDF...' : 'Select a PDF to ingest'}
              </span>
              <span className="mt-0.5 text-[11px] text-slate-400">
                PDF only · Text extraction &amp; embeddings
              </span>
            </button>

            {displayedUploadError && (
              <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                <span>{displayedUploadError}</span>
              </div>
            )}

            {!displayedUploadError && duplicateNotice && (
              <div
                role="status"
                className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800"
              >
                <div className="flex items-start gap-1.5">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{duplicateNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={onDismissDuplicateNotice}
                  className="rounded p-0.5 text-amber-600 hover:bg-amber-100 hover:text-amber-800"
                  aria-label="Dismiss duplicate notice"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          {/* Website ingestion */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                Add Website
              </span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                Single page
              </span>
            </div>
            <form onSubmit={(e) => void handleUrlSubmit(e)} className="space-y-1.5">
              <div className="flex gap-1.5">
                <div className="relative flex-1">
                  <Globe className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="url"
                    value={websiteUrl}
                    disabled={isAddingWebsite}
                    onChange={(e) => {
                      setWebsiteUrl(e.target.value);
                      if (localUrlError) setLocalUrlError(null);
                    }}
                    placeholder="https://docs.example.com"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-2.5 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isAddingWebsite}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isAddingWebsite ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  Add
                </button>
              </div>

              {displayedWebsiteError && (
                <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                  <span>{displayedWebsiteError}</span>
                </div>
              )}

              {!displayedWebsiteError && websiteDuplicateNotice && (
                <div
                  role="status"
                  className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800"
                >
                  <div className="flex items-start gap-1.5">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{websiteDuplicateNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={onDismissWebsiteDuplicateNotice}
                    className="rounded p-0.5 text-amber-600 hover:bg-amber-100 hover:text-amber-800"
                    aria-label="Dismiss website duplicate notice"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Sources list */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between px-4 pt-4 pb-2">
            <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Knowledge Sources
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onRefreshSources}
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                aria-label="Refresh knowledge sources"
                title="Refresh"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isLoadingSources ? 'animate-spin' : ''}`}
                />
              </button>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                {sources.length}
              </span>
            </div>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto px-4 pb-4">
            {sourcesError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <p>{sourcesError}</p>
                <button
                  type="button"
                  onClick={onRefreshSources}
                  className="mt-1.5 font-medium text-rose-800 underline hover:no-underline"
                >
                  Retry
                </button>
              </div>
            )}

            {isLoadingSources && sources.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                <span>Loading sources...</span>
              </div>
            ) : sources.length === 0 ? (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4 text-center">
                <p className="text-xs font-medium text-slate-600">
                  No knowledge sources yet
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Upload a PDF or add a webpage URL above to index it.
                </p>
              </div>
            ) : (
              sources.map((source) => {
                const badge = STATUS_BADGE_MAP[source.status];
                const isDeleting = deletingId === source.id;
                const isWebsite = source.sourceType === 'website';

                return (
                  <div
                    key={source.id}
                    className="group flex items-start justify-between gap-2.5 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-slate-300 hover:shadow-xs"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <div
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          isWebsite
                            ? 'bg-emerald-50 text-emerald-600'
                            : 'bg-indigo-50 text-indigo-600'
                        }`}
                      >
                        {isWebsite ? (
                          <Globe className="h-4 w-4" />
                        ) : (
                          <FileText className="h-4 w-4" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <p
                          className="truncate text-xs font-semibold text-slate-800"
                          title={source.filename}
                        >
                          {source.filename}
                        </p>
                        {isWebsite && source.sourceUrl ? (
                          <p
                            className="mt-0.5 truncate text-[11px] text-slate-500"
                            title={source.sourceUrl}
                          >
                            {source.sourceUrl}
                          </p>
                        ) : (
                          <p className="mt-0.5 truncate text-[11px] text-slate-500">
                            {formatFileSize(source.fileSize)}
                            {source.pageCount !== null
                              ? ` · ${source.pageCount} ${source.pageCount === 1 ? 'page' : 'pages'}`
                              : ''}
                          </p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}
                          >
                            {(source.status === 'pending' ||
                              source.status === 'processing') && (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            )}
                            {badge.label}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {source.chunkCount} chunks
                          </span>
                        </div>
                        {source.status === 'failed' && source.errorMessage && (
                          <p
                            className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-rose-600"
                            title={source.errorMessage}
                          >
                            {source.errorMessage}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteSource(source.id)}
                      disabled={isDeleting}
                      className="rounded-md p-1 text-slate-400 opacity-100 transition hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50 lg:opacity-0 lg:group-hover:opacity-100 lg:focus:opacity-100"
                      aria-label={`Delete ${source.filename}`}
                      title="Delete source"
                    >
                      {isDeleting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
