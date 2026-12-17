import { ArrowUpRight, Sparkles } from 'lucide-react';
import { StarterPrompt } from '../types';

interface EmptyStateProps {
  prompts: StarterPrompt[];
  sourceCount: number;
  onSelectPrompt: (prompt: string) => void;
}

export function EmptyState({
  prompts,
  sourceCount,
  onSelectPrompt,
}: EmptyStateProps) {
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-8 sm:px-6">
      <div className="w-full max-w-2xl text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-sm">
          <Sparkles className="h-6 w-6" />
        </div>

        <h2 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
          Ask your AI Knowledge Assistant
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-slate-500">
          {sourceCount}{' '}
          {sourceCount === 1 ? 'knowledge source' : 'knowledge sources'} indexed.
          Select a prompt below or ask any question to chat with Gemini.
        </p>

        <div className="mt-7 grid grid-cols-1 gap-3 text-left sm:grid-cols-2">
          {prompts.map((item) => (
            <button
              key={item.title}
              type="button"
              onClick={() => onSelectPrompt(item.prompt)}
              className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition hover:border-indigo-300 hover:shadow-sm"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 group-hover:text-indigo-700">
                    {item.title}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-indigo-600" />
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {item.description}
                </p>
              </div>
              <p className="mt-3 line-clamp-2 text-[11px] font-medium text-slate-600">
                “{item.prompt}”
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

