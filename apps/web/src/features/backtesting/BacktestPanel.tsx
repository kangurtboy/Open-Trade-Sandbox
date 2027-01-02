import type {
  BacktestExecutionConfig,
  MarketSpecsResponse,
  StrategyDefinitionMeta,
  SymbolInfo,
} from '@ots/shared';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Play,
  Search,
  Shuffle,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { GlassSelect } from '../../components/GlassSelect';

export type BacktestCoinMode = 'single' | 'selected' | 'random';

interface BacktestPanelProps {
  strategy: StrategyDefinitionMeta | null;
  strategies?: StrategyDefinitionMeta[];
  symbol: string;
  marketLabel: string;
  timeframe: string;
  candleLimit: number;
  config: BacktestExecutionConfig;
  marketSpecs: MarketSpecsResponse | null;
  specsLoading: boolean;
  isRunning: boolean;
  isBatchRunning?: boolean;
  error: string | null;
  hasValidationErrors: boolean;
  availableSymbols?: SymbolInfo[];
  watchlistSymbols?: string[];
  onSelectStrategy?: (strategy: StrategyDefinitionMeta) => void;
  onChangeLimit: (limit: number) => void;
  onChangeConfig: (next: BacktestExecutionConfig) => void;
  onRun: () => void;
  onRunBatch?: (mode: 'selected' | 'random', symbols: string[], randomCount: number) => void;
  onOpenCompare: () => void;
}

const TOP_LIQUID_ORDER = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'SUIUSDT',
  'LTCUSDT',
  'UNIUSDT',
  'APTUSDT',
  'ARBUSDT',
  'OPUSDT',
  'NEARUSDT',
  'ATOMUSDT',
  'FILUSDT',
  'TRXUSDT',
];

