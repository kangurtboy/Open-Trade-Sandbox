import {
  TIMEFRAMES,
  type BacktestExecutionConfig,
  type MarketId,
  type ResearchCampaignAiReport,
  type ResearchCampaignConfig,
  type ResearchCampaignManifest,
  type ResearchCampaignStatus,
  type ResearchCampaignValidationResponse,
  type ResearchDashboardResponse,
  type ResearchExperimentDetail,
  type StrategyDefinitionMeta,
  type Timeframe,
} from '@ots/shared';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  Download,
  FlaskConical,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  analyzeResearchCampaignApi,
  cancelResearchCampaignApi,
  createResearchCampaignApi,
  deleteResearchCampaignApi,
  exportCampaignCsv,
  exportCampaignJson,
  fetchExperimentDetailApi,
  fetchResearchAiReportApi,
  fetchResearchCampaign,
  fetchResearchDashboard,
  startResearchCampaignApi,
  validateResearchCampaignApi,
} from '../../services/api/researchLabApi';
import { DEFAULT_EXECUTION_CONFIG } from '../../storage/localSettings';

interface ResearchLabWorkspaceProps {
  strategies: StrategyDefinitionMeta[];
  defaultMarket: MarketId;
  defaultSymbol: string;
}

type LabView = 'dashboard' | 'wizard' | 'campaign';
type CampaignTab = 'experiments' | 'analytics' | 'ai' | 'errors';
type SortKey = 'id' | 'netPnlPct' | 'maxDrawdownPct' | 'totalTrades' | 'winRatePct' | 'profitFactor' | 'sharpeRatio';

