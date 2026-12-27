import type { StrategyDefinitionMeta } from '@ots/shared';
import { Activity, ShieldAlert, X } from 'lucide-react';
import { useEffect } from 'react';

interface StrategyPickerModalProps {
  isOpen: boolean;
  strategies: StrategyDefinitionMeta[];
  selectedStrategyId: string | null;
  onSelectStrategy: (strategy: StrategyDefinitionMeta) => void;
  onClose: () => void;
}

const RISK_LABEL: Record<StrategyDefinitionMeta['riskProfile']['level'], string> = {
  low: 'Низкий риск',
  medium: 'Средний риск',
  high: 'Высокий риск',
};

export function StrategyPickerModal({
  isOpen,
  strategies,
  selectedStrategyId,
  onSelectStrategy,
  onClose,
}: StrategyPickerModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 p-4 pt-14 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Библиотека стратегий"
    >
      <div
        className="glass-modal flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/40 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-600 dark:text-slate-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Библиотека стратегий
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="glass-control rounded-xl p-1 text-slate-500 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {strategies.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Загрузка каталога стратегий…
            </div>
          ) : (
            strategies.map((strategy) => {
              const isSelected = strategy.id === selectedStrategyId;
              return (
                <div
                  key={strategy.id}
                  className={`rounded-2xl border p-4 transition-all ${
                    isSelected
                      ? 'border-slate-900/25 bg-slate-900/5 dark:border-white/25 dark:bg-white/[0.08]'
                      : 'border-slate-900/10 bg-white/40 hover:bg-white/65 dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {strategy.name}
                        </h3>
                        <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-white/10 dark:text-slate-300">
                          v{strategy.version}
                        </span>
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          {RISK_LABEL[strategy.riskProfile.level]}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                        {strategy.summary}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectStrategy(strategy);
                        onClose();
                      }}
                      className={`rounded-xl px-3 py-1.5 text-xs font-medium ${
                        isSelected
                          ? 'glass-active-pill'
                          : 'glass-control text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {isSelected ? 'Выбрана' : 'Выбрать'}
                    </button>
                  </div>

                  <p className="mt-2.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {strategy.logicDescription}
                  </p>

                  {strategy.riskProfile.notes.length > 0 ? (
                    <div className="mt-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        <span>Ограничения и риски</span>
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-600 dark:text-slate-400">
                        {strategy.riskProfile.notes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