export function BacktestPanel({
  strategy,
  strategies = [],
  symbol,
  marketLabel,
  timeframe,
  candleLimit,
  config,
  marketSpecs,
  specsLoading,
  isRunning,
  isBatchRunning = false,
  error,
  hasValidationErrors,
  availableSymbols = [],
  watchlistSymbols = [],
  onSelectStrategy,
  onChangeLimit,
  onChangeConfig,
  onRun,
  onRunBatch,
  onOpenCompare,
}: BacktestPanelProps) {
  const [coinMode, setCoinMode] = useState<BacktestCoinMode>('single');
  const [selectedCoins, setSelectedCoins] = useState<string[]>([symbol]);
  const [coinSearch, setCoinSearch] = useState('');
  const [randomCount, setRandomCount] = useState<number>(10);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [specsOpen, setSpecsOpen] = useState(false);

  const usdtSymbols = useMemo(() => {
    const active = availableSymbols
      .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
      .map((s) => s.symbol);
    if (active.length === 0) {
      return Array.from(new Set([symbol, ...TOP_LIQUID_ORDER]));
    }
    const activeSet = new Set(active);
    const prioritized = TOP_LIQUID_ORDER.filter((s) => activeSet.has(s));
    const rest = active.filter((s) => !prioritized.includes(s));
    return [...prioritized, ...rest];
  }, [availableSymbols, symbol]);

  const filteredSymbols = useMemo(() => {
    const q = coinSearch.trim().toUpperCase();
    if (!q) return usdtSymbols.slice(0, 80);
    return usdtSymbols.filter((s) => s.includes(q)).slice(0, 80);
  }, [usdtSymbols, coinSearch]);

  const toggleCoin = (sym: string) => {
    setSelectedCoins((prev) => {
      if (prev.includes(sym)) return prev.filter((s) => s !== sym);
      if (prev.length >= 100) return prev;
      return [...prev, sym];
    });
  };

  const applyTopPreset = (count: number) => {
    setSelectedCoins(usdtSymbols.slice(0, Math.min(100, count)));
  };

  const applyWatchlistPreset = () => {
    const wl = watchlistSymbols.filter((s) => s.endsWith('USDT')).slice(0, 100);
    if (wl.length > 0) setSelectedCoins(wl);
  };

  const takerPct = marketSpecs ? (marketSpecs.fees.takerFeeBps / 100).toFixed(3) : '—';
  const makerPct = marketSpecs ? (marketSpecs.fees.makerFeeBps / 100).toFixed(3) : '—';
  const fundingPct =
    marketSpecs?.latestFundingRate !== null && marketSpecs?.latestFundingRate !== undefined
      ? `${(marketSpecs.latestFundingRate.rate * 100).toFixed(4)}%`
      : '—';

  const hasProRiskActive =
    (config.riskPerTradePct ?? 0) > 0 ||
    (config.atrSlMultiplier ?? 0) > 0 ||
    (config.atrTpMultiplier ?? 0) > 0 ||
    (config.cooldownBarsAfterSl ?? 0) > 0;

  const busy = isRunning || isBatchRunning;
  const canStart =
    Boolean(strategy) &&
    !busy &&
    !hasValidationErrors &&
    (coinMode !== 'selected' || selectedCoins.length > 0);

  const handlePrimaryRun = () => {
    if (coinMode === 'single') {
      onRun();
      return;
    }
    if (onRunBatch) {
      onRunBatch(
        coinMode,
        selectedCoins,
        Math.max(2, Math.min(100, Math.floor(randomCount || 10))),
      );
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden text-xs">
      {/* Scrollable Settings Area */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
        {/* Strategy Selector + Context */}
        <div className="glass-control rounded-xl p-2">
          <div className="flex items-center justify-between gap-2">
            {strategies.length > 0 && onSelectStrategy ? (
              <div className="min-w-0 flex-1">
                <GlassSelect
                  value={strategy?.id ?? ''}
                  onChange={(id) => {
                    const found = strategies.find((s) => s.id === id);
                    if (found) onSelectStrategy(found);
                  }}
                  options={strategies.map((s) => ({
                    value: s.id,
                    label: s.name,
                  }))}
                  placeholder="Выберите стратегию"
                  disabled={busy}
                  className="w-full rounded-lg font-semibold"
                />
              </div>
            ) : (
              <span className="font-semibold text-slate-900 dark:text-white">
                {strategy?.name ?? 'Выберите стратегию'}
              </span>
            )}
            <span className="shrink-0 font-mono text-[10px] text-slate-500">{timeframe}</span>
          </div>
          <div className="mt-1 px-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            {coinMode === 'single'
              ? `${symbol} · ${marketLabel}`
              : coinMode === 'selected'
                ? `Выбрано: ${selectedCoins.length} / 100 · ${marketLabel}`
                : `Случайные: ${randomCount} монет · ${marketLabel}`}
          </div>
        </div>

        {/* Coin Scope Switcher: Current | Selected | Random */}
        <div>
          <div
            className="glass-control grid grid-cols-3 rounded-xl p-0.5 text-[11px]"
            role="tablist"
            aria-label="Режим выбора монет для бэктеста"
          >
            <button
              type="button"
              role="tab"
              aria-selected={coinMode === 'single'}
              data-testid="bt-mode-single"
              onClick={() => setCoinMode('single')}
              className={`rounded-lg px-1.5 py-1 font-medium transition-all ${
                coinMode === 'single'
                  ? 'glass-active-pill'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              Текущая
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={coinMode === 'selected'}
              data-testid="bt-mode-selected"
              onClick={() => setCoinMode('selected')}
              className={`rounded-lg px-1.5 py-1 font-medium transition-all ${
                coinMode === 'selected'
                  ? 'glass-active-pill'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              Выбрать
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={coinMode === 'random'}
              data-testid="bt-mode-random"
              onClick={() => setCoinMode('random')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 py-1 font-medium transition-all ${
                coinMode === 'random'
                  ? 'glass-active-pill'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Shuffle className="h-3 w-3 shrink-0" />
              <span>Случайные</span>
            </button>
          </div>

          {/* Selected Coins Picker */}
          {coinMode === 'selected' ? (
            <div className="mt-2 space-y-2 rounded-xl border border-slate-900/10 bg-white/35 p-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => applyTopPreset(10)}
                  className="glass-control rounded-lg px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                >
                  Топ-10
                </button>
                <button
                  type="button"
                  onClick={() => applyTopPreset(20)}
                  className="glass-control rounded-lg px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-slate-200"
                >
                  Топ-20
                </button>
                {watchlistSymbols.length > 0 ? (
                  <button
                    type="button"
                    onClick={applyWatchlistPreset}
                    className="glass-control rounded-lg px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                  >
                    Избранные ({watchlistSymbols.length})
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSelectedCoins([])}
                  className="ml-auto text-[10px] text-rose-500 hover:underline"
                >
                  Сброс
                </button>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={coinSearch}
                  onChange={(e) => setCoinSearch(e.target.value)}
                  placeholder="Поиск монеты (BTC, ETH, SOL…)"
                  className="glass-control w-full rounded-lg py-1 pl-6 pr-2 text-[11px] text-slate-900 outline-none dark:text-white"
                />
              </div>

              <div className="max-h-28 overflow-y-auto pr-0.5">
                <div className="grid grid-cols-2 gap-1">
                  {filteredSymbols.map((sym) => {
                    const checked = selectedCoins.includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => toggleCoin(sym)}
                        className={`flex items-center justify-between rounded-lg border px-2 py-1 font-mono text-[10px] transition-colors ${
                          checked
                            ? 'border-sky-500/50 bg-sky-500/15 font-semibold text-sky-700 dark:text-sky-200'
                            : 'border-slate-900/10 bg-white/40 text-slate-700 hover:bg-white/70 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{sym.replace(/USDT$/, '')}</span>
                        {checked ? <Check className="h-3 w-3 shrink-0" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                Выбрано: <span className="font-mono font-semibold">{selectedCoins.length}</span> (макс. 100)
              </div>
            </div>
          ) : null}

          {/* Random Coins Count Picker */}
          {coinMode === 'random' ? (
            <div className="mt-2 space-y-2 rounded-xl border border-slate-900/10 bg-white/35 p-2 dark:border-white/10 dark:bg-white/[0.03]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Количество монет (2–100)
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  Пул: {usdtSymbols.length}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[10, 25, 50, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`bt-random-preset-${preset}`}
                    onClick={() => setRandomCount(preset)}
                    className={`rounded-lg py-1 font-mono text-[11px] font-semibold transition-all ${
                      randomCount === preset
                        ? 'glass-active-pill'
                        : 'glass-control text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={2}
                max={100}
                step={1}
                data-testid="bt-random-count-input"
                value={randomCount}
                onChange={(e) =>
                  setRandomCount(
                    Math.max(2, Math.min(100, Math.floor(Number(e.target.value) || 2))),
                  )
                }
                className="glass-control w-full rounded-lg px-2.5 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
          ) : null}
        </div>

        {/* Core Parameters: clean 2x2 grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label
              htmlFor="bt-capital"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Депозит ($)
            </label>
            <input
              id="bt-capital"
              type="number"
              min={10}
              max={10000000}
              step={10}
              value={config.initialCapital}
              onChange={(e) =>
                onChangeConfig({ ...config, initialCapital: Math.max(1, Number(e.target.value)) })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-leverage"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Плечо (x)
            </label>
            <input
              id="bt-leverage"
              type="number"
              min={1}
              max={20}
              step={1}
              value={config.leverage}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  leverage: Math.min(20, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-pos-size"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Позиция (%)
            </label>
            <input
              id="bt-pos-size"
              type="number"
              min={1}
              max={100}
              step={5}
              value={config.positionSizePct}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  positionSizePct: Math.min(100, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-candles"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Глубина (свечей)
            </label>
            <GlassSelect
              id="bt-candles"
              value={String(candleLimit)}
              onChange={(v) => onChangeLimit(Number(v))}
              options={[
                { value: '150', label: '150' },
                { value: '300', label: '300' },
                { value: '500', label: '500' },
                { value: '1000', label: '1000' },
                { value: '2000', label: '2000 (Pro)' },
                { value: '3000', label: '3000 (Pro)' },
                { value: '5000', label: '5000 (Макс.)' },
              ]}
              className="w-full rounded-lg font-mono"
            />
          </div>
        </div>

        {/* SL / TP / Trailing Stop */}
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5">
            <div className="space-y-0.5">
              <label
                htmlFor="bt-sl"
                className="text-[10px] font-medium text-rose-600 dark:text-rose-400"
                title="Stop Loss в % от цены входа (0 = выкл)"
              >
                SL (%)
              </label>
              <input
                id="bt-sl"
                type="number"
                min={0}
                max={50}
                step={0.5}
                value={config.stopLossPct ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    stopLossPct: Math.max(0, Math.min(50, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <div className="space-y-0.5">
              <label
                htmlFor="bt-tp"
                className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
                title="Take Profit в % от цены входа (0 = выкл)"
              >
                TP (%)
              </label>
              <input
                id="bt-tp"
                type="number"
                min={0}
                max={200}
                step={0.5}
                value={config.takeProfitPct ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    takeProfitPct: Math.max(0, Math.min(200, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <div className="space-y-0.5">
              <label
                htmlFor="bt-trail"
                className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
                title="Trailing Stop в % от максимума цены (0 = выкл)"
              >
                Trail (%)
              </label>
              <input
                id="bt-trail"
                type="number"
                min={0}
                max={50}
                step={0.5}
                value={config.trailingStopPct ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    trailingStopPct: Math.max(0, Math.min(50, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
          </div>

          {(config.trailingStopPct ?? 0) > 0 ? (
            <div className="space-y-0.5">
              <label
                htmlFor="bt-trail-act"
                className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
              >
                Активация Trailing (% прибыли от входа)
              </label>
              <input
                id="bt-trail-act"
                type="number"
                min={0}
                max={200}
                step={0.5}
                value={config.trailingActivationPct ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    trailingActivationPct: Math.max(0, Math.min(200, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
          ) : null}

          {(config.stopLossPct ?? 0) > 0 || (config.takeProfitPct ?? 0) > 0 ? (
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              При {config.leverage}x:
              {(config.stopLossPct ?? 0) > 0
                ? ` SL ≈ -${((config.stopLossPct ?? 0) * config.leverage).toFixed(0)}%`
                : ''}
              {(config.takeProfitPct ?? 0) > 0
                ? ` · TP ≈ +${((config.takeProfitPct ?? 0) * config.leverage).toFixed(0)}% маржи`
                : ''}
            </div>
          ) : null}

          {(config.stopLossPct ?? 0) > 0 ||
          (config.takeProfitPct ?? 0) > 0 ||
          (config.atrSlMultiplier ?? 0) > 0 ||
          (config.atrTpMultiplier ?? 0) > 0 ||
          (config.trailingStopPct ?? 0) > 0 ? (
            <label
              className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-900/10 bg-white/35 px-2 py-1 dark:border-white/10 dark:bg-white/[0.03]"
              title="Позиция не закрывается и не переворачивается по обратному сигналу стратегии — ждёт SL, TP или Trailing Stop"
            >
              <span className="text-[10px] font-medium text-slate-700 dark:text-slate-300">
                Ждать SL / TP (без реверса по сигналу)
              </span>
              <input
                type="checkbox"
                data-testid="bt-hold-sl-tp-checkbox"
                checked={Boolean(config.holdUntilSlTp)}
                onChange={(e) =>
                  onChangeConfig({ ...config, holdUntilSlTp: e.target.checked })
                }
                className="h-3.5 w-3.5 accent-slate-700 dark:accent-slate-300"
              />
            </label>
          ) : null}
        </div>

        {/* Collapsible Advanced Risk & Execution (Pro ATR, Cooldown, Max DD, Slippage, Funding) */}
        <div className="rounded-xl border border-slate-900/10 bg-white/35 dark:border-white/10 dark:bg-white/[0.03]">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            data-testid="bt-advanced-toggle"
            className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 dark:text-slate-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="h-3 w-3 text-slate-400" />
              <span>Риск и исполнение</span>
              <span className="font-mono text-[9px] text-slate-400">
                DD {config.riskLimits.maxDrawdownPct}% · {config.slippageBps}bp
                {hasProRiskActive ? ' · Pro' : ''}
              </span>
            </span>
            {advancedOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            )}
          </button>

          {advancedOpen ? (
            <div className="space-y-2 border-t border-slate-900/10 p-2.5 dark:border-white/10">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <label htmlFor="bt-max-dd" className="text-[10px] text-slate-500">
                    Стоп по просадке (%)
                  </label>
                  <input
                    id="bt-max-dd"
                    type="number"
                    min={5}
                    max={100}
                    step={5}
                    value={config.riskLimits.maxDrawdownPct}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        riskLimits: {
                          ...config.riskLimits,
                          maxDrawdownPct: Math.min(100, Math.max(5, Number(e.target.value))),
                        },
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <label htmlFor="bt-slippage" className="text-[10px] text-slate-500">
                    Проскальз. (bps)
                  </label>
                  <input
                    id="bt-slippage"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={config.slippageBps}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        slippageBps: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <div className="space-y-0.5">
                  <label htmlFor="bt-risk-pct" className="text-[10px] text-slate-500" title="Риск % от депозита на 1 сделку до SL">
                    Риск %
                  </label>
                  <input
                    id="bt-risk-pct"
                    type="number"
                    min={0}
                    max={25}
                    step={0.5}
                    value={config.riskPerTradePct ?? 0}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        riskPerTradePct: Math.max(0, Math.min(25, Number(e.target.value))),
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <label htmlFor="bt-atr-sl" className="text-[10px] text-slate-500" title="Динамический SL = k × ATR(14)">
                    ATR SL
                  </label>
                  <input
                    id="bt-atr-sl"
                    type="number"
                    min={0}
                    max={20}
                    step={0.5}
                    value={config.atrSlMultiplier ?? 0}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        atrSlMultiplier: Math.max(0, Math.min(20, Number(e.target.value))),
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <label htmlFor="bt-atr-tp" className="text-[10px] text-slate-500" title="Динамический TP = k × ATR(14)">
                    ATR TP
                  </label>
                  <input
                    id="bt-atr-tp"
                    type="number"
                    min={0}
                    max={40}
                    step={0.5}
                    value={config.atrTpMultiplier ?? 0}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        atrTpMultiplier: Math.max(0, Math.min(40, Number(e.target.value))),
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <label htmlFor="bt-cooldown" className="text-[10px] text-slate-500" title="Пауза в свечах после SL">
                    Cooldown
                  </label>
                  <input
                    id="bt-cooldown"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={config.cooldownBarsAfterSl ?? 0}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        cooldownBarsAfterSl: Math.max(
                          0,
                          Math.min(100, Math.floor(Number(e.target.value))),
                        ),
                      })
                    }
                    className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-slate-700 dark:text-slate-300">
                  Реальный фандинг биржи
                </span>
                <input
                  type="checkbox"
                  checked={config.useExchangeFunding}
                  onChange={(e) =>
                    onChangeConfig({ ...config, useExchangeFunding: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-slate-700 dark:accent-slate-300"
                />
              </label>
            </div>
          ) : null}
        </div>

        {/* Collapsible 1-line Exchange Fees & Specs Summary */}
        <div className="rounded-xl border border-slate-900/10 bg-white/35 dark:border-white/10 dark:bg-white/[0.03]">
          <button
            type="button"
            onClick={() => setSpecsOpen((v) => !v)}
            className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[10px] text-slate-500 dark:text-slate-400"
          >
            <span className="truncate font-mono">
              {specsLoading
                ? 'Загрузка комиссий…'
                : `Комиссии ${makerPct}% / ${takerPct}% · Фанд. ${fundingPct}`}
            </span>
            {specsOpen ? (
              <ChevronDown className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0" />
            )}
          </button>
          {specsOpen && marketSpecs ? (
            <div className="space-y-1 border-t border-slate-900/10 px-2.5 py-2 font-mono text-[10px] text-slate-500 dark:border-white/10 dark:text-slate-400">
              <div className="flex justify-between">
                <span>Мин. лот / Шаг</span>
                <span className="text-slate-800 dark:text-slate-200">
                  {marketSpecs.minQty} / {marketSpecs.stepSize}
                </span>
              </div>
              <div className="text-[9px] text-slate-400">{marketSpecs.fees.source}</div>
            </div>
          ) : null}
        </div>

        {error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-600 dark:text-rose-300">
            {error}
          </div>
        ) : null}
      </div>

      {/* Pinned Bottom Action Bar (always visible without scrolling) */}
      <div className="shrink-0 space-y-1.5 border-t border-white/40 p-2.5 dark:border-white/10">
        <button
          type="button"
          onClick={handlePrimaryRun}
          disabled={!canStart}
          data-testid="run-backtest-btn"
          className="glass-active-pill inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
        >
          {busy ? (
            <>
              <FlaskConical className="h-3.5 w-3.5 animate-pulse" />
              <span>{isBatchRunning ? 'Идёт мульти-тест…' : 'Выполняется тест…'}</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" />
              <span>
                {coinMode === 'single'
                  ? `Запустить тест (${symbol})`
                  : coinMode === 'selected'
                    ? `Тестировать ${selectedCoins.length} монет`
                    : `Тестировать ${randomCount} случ. монет`}
              </span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenCompare}
          data-testid="open-compare-modal-btn"
          className="glass-control inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300"
        >
          <BarChart3 className="h-3 w-3" />
          <span>Сравнить стратегии / Sweep</span>
        </button>
      </div>
    </div>
  );
}
