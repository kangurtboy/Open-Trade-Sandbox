import type {
  CustomStrategyRecord,
  CustomStrategyTemplate,
  MarketId,
  StrategyLabTestResponse,
  Timeframe,
} from '@ots/shared';
import { CheckCircle2, Code2, Play, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  deleteCustomStrategyApi,
  fetchStrategyLabList,
  saveCustomStrategyApi,
  testCustomStrategyApi,
} from '../../services/api/strategyLabApi';

interface StrategyLabModalProps {
  isOpen: boolean;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  initialDraft?: { name: string; summary: string; code: string } | null;
  onSaved: (strategyId: string) => void;
  onClose: () => void;
}

export function StrategyLabModal({
  isOpen,
  market,
  symbol,
  timeframe,
  initialDraft,
  onSaved,
  onClose,
}: StrategyLabModalProps) {
  const [templates, setTemplates] = useState<CustomStrategyTemplate[]>([]);
  const [customStrategies, setCustomStrategies] = useState<CustomStrategyRecord[]>([]);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('Моя стратегия');
  const [summary, setSummary] = useState('Пользовательская стратегия в песочнице');
  const [code, setCode] = useState('');
  const [testResult, setTestResult] = useState<StrategyLabTestResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && initialDraft) {
      setEditingId(undefined);
      setName(initialDraft.name);
      setSummary(initialDraft.summary);
      setCode(initialDraft.code);
      setTestResult(null);
      setError(null);
    }
  }, [isOpen, initialDraft]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void fetchStrategyLabList(controller.signal)
      .then((res) => {
        setTemplates(res.templates);
        setCustomStrategies(res.customStrategies);
        if (!code && res.templates[0]) {
          setName(res.templates[0].name);
          setSummary(res.templates[0].summary);
          setCode(res.templates[0].code);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen, code]);

  if (!isOpen) return null;

  const handleLoadTemplate = (tpl: CustomStrategyTemplate) => {
    setEditingId(undefined);
    setName(tpl.name);
    setSummary(tpl.summary);
    setCode(tpl.code);
    setTestResult(null);
    setError(null);
  };

  const handleLoadCustom = (rec: CustomStrategyRecord) => {
    setEditingId(rec.id);
    setName(rec.name);
    setSummary(rec.summary);
    setCode(rec.code);
    setTestResult(null);
    setError(null);
  };

  const handleTest = () => {
    setBusy(true);
    setError(null);
    void testCustomStrategyApi({
      code,
      market,
      symbol,
      timeframe,
      limit: 200,
    })
      .then(setTestResult)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Ошибка проверки в песочнице');
      })
      .finally(() => setBusy(false));
  };

  const handleSave = () => {
    setBusy(true);
    setError(null);
    void saveCustomStrategyApi({
      id: editingId,
      name: name.trim(),
      summary: summary.trim(),
      code,
    })
      .then((res) => {
        setEditingId(res.strategy.id);
        setCustomStrategies((prev) => {
          const rest = prev.filter((s) => s.id !== res.strategy.id);
          return [res.strategy, ...rest];
        });
        onSaved(res.strategy.id);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Не удалось сохранить стратегию');
      })
      .finally(() => setBusy(false));
  };

  const handleDelete = (id: string) => {
    setBusy(true);
    void deleteCustomStrategyApi(id)
      .then(() => {
        setCustomStrategies((prev) => prev.filter((s) => s.id !== id));
        if (editingId === id) setEditingId(undefined);
        onSaved('');
      })
      .finally(() => setBusy(false));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Strategy Lab — песочница стратегий"
      data-testid="strategy-lab-modal"
    >
      <div className="glass-panel flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/30 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Strategy Lab — Изолированная песочница стратегий
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-300">
              <ShieldCheck className="h-3 w-3" />
              No-Look-Ahead · VM Sandbox
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть Strategy Lab"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-4 lg:grid-cols-12">
          {/* Left sidebar: templates & saved custom strategies */}
          <div className="flex flex-col gap-3 overflow-y-auto text-xs lg:col-span-3">
            <div>
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Шаблоны
              </div>
              <div className="space-y-1.5">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleLoadTemplate(tpl)}
                    className="glass-control w-full rounded-xl p-2 text-left transition-colors hover:border-sky-400/50"
                  >
                    <div className="font-semibold text-slate-900 dark:text-white">{tpl.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-[10px] text-slate-500 dark:text-slate-400">
                      {tpl.summary}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {customStrategies.length > 0 ? (
              <div>
                <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Мои стратегии ({customStrategies.length})
                </div>
                <div className="space-y-1.5">
                  {customStrategies.map((rec) => (
                    <div
                      key={rec.id}
                      className="glass-control flex items-center justify-between gap-1 rounded-xl p-2"
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadCustom(rec)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate font-semibold text-slate-900 dark:text-white">
                          {rec.name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">v{rec.version}</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(rec.id)}
                        aria-label="Удалить стратегию"
                        className="rounded-lg p-1 text-rose-500 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Right: metadata + code editor + sandbox output */}
          <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-9">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Название стратегии"
                aria-label="Название стратегии"
                className="glass-control rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Краткое описание логики"
                aria-label="Описание стратегии"
                className="glass-control rounded-xl px-3 py-1.5 text-xs text-slate-800 dark:text-slate-200"
              />
            </div>

            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Код стратегии"
              data-testid="strategy-lab-editor"
              className="min-h-0 flex-1 resize-none rounded-xl border border-slate-300/60 bg-slate-950/90 p-3 font-mono text-xs leading-relaxed text-slate-100 outline-none focus:border-sky-400/60 dark:border-white/10"
            />

            {error ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-600 dark:text-rose-300">
                {error}
              </div>
            ) : null}

            {testResult ? (
              <div
                data-testid="strategy-lab-result"
                className={`rounded-xl border p-2.5 text-xs ${
                  testResult.valid
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {testResult.valid ? (
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
                    <span className="inline-flex items-center gap-1 font-sans font-semibold">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Песочница пройдена
                    </span>
                    <span>Свечей: {testResult.candlesEvaluated}</span>
                    <span>Сигналов: {testResult.intents.length}</span>
                    <span>Время: {testResult.executionMs}ms</span>
                    <span>
                      Детерминизм: {testResult.deterministicVerified ? '100% OK' : 'Не подтверждён'}
                    </span>
                  </div>
                ) : (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {testResult.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Тест на живых данных: {symbol} ({timeframe}) · Доступ к сети, файлам и будущим свечам заблокирован.
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleTest}
                  data-testid="strategy-lab-test-btn"
                  className="glass-control inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50 dark:text-slate-100"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{busy ? 'Проверка…' : 'Проверить в песочнице'}</span>
                </button>

                <button
                  type="button"
                  disabled={busy || !name.trim() || !code.trim()}
                  onClick={handleSave}
                  data-testid="strategy-lab-save-btn"
                  className="glass-active-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Сохранить в библиотеку</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
