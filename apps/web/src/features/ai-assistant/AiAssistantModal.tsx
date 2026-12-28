import type {
  AiAssistantResponse,
  AiProviderStatus,
  BacktestResponse,
  StrategyDefinitionMeta,
} from '@ots/shared';
import {
  AlertTriangle,
  Check,
  Code2,
  FlaskConical,
  HelpCircle,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  analyzeBacktestAi,
  draftCodeAi,
  explainStrategyAi,
  fetchAiStatus,
} from '../../services/api/aiApi';

interface AiAssistantModalProps {
  isOpen: boolean;
  initialTab?: 'explain' | 'backtest' | 'draft';
  symbol: string;
  timeframe: string;
  selectedStrategy: StrategyDefinitionMeta | null;
  strategyParams: Record<string, number | string | boolean>;
  backtestReport: BacktestResponse | null;
  onConfirmApplyParams: (
    strategyId: string,
    params: Record<string, number | string | boolean>,
  ) => void;
  onConfirmOpenCodeInLab: (draft: { name: string; summary: string; code: string }) => void;
  onClose: () => void;
}

export function AiAssistantModal({
  isOpen,
  initialTab = 'explain',
  symbol,
  timeframe,
  selectedStrategy,
  strategyParams,
  backtestReport,
  onConfirmApplyParams,
  onConfirmOpenCodeInLab,
  onClose,
}: AiAssistantModalProps) {
  const [tab, setTab] = useState<'explain' | 'backtest' | 'draft'>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setResponse(null);
      setError(null);
    }
  }, [isOpen, initialTab]);
  const [provider, setProvider] = useState<AiProviderStatus | null>(null);
  const [question, setQuestion] = useState('');
  const [codePrompt, setCodePrompt] = useState(
    'Сделай стратегию возврата по RSI(14) с фильтром тренда EMA(50)',
  );
  const [response, setResponse] = useState<AiAssistantResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void fetchAiStatus(controller.signal)
      .then(setProvider)
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen]);

  if (!isOpen) return null;

  const handleRun = () => {
    setLoading(true);
    setError(null);
    setResponse(null);

    if (tab === 'explain') {
      if (!selectedStrategy) {
        setLoading(false);
        return;
      }
      void explainStrategyAi({
        strategyId: selectedStrategy.id,
        params: strategyParams,
        userQuestion: question.trim() || undefined,
      })
        .then(setResponse)
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Ошибка ИИ'))
        .finally(() => setLoading(false));
      return;
    }

    if (tab === 'backtest') {
      if (!backtestReport) {
        setError('Сначала запустите бэктест на вкладке «Тест», чтобы проанализировать отчёт.');
        setLoading(false);
        return;
      }
      void analyzeBacktestAi({
        snapshot: backtestReport.snapshot,
        metrics: backtestReport.metrics,
        dataGapsCount: backtestReport.dataGaps.length,
        riskRejectionsCount: backtestReport.riskRejections.length,
        userQuestion: question.trim() || undefined,
      })
        .then(setResponse)
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Ошибка ИИ'))
        .finally(() => setLoading(false));
      return;
    }

    void draftCodeAi({
      prompt: codePrompt.trim(),
      symbol,
      timeframe,
    })
      .then(setResponse)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Ошибка ИИ'))
      .finally(() => setLoading(false));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Опциональный ИИ-ассистент"
      data-testid="ai-assistant-modal"
    >
      <div className="glass-panel flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/30 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              ИИ-ассистент исследований (опционально)
            </h2>
            {provider ? (
              <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                {provider.providerName}
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть ИИ-ассистент"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Safety banner */}
        <div className="flex items-center gap-2 border-b border-white/20 bg-sky-500/10 px-4 py-2 text-[11px] text-sky-900 dark:text-sky-200">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span>
            ИИ не участвует в детерминированном исполнении сделок. Любые изменения параметров или
            кода применяются только после вашего подтверждения.
          </span>
        </div>

        {/* Mode tabs */}
        <div className="border-b border-white/25 px-4 py-2 dark:border-white/10">
          <div className="glass-control inline-flex rounded-xl p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('explain');
                setResponse(null);
                setError(null);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'explain' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>Объяснить стратегию</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('backtest');
                setResponse(null);
                setError(null);
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'backtest' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Анализ бэктеста</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('draft');
                setResponse(null);
                setError(null);
              }}
              data-testid="ai-tab-draft"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'draft' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Черновик кода (Lab)</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {tab === 'draft' ? (
            <div className="space-y-1.5">
              <label htmlFor="ai-draft-prompt" className="text-[11px] text-slate-500">
                Опишите идею стратегии для песочницы Strategy Lab
              </label>
              <div className="flex gap-2">
                <input
                  id="ai-draft-prompt"
                  type="text"
                  value={codePrompt}
                  onChange={(e) => setCodePrompt(e.target.value)}
                  className="glass-control flex-1 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={loading || codePrompt.trim().length < 3}
                  onClick={handleRun}
                  data-testid="ai-run-btn"
                  className="glass-active-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{loading ? 'Генерация…' : 'Сгенерировать черновик'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  tab === 'explain'
                    ? `Дополнительный вопрос по ${selectedStrategy?.name ?? 'стратегии'} (опционально)`
                    : 'Дополнительный вопрос по отчёту бэктеста (опционально)'
                }
                className="glass-control flex-1 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={loading}
                onClick={handleRun}
                data-testid="ai-run-btn"
                className="glass-active-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{loading ? 'Анализ…' : 'Проанализировать'}</span>
              </button>
            </div>
          )}

          {error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-600 dark:text-rose-300">
              {error}
            </div>
          ) : null}

          {response ? (
            <div data-testid="ai-response-card" className="space-y-3">
              <div className="rounded-xl border border-slate-900/10 bg-white/40 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="font-semibold text-slate-900 dark:text-white">
                  {response.summary}
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-slate-700 dark:text-slate-300">
                  {response.findings.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>

              {/* Explicit uncertainties */}
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Неопределённости и ограничения</span>
                </div>
                <ul className="list-disc space-y-1 pl-4 text-[11px]">
                  {response.uncertainties.map((u, i) => (
                    <li key={i}>{u}</li>
                  ))}
                </ul>
              </div>

              {/* Human confirmation card for parameter suggestions */}
              {response.suggestedParams ? (
                <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Предложение параметров (требует подтверждения)
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                    {response.suggestedParams.rationale}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onConfirmApplyParams(
                        response.suggestedParams!.strategyId,
                        response.suggestedParams!.params,
                      );
                      onClose();
                    }}
                    className="glass-active-pill mt-2 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Подтвердить и применить параметры</span>
                  </button>
                </div>
              ) : null}

              {/* Human confirmation card for drafted code */}
              {response.suggestedCode ? (
                <div className="rounded-xl border border-violet-500/35 bg-violet-500/10 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {response.suggestedCode.name}
                    </span>
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                      {response.suggestedCode.sandboxSafe ? 'VM Sandbox Safe' : 'Требует проверки'}
                    </span>
                  </div>
                  <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-slate-950/90 p-2.5 font-mono text-[11px] text-slate-100">
                    {response.suggestedCode.code}
                  </pre>
                  <button
                    type="button"
                    onClick={() => {
                      onConfirmOpenCodeInLab({
                        name: response.suggestedCode!.name,
                        summary: response.suggestedCode!.summary,
                        code: response.suggestedCode!.code,
                      });
                      onClose();
                    }}
                    className="glass-active-pill mt-2 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>Открыть черновик в Strategy Lab</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