const STATUS_BADGE: Record<ResearchCampaignStatus, { label: string; cls: string }> = {
  pending: { label: 'Ожидание', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  running: { label: 'Выполняется', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
  completed: { label: 'Завершена', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  completed_with_errors: {
    label: 'Завершена с ошибками',
    cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  partially_completed: {
    label: 'Прервана (можно продолжить)',
    cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  failed: { label: 'Ошибка', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' },
  cancelled: { label: 'Отменена', cls: 'bg-slate-500/15 text-slate-500 dark:text-slate-400' },
};

function parseCsvNumbers(raw: string): number[] {
  return raw
    .split(/[,;\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

export function ResearchLabWorkspace({
  strategies,
  defaultMarket,
  defaultSymbol,
}: ResearchLabWorkspaceProps) {
  const [view, setView] = useState<LabView>('dashboard');
  const [dashboard, setDashboard] = useState<ResearchDashboardResponse | null>(null);
  const [loadingDash, setLoadingDash] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Selected campaign state
  const [activeCampaign, setActiveCampaign] = useState<ResearchCampaignManifest | null>(null);
  const [campaignTab, setCampaignTab] = useState<CampaignTab>('experiments');
  const [aiReport, setAiReport] = useState<ResearchCampaignAiReport | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [selectedExpDetail, setSelectedExpDetail] = useState<ResearchExperimentDetail | null>(null);
  const [loadingExpDetail, setLoadingExpDetail] = useState(false);

  // Table state
  const [expSearch, setExpSearch] = useState('');
  const [expStatusFilter, setExpStatusFilter] = useState<'all' | 'completed' | 'failed'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('netPnlPct');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);

  // Campaign Creation Wizard state
  const [wizName, setWizName] = useState('EMA Crossover Multi-Asset Study');
  const [wizStrategyId, setWizStrategyId] = useState(strategies[0]?.id ?? 'ema-crossover');
  const [wizMarket, setWizMarket] = useState<MarketId>(defaultMarket);
  const [wizSymbolsInput, setWizSymbolsInput] = useState(`${defaultSymbol}, ETHUSDT`);
  const [wizTimeframes, setWizTimeframes] = useState<Timeframe[]>(['15m', '1h']);
  const [wizCandleLimit, setWizCandleLimit] = useState(500);
  const [wizParamInputs, setWizParamInputs] = useState<Record<string, string>>({
    fastPeriod: '5, 9, 12',
    slowPeriod: '21, 30, 50',
  });
  const [wizExecution, setWizExecution] = useState<BacktestExecutionConfig>({
    ...DEFAULT_EXECUTION_CONFIG,
    excludeFormingCandle: true,
  });
  const [wizValidation, setWizValidation] = useState<ResearchCampaignValidationResponse | null>(null);
  const [isStartingCampaign, setIsStartingCampaign] = useState(false);

  const selectedStrategyMeta = useMemo(
    () => strategies.find((s) => s.id === wizStrategyId) ?? strategies[0] ?? null,
    [strategies, wizStrategyId],
  );

  // Reset default parameter grid when user switches strategy in wizard
  const handleWizardStrategyChange = (nextId: string) => {
    setWizStrategyId(nextId);
    const meta = strategies.find((s) => s.id === nextId);
    if (!meta) return;
    const defaults: Record<string, string> = {};
    for (const f of meta.paramsSchema) {
      if (f.type === 'number') {
        defaults[f.key] = String(f.defaultValue);
      }
    }
    if (nextId === 'ema-crossover') {
      defaults.fastPeriod = '5, 9, 12';
      defaults.slowPeriod = '21, 30, 50';
    } else if (nextId === 'rsi-mean-reversion') {
      defaults.period = '7, 14';
      defaults.oversold = '25, 30';
      defaults.overbought = '70, 75';
    }
    setWizParamInputs(defaults);
    setWizValidation(null);
  };

  const loadDashboard = useCallback(async () => {
    setLoadingDash(true);
    setGlobalError(null);
    try {
      const res = await fetchResearchDashboard();
      setDashboard(res);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось загрузить Research Lab');
    } finally {
      setLoadingDash(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const openCampaign = useCallback(async (id: string) => {
    setGlobalError(null);
    setAiReport(null);
    setSelectedExpDetail(null);
    setPage(1);
    try {
      const manifest = await fetchResearchCampaign(id);
      setActiveCampaign(manifest);
      setView('campaign');
      setCampaignTab('experiments');
      if (manifest.hasAiReport) {
        void fetchResearchAiReportApi(id)
          .then(setAiReport)
          .catch(() => {});
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось открыть кампанию');
    }
  }, []);

  // Poll active running campaign for real progress
  useEffect(() => {
    if (view !== 'campaign' || !activeCampaign || activeCampaign.status !== 'running') return;
    const timer = window.setInterval(() => {
      void fetchResearchCampaign(activeCampaign.id)
        .then((next) => {
          setActiveCampaign(next);
          if (next.status !== 'running') {
            void loadDashboard();
          }
        })
        .catch(() => {});
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [view, activeCampaign, loadDashboard]);

  const buildWizardConfig = (): ResearchCampaignConfig => {
    const symbols = Array.from(
      new Set(
        wizSymbolsInput
          .split(/[,;\s]+/)
          .map((s) => s.trim().toUpperCase())
          .filter((s) => s.length >= 3),
      ),
    );
    const parameterGrid: Record<string, (number | string | boolean)[]> = {};
    if (selectedStrategyMeta) {
      for (const field of selectedStrategyMeta.paramsSchema) {
        if (field.type === 'number') {
          const vals = parseCsvNumbers(wizParamInputs[field.key] ?? String(field.defaultValue));
          if (vals.length > 0) parameterGrid[field.key] = vals;
        }
      }
    }
    return {
      name: wizName.trim() || `${selectedStrategyMeta?.name ?? wizStrategyId} Campaign`,
      strategyId: wizStrategyId,
      market: wizMarket,
      symbols,
      timeframes: wizTimeframes,
      candleLimit: wizCandleLimit,
      parameterGrid,
      execution: wizExecution,
      maxRetries: 1,
    };
  };

  const handleValidateWizard = async () => {
    setGlobalError(null);
    try {
      const res = await validateResearchCampaignApi(buildWizardConfig());
      setWizValidation(res);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Ошибка валидации кампании');
    }
  };

  const handleCreateAndStart = async () => {
    setIsStartingCampaign(true);
    setGlobalError(null);
    try {
      const cfg = buildWizardConfig();
      const val = await validateResearchCampaignApi(cfg);
      setWizValidation(val);
      if (!val.valid) return;
      const created = await createResearchCampaignApi(cfg, true);
      setActiveCampaign(created);
      setAiReport(null);
      setView('campaign');
      setCampaignTab('experiments');
      void loadDashboard();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Ошибка запуска кампании');
    } finally {
      setIsStartingCampaign(false);
    }
  };

  const handleAnalyzeCampaign = async () => {
    if (!activeCampaign) return;
    setIsAnalyzing(true);
    setGlobalError(null);
    try {
      const report = await analyzeResearchCampaignApi(activeCampaign.id);
      setAiReport(report);
      setCampaignTab('ai');
      setActiveCampaign((prev) => (prev ? { ...prev, hasAiReport: true } : prev));
      void loadDashboard();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Ошибка ИИ-анализа кампании');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleInspectExperiment = async (expId: string) => {
    if (!activeCampaign) return;
    setLoadingExpDetail(true);
    try {
      const detail = await fetchExperimentDetailApi(activeCampaign.id, expId);
      setSelectedExpDetail(detail);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Не удалось загрузить детали эксперимента');
    } finally {
      setLoadingExpDetail(false);
    }
  };

  const filteredSortedExperiments = useMemo(() => {
    if (!activeCampaign) return [];
    const q = expSearch.trim().toLowerCase();
    const list = activeCampaign.experiments.filter((e) => {
      if (expStatusFilter === 'completed' && e.status !== 'completed') return false;
      if (expStatusFilter === 'failed' && e.status !== 'failed') return false;
      if (!q) return true;
      return (
        e.id.toLowerCase().includes(q) ||
        e.symbol.toLowerCase().includes(q) ||
        e.timeframe.toLowerCase().includes(q) ||
        JSON.stringify(e.params).toLowerCase().includes(q)
      );
    });

    const getVal = (e: (typeof list)[number], key: SortKey): number | string => {
      if (key === 'id') return e.id;
      const m = e.metrics;
      if (!m) return -999999;
      if (key === 'profitFactor') return m.profitFactor ?? 9999;
      if (key === 'sharpeRatio') return m.sharpeRatio ?? -9999;
      return m[key];
    };

    return [...list].sort((a, b) => {
      const va = getVal(a, sortKey);
      const vb = getVal(b, sortKey);
      if (typeof va === 'string' && typeof vb === 'string') {
        return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
      }
      return sortAsc ? Number(va) - Number(vb) : Number(vb) - Number(va);
    });
  }, [activeCampaign, expSearch, expStatusFilter, sortKey, sortAsc]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(filteredSortedExperiments.length / pageSize));
  const pagedExperiments = filteredSortedExperiments.slice((page - 1) * pageSize, page * pageSize);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  return (
    <div
      data-testid="research-lab-workspace"
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pb-2"
    >
      {globalError ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-600 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{globalError}</span>
          </div>
          <button type="button" onClick={() => setGlobalError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* VIEW 1: DASHBOARD */}
      {view === 'dashboard' ? (
        <div className="flex flex-col gap-3">
          <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="glass-active-pill flex h-9 w-9 items-center justify-center rounded-xl">
                <FlaskConical className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-slate-900 dark:text-white">
                  AI Strategy Research Lab
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Изолированная исследовательская лаборатория (матрицы экспериментов, SHA-256 воспроизводимость, Walk-Forward OOS и доказательный ИИ-анализ)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="glass-control inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingDash ? 'animate-spin' : ''}`} />
                Обновить
              </button>
              <button
                type="button"
                data-testid="new-campaign-btn"
                onClick={() => {
                  setWizValidation(null);
                  setView('wizard');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
              >
                <Plus className="h-3.5 w-3.5" />
                Новая кампания
              </button>
            </div>
          </div>

          {/* KPI Cards (Strictly Real Persisted Data) */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Всего кампаний', val: dashboard?.stats.totalCampaigns ?? 0 },
              { label: 'Активные', val: dashboard?.stats.activeCampaigns ?? 0 },
              { label: 'Завершённые', val: dashboard?.stats.completedCampaigns ?? 0 },
              { label: 'С ошибками', val: dashboard?.stats.failedCampaigns ?? 0 },
              { label: 'Экспериментов', val: dashboard?.stats.totalExperimentsRun ?? 0 },
              { label: 'Ожидают ИИ', val: dashboard?.stats.pendingAiAnalysis ?? 0 },
            ].map((kpi) => (
              <div key={kpi.label} className="glass-panel rounded-2xl border px-3.5 py-2.5">
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  {kpi.label}
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                  {kpi.val}
                </div>
              </div>
            ))}
          </div>

          {/* Campaigns List */}
          <div className="glass-panel overflow-hidden rounded-2xl border">
            <div className="border-b border-white/40 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:border-white/10 dark:text-slate-200">
              Исследовательские кампании
            </div>
            {loadingDash && !dashboard ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Загрузка кампаний...
              </div>
            ) : !dashboard || dashboard.campaigns.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-slate-500">
                <FlaskConical className="h-8 w-8 opacity-40" />
                <div>Кампаний пока нет. Создайте первую многофакторную кампанию для проверки гипотезы.</div>
              </div>
            ) : (
              <div className="divide-y divide-white/30 dark:divide-white/10">
                {dashboard.campaigns.map((c) => {
                  const badge = STATUS_BADGE[c.status];
                  return (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-white/30 dark:hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void openCampaign(c.id)}
                            className="text-left text-xs font-bold text-slate-900 hover:text-sky-600 dark:text-white dark:hover:text-sky-400"
                          >
                            {c.name}
                          </button>
                          <span className="font-mono text-[10px] text-slate-400">{c.id}</span>
                          <span className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {c.hasAiReport ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-600 dark:text-violet-300">
                              <Sparkles className="h-2.5 w-2.5" /> AI отчёт
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                          <span>{c.strategyId}</span>
                          <span>{c.market}</span>
                          <span>{c.symbolsCount} пар · {c.timeframesCount} ТФ</span>
                          <span>
                            Прогресс: {c.completedCount}/{c.totalExperiments} ({c.progressPct}%)
                            {c.failedCount > 0 ? ` · ошибок: ${c.failedCount}` : ''}
                          </span>
                          {c.medianNetPnlPct !== null ? (
                            <span
                              className={
                                c.medianNetPnlPct >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-500'
                              }
                            >
                              Медиана: {c.medianNetPnlPct >= 0 ? '+' : ''}
                              {c.medianNetPnlPct.toFixed(2)}%
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openCampaign(c.id)}
                          className="glass-control rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100"
                        >
                          Открыть
                        </button>
                        {c.status !== 'running' ? (
                          <button
                            type="button"
                            title="Удалить кампанию"
                            onClick={() => {
                              if (window.confirm(`Удалить кампанию "${c.name}" (${c.id})?`)) {
                                void deleteResearchCampaignApi(c.id).then(() => loadDashboard());
                              }
                            }}
                            className="glass-control rounded-xl p-1.5 text-slate-500 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* VIEW 2: CAMPAIGN CREATION WIZARD */}
      {view === 'wizard' ? (
        <div className="glass-panel flex flex-col gap-4 rounded-2xl border p-4">
          <div className="flex items-center justify-between border-b border-white/40 pb-3 dark:border-white/10">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setView('dashboard')}
                className="glass-control rounded-xl p-1.5 text-slate-600 dark:text-slate-300"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Создание исследовательской кампании
                </h2>
                <p className="text-[11px] text-slate-500">
                  Настройте матрицу активов, таймфреймов и параметров; система проверит валидность до старта.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  1. Название и стратегия
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={wizName}
                    onChange={(e) => setWizName(e.target.value)}
                    placeholder="Название кампании"
                    className="glass-control rounded-xl px-3 py-1.5 text-xs text-slate-900 outline-none dark:text-white"
                  />
                  <select
                    value={wizStrategyId}
                    onChange={(e) => handleWizardStrategyChange(e.target.value)}
                    className="glass-control rounded-xl px-3 py-1.5 text-xs text-slate-900 outline-none dark:bg-slate-900 dark:text-white"
                  >
                    {strategies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  2. Биржа и торговые пары (через запятую)
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select
                    value={wizMarket}
                    onChange={(e) => setWizMarket(e.target.value as MarketId)}
                    className="glass-control rounded-xl px-3 py-1.5 text-xs text-slate-900 outline-none dark:bg-slate-900 dark:text-white"
                  >
                    <option value="binance-futures">Binance Futures</option>
                    <option value="bybit-futures">Bybit Futures</option>
                  </select>
                  <input
                    type="text"
                    value={wizSymbolsInput}
                    onChange={(e) => setWizSymbolsInput(e.target.value)}
                    placeholder="BTCUSDT, ETHUSDT, SOLUSDT"
                    className="glass-control rounded-xl px-3 py-1.5 font-mono text-xs text-slate-900 outline-none sm:col-span-2 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  3. Таймфреймы и глубина истории
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TIMEFRAMES.map((tf) => {
                    const active = wizTimeframes.includes(tf);
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() =>
                          setWizTimeframes((prev) =>
                            prev.includes(tf)
                              ? prev.length > 1
                                ? prev.filter((x) => x !== tf)
                                : prev
                              : [...prev, tf],
                          )
                        }
                        className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold ${
                          active
                            ? 'glass-active-pill'
                            : 'glass-control text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                  <select
                    value={wizCandleLimit}
                    onChange={(e) => setWizCandleLimit(Number(e.target.value))}
                    className="glass-control ml-auto rounded-xl px-2.5 py-1 font-mono text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                  >
                    <option value={150}>150 свечей</option>
                    <option value={300}>300 свечей</option>
                    <option value={500}>500 свечей</option>
                    <option value={1000}>1000 свечей</option>
                    <option value={2000}>2000 свечей (Pro)</option>
                    <option value={5000}>5000 свечей (Макс.)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  4. Сетка параметров стратегии (значения через запятую)
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {selectedStrategyMeta?.paramsSchema
                    .filter((f) => f.type === 'number')
                    .map((f) => (
                      <div key={f.key} className="space-y-0.5">
                        <span className="text-[10px] text-slate-500">{f.label}</span>
                        <input
                          type="text"
                          value={wizParamInputs[f.key] ?? String(f.defaultValue)}
                          onChange={(e) =>
                            setWizParamInputs((prev) => ({ ...prev, [f.key]: e.target.value }))
                          }
                          className="glass-control w-full rounded-xl px-2.5 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                        />
                      </div>
                    ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  5. Параметры исполнения и риска
                </label>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {[
                    { k: 'initialCapital', label: 'Капитал $', val: wizExecution.initialCapital },
                    { k: 'leverage', label: 'Плечо x', val: wizExecution.leverage },
                    { k: 'slippageBps', label: 'Слип bps', val: wizExecution.slippageBps },
                    { k: 'stopLossPct', label: 'SL %', val: wizExecution.stopLossPct ?? 0 },
                    { k: 'takeProfitPct', label: 'TP %', val: wizExecution.takeProfitPct ?? 0 },
                  ].map((item) => (
                    <div key={item.k} className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">{item.label}</span>
                      <input
                        type="number"
                        value={item.val}
                        onChange={(e) =>
                          setWizExecution((prev) => ({
                            ...prev,
                            [item.k]: Number(e.target.value),
                          }))
                        }
                        className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {wizValidation ? (
            <div
              className={`rounded-2xl border p-3 text-xs ${
                wizValidation.valid
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <div className="font-semibold">
                {wizValidation.valid
                  ? `Конфигурация валидна: будет запущено ${wizValidation.totalCombinations} эксперимент(ов).`
                  : 'Обнаружены ошибки конфигурации:'}
              </div>
              {wizValidation.errors.map((err, idx) => (
                <div key={idx} className="mt-1">
                  • [{err.category}] {err.message} {err.recoveryHint ? `(${err.recoveryHint})` : ''}
                </div>
              ))}
              {wizValidation.warnings.map((w, idx) => (
                <div key={idx} className="mt-1 text-amber-700 dark:text-amber-300">
                  ⚠ {w}
                </div>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/40 pt-3 dark:border-white/10">
            <button
              type="button"
              onClick={() => void handleValidateWizard()}
              className="glass-control rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Проверить матрицу
            </button>
            <button
              type="button"
              disabled={isStartingCampaign}
              data-testid="start-campaign-btn"
              onClick={() => void handleCreateAndStart()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-60"
            >
              {isStartingCampaign ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              Запустить кампанию
            </button>
          </div>
        </div>
      ) : null}

      {/* VIEW 3: ACTIVE / COMPLETED CAMPAIGN DETAIL */}
      {view === 'campaign' && activeCampaign ? (
        <div className="flex flex-col gap-3">
          <div className="glass-panel flex flex-col gap-2.5 rounded-2xl border p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setView('dashboard');
                    void loadDashboard();
                  }}
                  className="glass-control rounded-xl p-1.5 text-slate-600 dark:text-slate-300"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {activeCampaign.name}
                    </h2>
                    <span className="font-mono text-[11px] text-slate-400">
                      {activeCampaign.id}
                    </span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        STATUS_BADGE[activeCampaign.status].cls
                      }`}
                    >
                      {STATUS_BADGE[activeCampaign.status].label}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {activeCampaign.config.strategyId} · {activeCampaign.config.market} ·{' '}
                    {activeCampaign.config.symbols.join(', ')} ·{' '}
                    {activeCampaign.config.timeframes.join('/')} · {activeCampaign.config.candleLimit}{' '}
                    свечей
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeCampaign.status === 'running' ? (
                  <button
                    type="button"
                    onClick={() =>
                      void cancelResearchCampaignApi(activeCampaign.id).then(setActiveCampaign)
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3 w-3" /> Отменить
                  </button>
                ) : activeCampaign.pendingCount > 0 || activeCampaign.failedCount > 0 ? (
                  <button
                    type="button"
                    onClick={() =>
                      void startResearchCampaignApi(activeCampaign.id).then(setActiveCampaign)
                    }
                    className="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                  >
                    <Play className="h-3 w-3" /> Продолжить
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={isAnalyzing || activeCampaign.completedCount === 0}
                  data-testid="run-ai-findings-btn"
                  onClick={() => void handleAnalyzeCampaign()}
                  className="glass-control inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-violet-600 disabled:opacity-50 dark:text-violet-300"
                >
                  {isAnalyzing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  AI Findings
                </button>
                <button
                  type="button"
                  onClick={() => exportCampaignCsv(activeCampaign)}
                  className="glass-control inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportCampaignJson(activeCampaign, aiReport)}
                  className="glass-control inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" /> JSON
                </button>
              </div>
            </div>

            {/* Real progress bar */}
            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[11px] text-slate-500">
                <span>
                  Готово: {activeCampaign.completedCount} · Ошибки: {activeCampaign.failedCount} ·
                  Осталось: {activeCampaign.pendingCount}
                </span>
                <span>{activeCampaign.progressPct.toFixed(1)}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${activeCampaign.progressPct}%` }}
                />
              </div>
            </div>

            {/* Sub-tabs */}
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'experiments', label: `Эксперименты (${activeCampaign.totalExperiments})` },
                  { id: 'analytics', label: 'Аналитика' },
                  { id: 'ai', label: 'AI Findings' },
                  { id: 'errors', label: `Ошибки (${activeCampaign.errors.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  data-testid={`campaign-tab-${t.id}`}
                  onClick={() => setCampaignTab(t.id)}
                  className={`rounded-xl px-3 py-1 text-xs font-semibold ${
                    campaignTab === t.id
                      ? 'glass-active-pill'
                      : 'glass-control text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* SUB-TAB 1: EXPERIMENTS TABLE */}
          {campaignTab === 'experiments' ? (
            <div className="glass-panel flex flex-col gap-2.5 rounded-2xl border p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="glass-control flex items-center gap-1.5 rounded-xl px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={expSearch}
                    onChange={(e) => {
                      setExpSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Поиск EXP-xxxx, пары, параметров..."
                    className="w-56 bg-transparent text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
                <div className="flex items-center gap-1 text-xs">
                  {(['all', 'completed', 'failed'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        setExpStatusFilter(f);
                        setPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                        expStatusFilter === f
                          ? 'glass-active-pill'
                          : 'glass-control text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {f === 'all' ? 'Все' : f === 'completed' ? 'Успешные' : 'Ошибки'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-white/40 text-slate-500 dark:border-white/10">
                    <tr>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('id')}>
                        ID
                      </th>
                      <th className="py-2 pr-2">Пара / ТФ</th>
                      <th className="py-2 pr-2">Параметры</th>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('netPnlPct')}>
                        Net PnL %
                      </th>
                      <th
                        className="cursor-pointer py-2 pr-2"
                        onClick={() => toggleSort('maxDrawdownPct')}
                      >
                        Max DD %
                      </th>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('totalTrades')}>
                        Сделки
                      </th>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('winRatePct')}>
                        WR %
                      </th>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('profitFactor')}>
                        PF
                      </th>
                      <th className="cursor-pointer py-2 pr-2" onClick={() => toggleSort('sharpeRatio')}>
                        Sharpe / Sortino
                      </th>
                      <th className="py-2">OOS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/20 dark:divide-white/5">
                    {pagedExperiments.map((e) => {
                      const m = e.metrics;
                      const pnlPos = (m?.netPnlPct ?? 0) >= 0;
                      return (
                        <tr
                          key={e.id}
                          onClick={() => e.status === 'completed' && void handleInspectExperiment(e.id)}
                          className={`hover:bg-white/30 dark:hover:bg-white/[0.04] ${
                            e.status === 'completed' ? 'cursor-pointer' : ''
                          }`}
                        >
                          <td className="py-1.5 pr-2 font-semibold text-sky-600 dark:text-sky-400">
                            {e.id}
                          </td>
                          <td className="py-1.5 pr-2">
                            {e.symbol} · {e.timeframe}
                          </td>
                          <td className="max-w-[200px] truncate py-1.5 pr-2 text-slate-500">
                            {Object.entries(e.params)
                              .map(([k, v]) => `${k}=${String(v)}`)
                              .join(', ')}
                          </td>
                          <td
                            className={`py-1.5 pr-2 font-semibold ${
                              !m
                                ? 'text-rose-500'
                                : pnlPos
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-500'
                            }`}
                          >
                            {m ? `${pnlPos ? '+' : ''}${m.netPnlPct.toFixed(2)}%` : e.status}
                          </td>
                          <td className="py-1.5 pr-2 text-rose-500">
                            {m ? `-${m.maxDrawdownPct.toFixed(2)}%` : '—'}
                          </td>
                          <td className="py-1.5 pr-2">{m ? m.totalTrades : '—'}</td>
                          <td className="py-1.5 pr-2">{m ? `${m.winRatePct.toFixed(1)}%` : '—'}</td>
                          <td className="py-1.5 pr-2">
                            {m ? (m.profitFactor === null ? '∞' : m.profitFactor.toFixed(2)) : '—'}
                          </td>
                          <td className="py-1.5 pr-2">
                            {m
                              ? `${m.sharpeRatio !== null ? m.sharpeRatio.toFixed(2) : '—'} / ${
                                  m.sortinoRatio !== null ? m.sortinoRatio.toFixed(2) : '—'
                                }`
                              : '—'}
                          </td>
                          <td className="py-1.5">
                            {e.walkForward
                              ? `${e.walkForward.outOfSampleNetPnlPct >= 0 ? '+' : ''}${e.walkForward.outOfSampleNetPnlPct.toFixed(1)}%`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 ? (
                <div className="flex items-center justify-between pt-1 text-xs text-slate-500">
                  <span>
                    Страница {page} из {totalPages} (показано {pagedExperiments.length} из{' '}
                    {filteredSortedExperiments.length})
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="glass-control rounded-lg px-2.5 py-1 disabled:opacity-40"
                    >
                      Назад
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="glass-control rounded-lg px-2.5 py-1 disabled:opacity-40"
                    >
                      Далее
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Experiment Detail Drawer */}
              {loadingExpDetail ? (
                <div className="flex items-center gap-2 py-3 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Загрузка деталей эксперимента...
                </div>
              ) : selectedExpDetail ? (
                <div className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {selectedExpDetail.id} · {selectedExpDetail.symbol} {selectedExpDetail.timeframe}{' '}
                      <span className="font-mono text-[10px] font-normal text-slate-500">
                        (SHA-256: {selectedExpDetail.datasetHash})
                      </span>
                    </div>
                    <button type="button" onClick={() => setSelectedExpDetail(null)}>
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4">
                    <div>
                      Gross Profit:{' '}
                      <strong className="text-emerald-500">
                        +${selectedExpDetail.metrics?.grossProfit.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      Gross Loss:{' '}
                      <strong className="text-rose-500">
                        -${selectedExpDetail.metrics?.grossLoss.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      Recovery:{' '}
                      <strong>
                        {selectedExpDetail.metrics?.recoveryFactor === null
                          ? '∞'
                          : selectedExpDetail.metrics?.recoveryFactor.toFixed(2)}
                      </strong>
                    </div>
                    <div>
                      Сделок: <strong>{selectedExpDetail.trades.length}</strong>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* SUB-TAB 2: ANALYTICS BREAKDOWN */}
          {campaignTab === 'analytics' ? (
            <div className="glass-panel grid grid-cols-1 gap-4 rounded-2xl border p-4 lg:grid-cols-2">
              {!aiReport ? (
                <div className="col-span-full flex flex-col items-center justify-center gap-2 py-8 text-xs text-slate-500">
                  <BarChart3 className="h-7 w-7 opacity-40" />
                  <span>
                    Нажмите «AI Findings» выше, чтобы построить сводную аналитику по активам и таймфреймам.
                  </span>
                </div>
              ) : (
                <>
                  <div>
                    <h3 className="mb-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                      Доходность по активам (медиана Net PnL %)
                    </h3>
                    <div className="space-y-2">
                      {aiReport.bySymbol.map((row) => (
                        <div key={row.key} className="glass-control rounded-xl px-3 py-2 font-mono text-xs">
                          <div className="flex justify-between">
                            <strong>{row.key}</strong>
                            <span
                              className={
                                row.medianNetPnlPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }
                            >
                              {row.medianNetPnlPct >= 0 ? '+' : ''}
                              {row.medianNetPnlPct.toFixed(2)}%
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            Прибыльных: {row.profitableCount}/{row.experimentsCount} · DD -
                            {row.medianDrawdownPct.toFixed(1)}% · Лучший: {row.bestExperimentId}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h3 className="mb-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                      Доходность по таймфреймам (медиана Net PnL %)
                    </h3>
                    <div className="space-y-2">
                      {aiReport.byTimeframe.map((row) => (
                        <div key={row.key} className="glass-control rounded-xl px-3 py-2 font-mono text-xs">
                          <div className="flex justify-between">
                            <strong>{row.key}</strong>
                            <span
                              className={
                                row.medianNetPnlPct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                              }
                            >
                              {row.medianNetPnlPct >= 0 ? '+' : ''}
                              {row.medianNetPnlPct.toFixed(2)}%
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-500">
                            Прибыльных: {row.profitableCount}/{row.experimentsCount} · Сделок: ~
                            {row.medianTrades} · Лучший: {row.bestExperimentId}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* SUB-TAB 3: EVIDENCE-BASED AI FINDINGS */}
          {campaignTab === 'ai' ? (
            <div data-testid="ai-findings-panel" className="glass-panel flex flex-col gap-3 rounded-2xl border p-4 text-xs">
              {!aiReport ? (
                <div className="flex flex-col items-center justify-center gap-2 py-8 text-slate-500">
                  <Sparkles className="h-7 w-7 opacity-40" />
                  <span>Отчёт ещё не сформирован. Нажмите кнопку «AI Findings» в шапке кампании.</span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 pb-2.5 dark:border-white/10">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {aiReport.providerName}
                      </div>
                      <div className="text-[11px] text-slate-500">{aiReport.disclaimer}</div>
                    </div>
                    <div className="glass-control rounded-xl px-3 py-1.5 text-right font-mono">
                      <div className="text-[10px] text-slate-500">Качество доказательств</div>
                      <div className="font-bold text-sky-600 dark:text-sky-400">
                        {aiReport.confidence.level} ({aiReport.confidence.score}/100)
                      </div>
                    </div>
                  </div>

                  {aiReport.riskFlags.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="font-bold text-amber-600 dark:text-amber-300">
                        Выявленные риски ({aiReport.riskFlags.length})
                      </div>
                      {aiReport.riskFlags.map((rf, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2"
                        >
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                          <div>
                            <div className="font-semibold">
                              [{rf.code}] {rf.message}
                            </div>
                            {rf.experimentIds.length > 0 ? (
                              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                                Ссылки: {rf.experimentIds.join(', ')}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    <div className="glass-control rounded-xl p-3">
                      <div className="mb-1.5 font-bold text-slate-900 dark:text-white">
                        1. Наблюдаемые факты
                      </div>
                      <ul className="space-y-1.5">
                        {aiReport.observedFacts.map((c, idx) => (
                          <li key={idx}>
                            {c.statement}{' '}
                            <span className="font-mono text-[10px] text-sky-600 dark:text-sky-400">
                              [{c.experimentIds.slice(0, 5).join(', ')}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="glass-control rounded-xl p-3">
                      <div className="mb-1.5 font-bold text-slate-900 dark:text-white">
                        2. Статистические выводы
                      </div>
                      <ul className="space-y-1.5">
                        {aiReport.statisticalFindings.map((c, idx) => (
                          <li key={idx}>
                            {c.statement}{' '}
                            <span className="font-mono text-[10px] text-sky-600 dark:text-sky-400">
                              [{c.experimentIds.slice(0, 5).join(', ')}]
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="glass-control rounded-xl p-3">
                      <div className="mb-1.5 font-bold text-slate-900 dark:text-white">
                        3. Гипотезы для проверки
                      </div>
                      <ul className="list-disc space-y-1 pl-4">
                        {aiReport.hypotheses.map((h, idx) => (
                          <li key={idx}>{h}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="glass-control rounded-xl p-3">
                      <div className="mb-1.5 font-bold text-slate-900 dark:text-white">
                        4. Рекомендации и критерии оценки
                      </div>
                      <ul className="list-disc space-y-1 pl-4">
                        {aiReport.recommendations.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                      <div className="mt-2 border-t border-white/20 pt-2 font-mono text-[10px] text-slate-500">
                        {aiReport.confidence.criteria.map((cr, idx) => (
                          <div key={idx}>{cr}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* SUB-TAB 4: DIAGNOSTIC ERRORS */}
          {campaignTab === 'errors' ? (
            <div className="glass-panel rounded-2xl border p-4 text-xs">
              {activeCampaign.errors.length === 0 ? (
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" /> Ошибок выполнения в кампании нет.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeCampaign.errors.map((err, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 font-mono text-[11px]"
                    >
                      <div className="font-semibold text-rose-600 dark:text-rose-300">
                        [{err.category} · {err.code}] {err.experimentId ?? ''} — {err.message}
                      </div>
                      {err.recoveryHint ? (
                        <div className="mt-0.5 text-slate-600 dark:text-slate-300">
                          Рекомендация: {err.recoveryHint}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
