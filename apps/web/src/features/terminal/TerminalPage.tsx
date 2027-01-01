import {
  TIMEFRAME_MS,
  type BacktestExecutionConfig,
  type BacktestResponse,
  type BacktestTrade,
  type BatchBacktestJobState,
  type Candle,
  type MarketId,
  type MarketInfo,
  type MarketSpecsResponse,
  type PaperStateResponse,
  type PaperStopBehavior,
  type StrategyDefinitionMeta,
  type StrategyIntent,
  type StrategyLifecycleState,
  type StrategyOverlaySeries,
  type StrategyPriceLine,
  type StrategyValidationError,
  type SymbolInfo,
  type Timeframe,
} from '@ots/shared';
import {
  Activity,
  AlertCircle,
  BarChart2,
  FlaskConical,
  RefreshCw,
  Star,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cancelBatchBacktestApi,
  fetchBatchBacktestApi,
  fetchMarketSpecs,
  retryFailedBatchBacktestApi,
  runBacktestApi,
  startBatchBacktestApi,
} from '../../services/api/backtestApi';
import { subscribeLiveKlines } from '../../services/api/liveStream';
import {
  ensureBackendCandlesWarmed,
  fetchCandles,
  fetchMarkets,
  fetchSymbols,
} from '../../services/api/marketApi';
import {
  clearPaperHistoryApi,
  closePaperPositionApi,
  fetchPaperState,
  pausePaperSessionApi,
  resetPaperAccountApi,
  resumePaperSessionApi,
  startPaperSessionApi,
  stopPaperSessionApi,
  tickPaperSessionApi,
} from '../../services/api/paperApi';
import {
  evaluateStrategy,
  fetchStrategies,
  validateStrategyParams,
} from '../../services/api/strategyApi';
import {
  getCachedCandles,
  loadWatchlist,
  saveCachedCandles,
  saveWatchlist,
} from '../../storage/indexedDbCache';
import {
  DEFAULT_EXECUTION_CONFIG,
  loadActiveSessionUi,
  loadHorizontalLevels,
  loadPreferences,
  loadPriceAlerts,
  loadWorkspaceLayout,
  saveActiveSessionUi,
  saveHorizontalLevels,
  savePreferences,
  savePriceAlerts,
  saveWorkspaceLayout,
  type PriceAlert,
  type WorkspaceLayout,
} from '../../storage/localSettings';
import { AiAssistantModal } from '../ai-assistant/AiAssistantModal';
import { AlertsModal } from '../alerts/AlertsModal';
import { BacktestCompareModal } from '../backtesting/BacktestCompareModal';
import { BacktestPanel } from '../backtesting/BacktestPanel';
import { BacktestReportPanel } from '../backtesting/BacktestReportPanel';
import { BatchBacktestReportPanel } from '../backtesting/BatchBacktestReportPanel';
import { PaperMonitorPanel } from '../paper-trading/PaperMonitorPanel';
import { PaperTradingPanel } from '../paper-trading/PaperTradingPanel';
import { SecurityConnectionsModal } from '../security/SecurityConnectionsModal';
import { StrategyPanel } from '../strategies/StrategyPanel';
import { StrategyPickerModal } from '../strategies/StrategyPickerModal';
import { StrategyLabModal } from '../strategy-lab/StrategyLabModal';
import { WatchlistPanel } from '../watchlist/WatchlistPanel';
import { CandlestickChart } from './components/CandlestickChart';
import { ChartSettingsModal } from './components/ChartSettingsModal';
import { ChartToolbar } from './components/ChartToolbar';
import { MarketSelector } from './components/MarketSelector';
import { SecondaryChartPane } from './components/SecondaryChartPane';
import { TerminalHeader } from './components/TerminalHeader';
import { computeIndicatorOverlays, type IndicatorId } from './indicators';
import type {
  ChartSettings,
  ConnectionStatus,
  DrawingTool,
  HorizontalLevel,
  ResolvedTheme,
  TerminalPreferences,
  WatchlistItem,
} from './types';

const FALLBACK_MARKETS: MarketInfo[] = [
  {
    id: 'binance-futures',
    exchange: 'binance',
    name: 'Binance USDT-M Futures',
    marketType: 'futures',
    contractType: 'linear-perpetual',
    supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    defaultSymbol: 'BTCUSDT',
    status: 'active',
  },
  {
    id: 'bybit-futures',
    exchange: 'bybit',
    name: 'Bybit Linear Futures',
    marketType: 'futures',
    contractType: 'linear-perpetual',
    supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    defaultSymbol: 'BTCUSDT',
    status: 'active',
  },
];

function getPollingIntervalMs(timeframe: Timeframe): number {
  const tfMs = TIMEFRAME_MS[timeframe];
  if (tfMs <= 60_000) return 5_000;
  if (tfMs <= 5 * 60_000) return 10_000;
  if (tfMs <= 15 * 60_000) return 15_000;
  return 30_000;
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function tradesToChartIntents(report: BacktestResponse): StrategyIntent[] {
  const result: StrategyIntent[] = [];
  for (const t of report.trades) {
    result.push({
      id: `${t.id}-in`,
      strategyId: report.snapshot.strategyId,
      strategyVersion: report.snapshot.strategyVersion,
      side: t.side,
      action: t.side === 'LONG' ? 'ENTER_LONG' : 'ENTER_SHORT',
      candleTime: t.entryTime,
      price: t.entryPrice,
      reason: t.entryReason,
    });
    result.push({
      id: `${t.id}-out`,
      strategyId: report.snapshot.strategyId,
      strategyVersion: report.snapshot.strategyVersion,
      side: t.side,
      action: t.side === 'LONG' ? 'EXIT_LONG' : 'EXIT_SHORT',
      candleTime: t.exitTime,
      price: t.exitPrice,
      reason: `${t.exitReason} (${t.netPnl >= 0 ? '+' : ''}$${t.netPnl.toFixed(2)})`,
    });
  }
  return result;
}

export function TerminalPage() {
  const [prefs, setPrefs] = useState<TerminalPreferences>(() => loadPreferences());
  const [initialSessionUi] = useState(() => loadActiveSessionUi());
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());
  const [markets, setMarkets] = useState<MarketInfo[]>(FALLBACK_MARKETS);
  const [symbolsByMarket, setSymbolsByMarket] = useState<Record<string, SymbolInfo[]>>({});
  const [symbolsLoading, setSymbolsLoading] = useState(false);
  const [symbolsError, setSymbolsError] = useState<string | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [isLoadingMoreHistory, setIsLoadingMoreHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const isLoadingMoreHistoryRef = useRef(false);
  const earliestCandleTimeRef = useRef<number | null>(null);
  earliestCandleTimeRef.current = candles.length > 0 ? candles[0]!.time : null;
  const [status, setStatus] = useState<ConnectionStatus>('loading');
  const [isWsLive, setIsWsLive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [isWatchlistOpen, setIsWatchlistOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [sidebarTab, setSidebarTab] = useState<'watchlist' | 'strategies' | 'backtest' | 'paper'>(
    () => initialSessionUi?.sidebarTab ?? 'watchlist',
  );
  const [isMarketSelectorOpen, setIsMarketSelectorOpen] = useState(false);
  const [selectorMarket, setSelectorMarket] = useState<MarketId>(prefs.market);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Strategy Library state (persisted across reloads until user stops/changes)
  const [strategies, setStrategies] = useState<StrategyDefinitionMeta[]>([]);
  const [selectedStrategyId, setSelectedStrategyId] = useState<string | null>(
    () => initialSessionUi?.selectedStrategyId ?? null,
  );
  const [strategyParams, setStrategyParams] = useState<Record<string, number | string | boolean>>(
    () => initialSessionUi?.strategyParams ?? {},
  );
  const [strategyLifecycle, setStrategyLifecycle] = useState<StrategyLifecycleState>(
    () => initialSessionUi?.strategyLifecycle ?? 'draft',
  );
  const [strategyValidationErrors, setStrategyValidationErrors] = useState<
    StrategyValidationError[]
  >([]);
  const [strategyIntents, setStrategyIntents] = useState<StrategyIntent[]>(() =>
    initialSessionUi?.backtestReport ? tradesToChartIntents(initialSessionUi.backtestReport) : [],
  );
  const [strategyOverlays, setStrategyOverlays] = useState<StrategyOverlaySeries[]>(
    () => initialSessionUi?.backtestReport?.overlays ?? [],
  );
  const [strategyPriceLines, setStrategyPriceLines] = useState<StrategyPriceLine[]>(
    () => initialSessionUi?.backtestReport?.priceLines ?? [],
  );
  const [strategyVisualContext, setStrategyVisualContext] = useState<{
    market: MarketId;
    symbol: string;
    timeframe: Timeframe;
  } | null>(() =>
    initialSessionUi?.backtestReport
      ? {
          market: initialSessionUi.backtestReport.snapshot.market,
          symbol: initialSessionUi.backtestReport.snapshot.symbol,
          timeframe: initialSessionUi.backtestReport.snapshot.timeframe,
        }
      : null,
  );
  const [showStrategyOnChart, setShowStrategyOnChart] = useState<boolean>(
    () => initialSessionUi?.showStrategyOnChart ?? true,
  );
  const [isEvaluatingStrategy, setIsEvaluatingStrategy] = useState(false);
  const [strategyEvalError, setStrategyEvalError] = useState<string | null>(null);
  const [isStrategyPickerOpen, setIsStrategyPickerOpen] = useState(false);

  // Backtesting state (persisted across reloads until user explicitly closes report)
  const [backtestLimit, setBacktestLimit] = useState<number>(
    () => initialSessionUi?.backtestLimit ?? 300,
  );
  const [backtestConfig, setBacktestConfig] = useState<BacktestExecutionConfig>(
    () => initialSessionUi?.backtestConfig ?? DEFAULT_EXECUTION_CONFIG,
  );
  const [marketSpecs, setMarketSpecs] = useState<MarketSpecsResponse | null>(null);
  const [specsLoading, setSpecsLoading] = useState(false);
  const [backtestReport, setBacktestReport] = useState<BacktestResponse | null>(
    () => initialSessionUi?.backtestReport ?? null,
  );
  const [isBacktestRunning, setIsBacktestRunning] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [batchJob, setBatchJob] = useState<BatchBacktestJobState | null>(null);
  const [isBatchStarting, setIsBatchStarting] = useState(false);
  const [focusTradeRange, setFocusTradeRange] = useState<{
    entryTime: number;
    exitTime: number;
    seq: number;
  } | null>(null);

  // Paper Trading DEMO state (persisted both on server disk & client UI)
  const [paperState, setPaperState] = useState<PaperStateResponse | null>(null);
  const [paperStopBehavior, setPaperStopBehavior] = useState<PaperStopBehavior>(
    () => initialSessionUi?.paperStopBehavior ?? 'CLOSE_POSITIONS',
  );
  const [isPaperBusy, setIsPaperBusy] = useState(false);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [showPaperMonitor, setShowPaperMonitor] = useState<boolean>(
    () => initialSessionUi?.showPaperMonitor ?? false,
  );
  const [bottomDrawerTab, setBottomDrawerTab] = useState<'backtest' | 'batch' | 'paper'>('backtest');
  const [bottomDrawerHeight, setBottomDrawerHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('ots.bottomDrawerHeight'));
      if (Number.isFinite(saved) && saved >= 140 && saved <= 700) return saved;
    } catch {
      // Ignore storage errors
    }
    return 280;
  });

  // Advanced Terminal state (Phase 5): indicators, split-chart workspace, alerts, compare/sweep modal
  const [workspace, setWorkspace] = useState<WorkspaceLayout>(() => loadWorkspaceLayout());
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => loadPriceAlerts());
  const [triggeredToast, setTriggeredToast] = useState<string | null>(null);
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const [isCompareOpen, setIsCompareOpen] = useState(false);
  const [isStrategyLabOpen, setIsStrategyLabOpen] = useState(false);
  const [labInitialDraft, setLabInitialDraft] = useState<{
    name: string;
    summary: string;
    code: string;
  } | null>(null);
  const [isAiAssistantOpen, setIsAiAssistantOpen] = useState(false);
  const [aiInitialTab, setAiInitialTab] = useState<'explain' | 'backtest' | 'draft'>('explain');
  const [isSecurityOpen, setIsSecurityOpen] = useState(false);
  const [killSwitchEngaged, setKillSwitchEngaged] = useState(false);

  const [activeTool, setActiveTool] = useState<DrawingTool>('pointer');
  const [measureSummary, setMeasureSummary] = useState<string | null>(null);
  const [horizontalLevels, setHorizontalLevels] = useState<HorizontalLevel[]>(() =>
    loadHorizontalLevels(prefs.market, prefs.symbol),
  );
  const [fitTrigger, setFitTrigger] = useState(0);

  const terminalRootRef = useRef<HTMLDivElement>(null);
  const candlesLengthRef = useRef(0);
  candlesLengthRef.current = candles.length;
  const isFetchingCandlesRef = useRef(false);
  const consecutiveBgFailuresRef = useRef(0);
  const isWsLiveRef = useRef(false);
  isWsLiveRef.current = isWsLive;
  const requestedMarketsRef = useRef<Set<MarketId>>(new Set());

  const resolvedTheme: ResolvedTheme =
    prefs.chartSettings.theme === 'system' ? systemTheme : prefs.chartSettings.theme;

  // Track OS theme changes dynamically
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemTheme(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Apply dark/light class to document root
  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    savePreferences(prefs);
  }, [prefs, resolvedTheme]);

  // Listen to browser online/offline events
  useEffect(() => {
    const onOnline = () => setIsBrowserOnline(true);
    const onOffline = () => {
      setIsBrowserOnline(false);
      setStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Listen to fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Auto-collapse watchlist drawer when viewport transitions to mobile width
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1024) {
        setIsWatchlistOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load watchlist, markets, and strategies catalog on mount
  useEffect(() => {
    void loadWatchlist().then(setWatchlist);

    const controller = new AbortController();
    void fetchMarkets(controller.signal)
      .then((res) => {
        if (res.markets.length > 0) setMarkets(res.markets);
      })
      .catch(() => {
        // Keep fallback markets list
      });

    void fetchStrategies(controller.signal)
      .then((res) => {
        setStrategies(res.strategies);
        const savedId = initialSessionUi?.selectedStrategyId;
        const matched = savedId ? res.strategies.find((s) => s.id === savedId) : undefined;
        if (matched) {
          // Restore saved strategy & params without wiping user's active configuration
          const merged: Record<string, number | string | boolean> = {};
          for (const field of matched.paramsSchema) {
            merged[field.key] = initialSessionUi?.strategyParams?.[field.key] ?? field.defaultValue;
          }
          setStrategyParams(merged);
          return;
        }
        const first = res.strategies[0];
        if (first) {
          setSelectedStrategyId(first.id);
          const defaults: Record<string, number | string | boolean> = {};
          for (const field of first.paramsSchema) {
            defaults[field.key] = field.defaultValue;
          }
          setStrategyParams(defaults);
          setStrategyLifecycle('validated');
        }
      })
      .catch(() => {
        // Non-fatal if strategy catalog temporarily unavailable
      });

    void fetchPaperState(controller.signal)
      .then((res) => {
        if (!res?.account) return;
        setPaperState(res);
        if (res.session?.status === 'running' || res.session?.status === 'paused') {
          setShowPaperMonitor(true);
        }
      })
      .catch(() => {
        // Non-fatal if paper state temporarily unavailable
      });

    return () => controller.abort();
  }, [initialSessionUi]);

  // Load symbols for active market, selector market, and any market in watchlist
  const ensureSymbolsLoaded = useCallback((market: MarketId) => {
    if (requestedMarketsRef.current.has(market)) return;
    requestedMarketsRef.current.add(market);
    setSymbolsLoading(true);
    setSymbolsError(null);
    void fetchSymbols(market)
      .then((res) => {
        setSymbolsByMarket((prev) => ({ ...prev, [market]: res.symbols }));
      })
      .catch((err: unknown) => {
        requestedMarketsRef.current.delete(market);
        setSymbolsError(err instanceof Error ? err.message : 'Не удалось загрузить пары');
      })
      .finally(() => setSymbolsLoading(false));
  }, []);

  // Defer background symbol list download by 900ms so initial candlestick chart load gets 100% network priority
  useEffect(() => {
    const timer = window.setTimeout(() => {
      ensureSymbolsLoaded(prefs.market);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [prefs.market, ensureSymbolsLoaded]);

  useEffect(() => {
    if (isMarketSelectorOpen) {
      ensureSymbolsLoaded(selectorMarket);
    }
  }, [isMarketSelectorOpen, selectorMarket, ensureSymbolsLoaded]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const item of watchlist) {
        ensureSymbolsLoaded(item.market);
      }
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [watchlist, ensureSymbolsLoaded]);

  // Return to pointer tool on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isMarketSelectorOpen && !isSettingsOpen) {
        setActiveTool('pointer');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMarketSelectorOpen, isSettingsOpen]);

  // Load saved horizontal levels when switching market/symbol
  useEffect(() => {
    setHorizontalLevels(loadHorizontalLevels(prefs.market, prefs.symbol));
    setMeasureSummary(null);
  }, [prefs.market, prefs.symbol]);

  // Persist active Strategy, Backtest report, and DEMO UI state across browser reloads until user explicitly stops/closes
  useEffect(() => {
    saveActiveSessionUi({
      sidebarTab,
      selectedStrategyId,
      strategyParams,
      strategyLifecycle,
      showStrategyOnChart,
      backtestLimit,
      backtestConfig,
      backtestReport,
      paperStopBehavior,
      showPaperMonitor,
    });
  }, [
    sidebarTab,
    selectedStrategyId,
    strategyParams,
    strategyLifecycle,
    showStrategyOnChart,
    backtestLimit,
    backtestConfig,
    backtestReport,
    paperStopBehavior,
    showPaperMonitor,
  ]);

  // Fetch candles with in-flight mutex, incremental delta merge (limit=5 on background sync), and zero error-banner spam
  const loadCandles = useCallback(
    async (opts?: { isBackground?: boolean; signal?: AbortSignal }) => {
      const isBg = opts?.isBackground ?? false;

      if (!isBrowserOnline) {
        setStatus('offline');
        return;
      }

      // Never stack overlapping background requests!
      if (isBg && isFetchingCandlesRef.current) {
        return;
      }

      if (!isBg && candlesLengthRef.current === 0) {
        setStatus('loading');
      }

      isFetchingCandlesRef.current = true;
      try {
        const fetchLimit = isBg && candlesLengthRef.current >= 30 ? 5 : 300;
        const res = await fetchCandles({
          market: prefs.market,
          symbol: prefs.symbol,
          timeframe: prefs.timeframe,
          limit: fetchLimit,
          signal: opts?.signal,
        });

        consecutiveBgFailuresRef.current = 0;

        setCandles((prev) => {
          if (!isBg || prev.length < 30 || fetchLimit >= 100) {
            void saveCachedCandles(prefs.market, prefs.symbol, prefs.timeframe, res.candles);
            return res.candles;
          }
          // Merge incremental 5-candle delta smoothly for 60fps series.update()
          const byTime = new Map<number, Candle>();
          for (const c of prev) byTime.set(c.time, c);
          for (const c of res.candles) byTime.set(c.time, c);
          const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
          const trimmed = merged.length > 10_000 ? merged.slice(merged.length - 10_000) : merged;
          void saveCachedCandles(prefs.market, prefs.symbol, prefs.timeframe, trimmed.slice(-500));
          return trimmed;
        });

        setLastUpdatedAt(Date.now());
        setErrorMessage(null);
        setStatus('online');

        if (!isBg) {
          setFitTrigger((n) => n + 1);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const msg = err instanceof Error ? err.message : 'Ошибка загрузки свечей';

        if (!isBg || candlesLengthRef.current === 0) {
          setErrorMessage(msg);
          setStatus(candlesLengthRef.current > 0 ? 'stale' : 'error');
        } else {
          // On background refreshes, stay calm — never flash annoying timeout banners unless 3+ consecutive polls fail while WS is offline!
          consecutiveBgFailuresRef.current += 1;
          if (!isWsLiveRef.current && consecutiveBgFailuresRef.current >= 3) {
            setStatus('stale');
          }
        }
      } finally {
        isFetchingCandlesRef.current = false;
      }
    },
    [prefs.market, prefs.symbol, prefs.timeframe, isBrowserOnline],
  );

  const handleLoadMoreHistory = useCallback(() => {
    if (!isBrowserOnline || isLoadingMoreHistoryRef.current) return;
    const earliestTime = earliestCandleTimeRef.current;
    if (!earliestTime) return;

    const targetMarket = prefs.market;
    const targetSymbol = prefs.symbol;
    const targetTimeframe = prefs.timeframe;

    isLoadingMoreHistoryRef.current = true;
    setIsLoadingMoreHistory(true);

    void fetchCandles({
      market: targetMarket,
      symbol: targetSymbol,
      timeframe: targetTimeframe,
      limit: 500,
      endTimeMs: earliestTime * 1000 - 1,
    })
      .then((res) => {
        // Ignore stale response if user switched symbol/timeframe mid-flight
        if (
          earliestCandleTimeRef.current === null ||
          res.symbol !== targetSymbol ||
          res.timeframe !== targetTimeframe
        ) {
          return;
        }
        const older = res.candles.filter((c) => c.time < earliestTime);
        if (older.length === 0) {
          setHasMoreHistory(false);
          return;
        }

        setCandles((prev) => {
          const byTime = new Map<number, Candle>();
          for (const c of older) byTime.set(c.time, c);
          for (const c of prev) byTime.set(c.time, c);
          const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
          if (merged.length >= 10_000) {
            setHasMoreHistory(false);
          }
          return merged.length > 10_000 ? merged.slice(merged.length - 10_000) : merged;
        });
      })
      .catch(() => {
        // Non-fatal: user can drag left again to retry
      })
      .finally(() => {
        isLoadingMoreHistoryRef.current = false;
        setIsLoadingMoreHistory(false);
      });
  }, [isBrowserOnline, prefs.market, prefs.symbol, prefs.timeframe]);

  // Hydrate from IndexedDB cache, fetch history once, subscribe to LIVE WebSocket stream, and run gentle fallback sync
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    consecutiveBgFailuresRef.current = 0;
    candlesLengthRef.current = 0;
    isLoadingMoreHistoryRef.current = false;

    setCandles([]);
    setIsLoadingMoreHistory(false);
    setHasMoreHistory(true);
    setIsWsLive(false);
    setErrorMessage(null);
    setStatus(isBrowserOnline ? 'loading' : 'offline');

    void getCachedCandles(prefs.market, prefs.symbol, prefs.timeframe).then((cached) => {
      if (cancelled) return;
      if (cached && cached.candles.length >= 10) {
        candlesLengthRef.current = cached.candles.length;
        setCandles(cached.candles);
        setLastUpdatedAt(cached.savedAt);
        setStatus(isBrowserOnline ? 'stale' : 'offline');
        setFitTrigger((n) => n + 1);
      }
      void loadCandles({ isBackground: false, signal: controller.signal });
    });

    // Live exchange WebSocket stream for sub-second 60fps real-time candle ticks ("в прямом эфире")
    const unsubscribeWs = subscribeLiveKlines(prefs.market, prefs.symbol, prefs.timeframe, {
      onStatusChange: (connected) => {
        if (cancelled) return;
        setIsWsLive(connected);
        if (connected) {
          setErrorMessage(null);
          setStatus('online');
        }
      },
      onCandle: (liveCandle) => {
        if (cancelled) return;
        setLastUpdatedAt(Date.now());
        setStatus('online');
        setErrorMessage(null);
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const last = prev[prev.length - 1]!;
          if (liveCandle.time === last.time) {
            const copy = prev.slice();
            copy[copy.length - 1] = liveCandle;
            return copy;
          }
          if (liveCandle.time > last.time) {
            const next = [...prev, liveCandle];
            return next.length > 10_000 ? next.slice(next.length - 10_000) : next;
          }
          return prev;
        });
      },
    });

    // Gentle fallback delta sync (only polls every 15s when WS is offline, or every 60s when WS is live)
    const pollId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (isWsLiveRef.current) return;
      void loadCandles({ isBackground: true });
    }, Math.max(12_000, getPollingIntervalMs(prefs.timeframe)));

    return () => {
      cancelled = true;
      controller.abort();
      unsubscribeWs();
      window.clearInterval(pollId);
    };
  }, [prefs.market, prefs.symbol, prefs.timeframe, isBrowserOnline, loadCandles]);

  // Mark data as stale only if no update for > 90 seconds while WebSocket is offline
  useEffect(() => {
    if (!lastUpdatedAt || status !== 'online' || isWsLive) return;
    const staleThreshold = Math.max(90_000, getPollingIntervalMs(prefs.timeframe) * 4);
    const timer = window.setTimeout(() => {
      setStatus('stale');
    }, staleThreshold);
    return () => window.clearTimeout(timer);
  }, [lastUpdatedAt, status, isWsLive, prefs.timeframe]);

  const symbolLookup = useMemo(() => {
    const map = new Map<string, SymbolInfo>();
    for (const list of Object.values(symbolsByMarket)) {
      for (const item of list) {
        map.set(`${item.market}:${item.symbol}`, item);
      }
    }
    return map;
  }, [symbolsByMarket]);

  const activeSymbolInfo = symbolLookup.get(`${prefs.market}:${prefs.symbol}`);
  const pricePrecision = activeSymbolInfo?.pricePrecision ?? 2;
  const latestCandlePrice = candles[candles.length - 1]?.close ?? activeSymbolInfo?.lastPrice ?? null;

  const marketLabel =
    markets.find((m) => m.id === prefs.market)?.name ?? prefs.market;

  const watchlistIds = useMemo(
    () => new Set(watchlist.map((item) => item.id)),
    [watchlist],
  );

  const isFavorite = watchlistIds.has(`${prefs.market}:${prefs.symbol}`);

  const handleToggleWatchlist = useCallback((market: MarketId, symbol: string) => {
    const normalized = symbol.toUpperCase();
    const id = `${market}:${normalized}`;
    setWatchlist((prev) => {
      const exists = prev.some((item) => item.id === id);
      const next = exists
        ? prev.filter((item) => item.id !== id)
        : [...prev, { id, market, symbol: normalized, addedAt: Date.now() }];
      void saveWatchlist(next);
      return next;
    });
  }, []);

  const handleSelectSymbol = useCallback((market: MarketId, symbol: string) => {
    setPrefs((prev) => ({
      ...prev,
      market,
      symbol: symbol.toUpperCase(),
    }));
  }, []);

  const handleChangeTimeframe = useCallback((timeframe: Timeframe) => {
    setPrefs((prev) => ({ ...prev, timeframe }));
  }, []);

  const handleChangeChartSettings = useCallback((chartSettings: ChartSettings) => {
    setPrefs((prev) => ({ ...prev, chartSettings }));
  }, []);

  const handleAddHorizontalLevel = useCallback(
    (price: number) => {
      setHorizontalLevels((prev) => {
        const next: HorizontalLevel[] = [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            price,
            color: '#94a3b8',
          },
        ];
        saveHorizontalLevels(prefs.market, prefs.symbol, next);
        return next;
      });
    },
    [prefs.market, prefs.symbol],
  );

  const handleClearLevels = useCallback(() => {
    setHorizontalLevels([]);
    saveHorizontalLevels(prefs.market, prefs.symbol, []);
  }, [prefs.market, prefs.symbol]);

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.id === selectedStrategyId) ?? null,
    [strategies, selectedStrategyId],
  );

  // Validate strategy params whenever user edits them
  useEffect(() => {
    if (!selectedStrategyId) return;
    const controller = new AbortController();
    void validateStrategyParams(selectedStrategyId, strategyParams, controller.signal)
      .then((res) => {
        setStrategyValidationErrors(res.errors);
        if (!res.valid && strategyLifecycle === 'running') {
          setStrategyLifecycle('error');
        } else if (res.valid && (strategyLifecycle === 'draft' || strategyLifecycle === 'error')) {
          setStrategyLifecycle('validated');
        }
      })
      .catch(() => {
        // Ignore abort / transient validation errors
      });
    return () => controller.abort();
  }, [selectedStrategyId, strategyParams, strategyLifecycle]);

  // Live chart preview: automatically evaluate strategy overlays & signals whenever
  // "Показать на графике" is enabled and params/strategy/symbol/timeframe change (debounced 220ms).
  useEffect(() => {
    if (
      !showStrategyOnChart ||
      !selectedStrategyId ||
      strategyValidationErrors.length > 0 ||
      candles.length === 0
    ) {
      return;
    }

    // Do not overwrite active backtest trade markers on the exact same chart context
    if (
      backtestReport &&
      backtestReport.snapshot.market === prefs.market &&
      backtestReport.snapshot.symbol === prefs.symbol &&
      backtestReport.snapshot.timeframe === prefs.timeframe &&
      backtestReport.snapshot.strategyId === selectedStrategyId &&
      JSON.stringify(backtestReport.snapshot.params) === JSON.stringify(strategyParams)
    ) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsEvaluatingStrategy(true);
      setStrategyEvalError(null);

      void evaluateStrategy(
        {
          strategyId: selectedStrategyId,
          market: prefs.market,
          symbol: prefs.symbol,
          timeframe: prefs.timeframe,
          limit: 300,
          params: strategyParams,
        },
        controller.signal,
      )
        .then((res) => {
          setStrategyIntents(res.intents);
          setStrategyOverlays(res.overlays);
          setStrategyPriceLines(res.priceLines ?? []);
          setStrategyVisualContext({
            market: prefs.market,
            symbol: prefs.symbol,
            timeframe: prefs.timeframe,
          });
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setStrategyEvalError(err instanceof Error ? err.message : 'Ошибка расчёта стратегии');
        })
        .finally(() => setIsEvaluatingStrategy(false));
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    showStrategyOnChart,
    selectedStrategyId,
    strategyParams,
    strategyValidationErrors.length,
    prefs.market,
    prefs.symbol,
    prefs.timeframe,
    candles.length,
    backtestReport,
  ]);

  const handleSelectStrategy = useCallback((strategy: StrategyDefinitionMeta) => {
    setSelectedStrategyId(strategy.id);
    const defaults: Record<string, number | string | boolean> = {};
    for (const field of strategy.paramsSchema) {
      defaults[field.key] = field.defaultValue;
    }
    setStrategyParams(defaults);
    setStrategyValidationErrors([]);
    setStrategyIntents([]);
    setStrategyOverlays([]);
    setStrategyPriceLines([]);
    setStrategyEvalError(null);
    setStrategyLifecycle('validated');
  }, []);

  const handleChangeStrategyParam = useCallback(
    (key: string, value: number | string | boolean) => {
      setStrategyParams((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleApplyStrategyPreset = useCallback(
    (presetParams: Record<string, number | string | boolean>) => {
      setStrategyParams({ ...presetParams });
    },
    [],
  );

  const handleResetStrategyDefaults = useCallback(() => {
    if (!selectedStrategy) return;
    const defaults: Record<string, number | string | boolean> = {};
    for (const field of selectedStrategy.paramsSchema) {
      defaults[field.key] = field.defaultValue;
    }
    setStrategyParams(defaults);
  }, [selectedStrategy]);

  // Load exchange fee schedule & latest funding rate for active market & symbol
  useEffect(() => {
    const controller = new AbortController();
    setSpecsLoading(true);
    void fetchMarketSpecs(prefs.market, prefs.symbol, controller.signal)
      .then((res) => setMarketSpecs(res))
      .catch(() => setMarketSpecs(null))
      .finally(() => setSpecsLoading(false));
    return () => controller.abort();
  }, [prefs.market, prefs.symbol]);

  const handleRunBacktest = useCallback(() => {
    if (!selectedStrategyId || strategyValidationErrors.length > 0) return;
    setIsBacktestRunning(true);
    setBacktestError(null);
    void runBacktestApi({
      strategyId: selectedStrategyId,
      market: prefs.market,
      symbol: prefs.symbol,
      timeframe: prefs.timeframe,
      limit: backtestLimit,
      params: strategyParams,
      execution: backtestConfig,
    })
      .then((res) => {
        setBacktestReport(res);
        setBottomDrawerTab('backtest');
        setStrategyOverlays(res.overlays);
        setStrategyIntents(tradesToChartIntents(res));
        setStrategyPriceLines(res.priceLines);
        setStrategyVisualContext({
          market: res.snapshot.market,
          symbol: res.snapshot.symbol,
          timeframe: res.snapshot.timeframe,
        });
        setShowStrategyOnChart(true);

        // Expand chart history to match backtest depth (up to 1500 bars for 60fps) and re-frame cleanly
        const desiredChartBars = Math.min(Math.max(300, backtestLimit), 1500);
        if (desiredChartBars > candlesLengthRef.current) {
          void fetchCandles({
            market: res.snapshot.market,
            symbol: res.snapshot.symbol,
            timeframe: res.snapshot.timeframe,
            limit: desiredChartBars,
          })
            .then((cRes) => {
              if (cRes.candles.length > 0) {
                setCandles(cRes.candles);
              }
            })
            .catch(() => {})
            .finally(() => setFitTrigger((n) => n + 1));
        } else {
          setFitTrigger((n) => n + 1);
        }
      })
      .catch((err: unknown) => {
        setBacktestError(err instanceof Error ? err.message : 'Ошибка выполнения бэктеста');
      })
      .finally(() => setIsBacktestRunning(false));
  }, [
    selectedStrategyId,
    strategyValidationErrors.length,
    prefs.market,
    prefs.symbol,
    prefs.timeframe,
    backtestLimit,
    strategyParams,
    backtestConfig,
  ]);

  const handleRunBatchBacktest = useCallback(
    (mode: 'selected' | 'random', symbols: string[], randomCount: number) => {
      if (!selectedStrategyId || strategyValidationErrors.length > 0) return;
      setIsBatchStarting(true);
      setBacktestError(null);
      void startBatchBacktestApi({
        mode,
        strategyId: selectedStrategyId,
        market: prefs.market,
        timeframe: prefs.timeframe,
        limit: backtestLimit,
        params: strategyParams,
        execution: backtestConfig,
        symbols: mode === 'selected' ? symbols : undefined,
        randomCount: mode === 'random' ? randomCount : undefined,
      })
        .then((job) => {
          setBatchJob(job);
          setBottomDrawerTab('batch');
        })
        .catch((err: unknown) => {
          setBacktestError(err instanceof Error ? err.message : 'Ошибка запуска мульти-теста');
        })
        .finally(() => setIsBatchStarting(false));
    },
    [
      selectedStrategyId,
      strategyValidationErrors.length,
      prefs.market,
      prefs.timeframe,
      backtestLimit,
      strategyParams,
      backtestConfig,
    ],
  );

  const handleCancelBatchBacktest = useCallback(() => {
    if (!batchJob) return;
    void cancelBatchBacktestApi(batchJob.id)
      .then(setBatchJob)
      .catch(() => {});
  }, [batchJob]);

  const handleRetryFailedBatchBacktest = useCallback(() => {
    if (!batchJob) return;
    void retryFailedBatchBacktestApi(batchJob.id)
      .then(setBatchJob)
      .catch((err: unknown) => {
        setBacktestError(err instanceof Error ? err.message : 'Не удалось повторить упавшие монеты');
      });
  }, [batchJob]);

  // Poll active multi-coin batch backtest job until completion
  const activeBatchId = batchJob?.id ?? null;
  const activeBatchStatus = batchJob?.status ?? null;
  useEffect(() => {
    if (!activeBatchId || activeBatchStatus !== 'running') return;
    let active = true;
    const timer = window.setInterval(() => {
      void fetchBatchBacktestApi(activeBatchId)
        .then((next) => {
          if (active) setBatchJob(next);
        })
        .catch(() => {});
    }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeBatchId, activeBatchStatus]);

  const handleFocusBacktestTrade = useCallback(
    (trade: BacktestTrade) => {
      if (!backtestReport) return;
      const snap = backtestReport.snapshot;
      setShowStrategyOnChart(true);

      // Ensure chart displays the backtest's market, symbol, and timeframe
      if (
        prefs.market !== snap.market ||
        prefs.symbol !== snap.symbol ||
        prefs.timeframe !== snap.timeframe
      ) {
        setPrefs((prev) => ({
          ...prev,
          market: snap.market,
          symbol: snap.symbol,
          timeframe: snap.timeframe,
        }));
      }

      const seq = Date.now();
      setFocusTradeRange({
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        seq,
      });

      // If this trade occurred earlier than the currently loaded chart candles,
      // fetch the historical slice covering the trade so the chart jumps straight to it!
      const earliestLoaded = earliestCandleTimeRef.current;
      if (earliestLoaded === null || trade.entryTime < earliestLoaded) {
        const tfSec = Math.max(60, Math.floor(TIMEFRAME_MS[snap.timeframe] / 1000));
        const endTimeMs = (trade.exitTime + tfSec * 80) * 1000;
        void fetchCandles({
          market: snap.market,
          symbol: snap.symbol,
          timeframe: snap.timeframe,
          limit: 1000,
          endTimeMs,
        })
          .then((res) => {
            if (res.candles.length === 0) return;
            setCandles((prev) => {
              const byTime = new Map<number, Candle>();
              for (const c of res.candles) byTime.set(c.time, c);
              for (const c of prev) byTime.set(c.time, c);
              const merged = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
              return merged.length > 10_000 ? merged.slice(merged.length - 10_000) : merged;
            });
          })
          .catch(() => {});
      }
    },
    [backtestReport, prefs.market, prefs.symbol, prefs.timeframe],
  );

  const handleOpenBatchCoinOnChart = useCallback(
    (symbol: string, detail: BacktestResponse) => {
      setPrefs((prev) => ({ ...prev, symbol }));
      setBacktestReport(detail);
      setStrategyOverlays(detail.overlays);
      setStrategyIntents(tradesToChartIntents(detail));
      setStrategyPriceLines(detail.priceLines);
      setStrategyVisualContext({
        market: detail.snapshot.market,
        symbol: detail.snapshot.symbol,
        timeframe: detail.snapshot.timeframe,
      });
      setShowStrategyOnChart(true);
      setFitTrigger((n) => n + 1);
    },
    [],
  );

  // Poll DEMO paper trading state while a session is running or paused
  // Also keep DEMO session's symbol warm via browser stream if user is viewing another chart!
  const paperSessionMarket = paperState?.session?.market;
  const paperSessionSymbol = paperState?.session?.symbol;
  const paperSessionTf = paperState?.session?.timeframe;
  const paperSessionStatus = paperState?.session?.status;

  useEffect(() => {
    if (paperSessionStatus !== 'running' && paperSessionStatus !== 'paused') return;
    let tickCount = 0;
    const timer = window.setInterval(() => {
      tickCount += 1;
      if (
        paperSessionStatus === 'running' &&
        paperSessionMarket &&
        paperSessionSymbol &&
        paperSessionTf &&
        tickCount % 2 === 0 &&
        (paperSessionMarket !== prefs.market ||
          paperSessionSymbol !== prefs.symbol ||
          paperSessionTf !== prefs.timeframe)
      ) {
        void ensureBackendCandlesWarmed({
          market: paperSessionMarket,
          symbol: paperSessionSymbol,
          timeframe: paperSessionTf,
          limit: 10,
        });
      }
      void fetchPaperState()
        .then((res) => setPaperState(res))
        .catch(() => {});
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [
    paperSessionStatus,
    paperSessionMarket,
    paperSessionSymbol,
    paperSessionTf,
    prefs.market,
    prefs.symbol,
    prefs.timeframe,
  ]);

  const handleStartPaper = useCallback(() => {
    if (!selectedStrategyId || strategyValidationErrors.length > 0) return;
    setIsPaperBusy(true);
    setPaperError(null);
    void startPaperSessionApi({
      strategyId: selectedStrategyId,
      market: prefs.market,
      symbol: prefs.symbol,
      timeframe: prefs.timeframe,
      params: strategyParams,
      execution: backtestConfig,
      stopBehavior: paperStopBehavior,
    })
      .then((res) => {
        setPaperState(res);
        setShowPaperMonitor(true);
        setBottomDrawerTab('paper');
        setStrategyOverlays(res.overlays);
        setStrategyIntents(res.intents);
        setStrategyPriceLines(res.priceLines);
        if (res.session) {
          setStrategyVisualContext({
            market: res.session.market,
            symbol: res.session.symbol,
            timeframe: res.session.timeframe,
          });
        }
        setShowStrategyOnChart(true);
      })
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка запуска DEMO-сессии');
      })
      .finally(() => setIsPaperBusy(false));
  }, [
    selectedStrategyId,
    strategyValidationErrors.length,
    prefs.market,
    prefs.symbol,
    prefs.timeframe,
    strategyParams,
    backtestConfig,
    paperStopBehavior,
  ]);

  const handlePausePaper = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void pausePaperSessionApi()
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка паузы DEMO-сессии');
      })
      .finally(() => setIsPaperBusy(false));
  }, []);

  const handleResumePaper = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void resumePaperSessionApi()
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка возобновления DEMO-сессии');
      })
      .finally(() => setIsPaperBusy(false));
  }, []);

  const handleStopPaper = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void stopPaperSessionApi({ stopBehavior: paperStopBehavior })
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка остановки DEMO-сессии');
      })
      .finally(() => setIsPaperBusy(false));
  }, [paperStopBehavior]);

  const handleTickPaper = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void tickPaperSessionApi()
      .then((res) => {
        setPaperState(res);
        setShowPaperMonitor(true);
        if (res.overlays.length > 0) setStrategyOverlays(res.overlays);
        if (res.intents.length > 0) setStrategyIntents(res.intents);
        if (res.priceLines.length > 0) setStrategyPriceLines(res.priceLines);
      })
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка обновления DEMO-тика');
      })
      .finally(() => setIsPaperBusy(false));
  }, []);

  const handleClosePaperPosition = useCallback((symbol: string) => {
    setIsPaperBusy(true);
    setPaperError(null);
    void closePaperPositionApi({ symbol })
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка закрытия DEMO-позиции');
      })
      .finally(() => setIsPaperBusy(false));
  }, []);

  const handleResetPaper = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void resetPaperAccountApi({ initialCapital: backtestConfig.initialCapital })
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка сброса DEMO-счёта');
      })
      .finally(() => setIsPaperBusy(false));
  }, [backtestConfig.initialCapital]);

  const handleClearPaperHistory = useCallback(() => {
    setIsPaperBusy(true);
    setPaperError(null);
    void clearPaperHistoryApi()
      .then(setPaperState)
      .catch((err: unknown) => {
        setPaperError(err instanceof Error ? err.message : 'Ошибка очистки истории DEMO');
      })
      .finally(() => setIsPaperBusy(false));
  }, []);

  const handleStartDrawerResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = bottomDrawerHeight;

      const onMove = (ev: PointerEvent) => {
        const delta = startY - ev.clientY;
        const maxH = Math.max(260, Math.floor(window.innerHeight * 0.72));
        const next = Math.max(150, Math.min(maxH, Math.round(startHeight + delta)));
        setBottomDrawerHeight(next);
      };

      const onUp = (ev: PointerEvent) => {
        const delta = startY - ev.clientY;
        const maxH = Math.max(260, Math.floor(window.innerHeight * 0.72));
        const finalH = Math.max(150, Math.min(maxH, Math.round(startHeight + delta)));
        setBottomDrawerHeight(finalH);
        try {
          window.localStorage.setItem('ots.bottomDrawerHeight', String(finalH));
        } catch {
          // Ignore storage errors
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [bottomDrawerHeight],
  );

  // Persist workspace layout (indicators & split-chart)
  useEffect(() => {
    saveWorkspaceLayout(workspace);
  }, [workspace]);

  // Persist price alerts
  useEffect(() => {
    savePriceAlerts(priceAlerts);
  }, [priceAlerts]);

  // Evaluate active price alerts against live candle price
  useEffect(() => {
    if (candles.length === 0) return;
    const latestPrice = candles[candles.length - 1]!.close;
    let firedMessage: string | null = null;
    let changed = false;

    const updated = priceAlerts.map((alert) => {
      if (alert.triggered || alert.symbol !== prefs.symbol || alert.market !== prefs.market) {
        return alert;
      }
      const hit =
        (alert.condition === 'above' && latestPrice >= alert.targetPrice) ||
        (alert.condition === 'below' && latestPrice <= alert.targetPrice);
      if (!hit) return alert;
      changed = true;
      firedMessage = `Алерт ${alert.symbol}: цена ${latestPrice.toFixed(2)} ${
        alert.condition === 'above' ? '≥' : '≤'
      } ${alert.targetPrice}`;
      return { ...alert, triggered: true, triggeredAt: new Date().toISOString() };
    });

    if (changed) {
      setPriceAlerts(updated);
      if (firedMessage) setTriggeredToast(firedMessage);
    }
  }, [candles, prefs.market, prefs.symbol, priceAlerts]);

  const indicatorOverlays = useMemo(
    () => computeIndicatorOverlays(candles, workspace.enabledIndicators),
    [candles, workspace.enabledIndicators],
  );

  const handleToggleIndicator = useCallback((id: IndicatorId) => {
    setWorkspace((prev) => ({
      ...prev,
      enabledIndicators: prev.enabledIndicators.includes(id)
        ? prev.enabledIndicators.filter((x) => x !== id)
        : [...prev.enabledIndicators, id],
    }));
  }, []);

  const handleAddPriceAlert = useCallback(
    (input: Omit<PriceAlert, 'id' | 'triggered' | 'createdAt'>) => {
      const next: PriceAlert = {
        ...input,
        id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        triggered: false,
        createdAt: new Date().toISOString(),
      };
      setPriceAlerts((prev) => [next, ...prev]);
    },
    [],
  );

  const handleDeletePriceAlert = useCallback((id: string) => {
    setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleApplyCompareStrategyParams = useCallback(
    (strategyId: string, nextParams: Record<string, number | string | boolean>) => {
      setSelectedStrategyId(strategyId);
      setStrategyParams({ ...nextParams });
      setStrategyValidationErrors([]);
      setStrategyLifecycle('validated');
    },
    [],
  );

  const handleCustomStrategySaved = useCallback((savedId: string) => {
    void fetchStrategies()
      .then((res) => {
        setStrategies(res.strategies);
        if (savedId) {
          const found = res.strategies.find((s) => s.id === savedId);
          if (found) {
            setSelectedStrategyId(found.id);
            setStrategyParams({});
            setStrategyValidationErrors([]);
            setStrategyLifecycle('validated');
          }
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const el = terminalRootRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  return (
    <div
      ref={terminalRootRef}
      className="liquid-backdrop flex h-full w-full flex-col gap-1 p-1 text-slate-900 dark:text-slate-100"
    >
      <TerminalHeader
        market={prefs.market}
        marketLabel={marketLabel}
        symbol={prefs.symbol}
        timeframe={prefs.timeframe}
        lastPrice={latestCandlePrice}
        pricePrecision={pricePrecision}
        isFavorite={isFavorite}
        status={status}
        isLiveStream={isWsLive}
        lastUpdatedAt={lastUpdatedAt}
        errorMessage={errorMessage}
        isFullscreen={isFullscreen}
        paperStatus={paperState?.session?.status ?? null}
        paperEquity={paperState?.account?.equity ?? null}
        activeAlertsCount={priceAlerts.filter((a) => !a.triggered).length}
        killSwitchEngaged={killSwitchEngaged}
        activeStrategyName={selectedStrategy?.name ?? null}
        onOpenStrategyPicker={() => setIsStrategyPickerOpen(true)}
        onOpenMarketSelector={() => {
          setSelectorMarket(prefs.market);
          setIsMarketSelectorOpen(true);
        }}
        onToggleFavorite={() => handleToggleWatchlist(prefs.market, prefs.symbol)}
        onChangeTimeframe={handleChangeTimeframe}
        onRetry={() => void loadCandles({ isBackground: false })}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenAlerts={() => setIsAlertsOpen(true)}
        onOpenAiAssistant={() => {
          setAiInitialTab('explain');
          setIsAiAssistantOpen(true);
        }}
        onOpenSecurity={() => setIsSecurityOpen(true)}
        onToggleFullscreen={handleToggleFullscreen}
        onToggleWatchlist={() => setIsWatchlistOpen((v) => !v)}
        onOpenPaperTab={() => {
          setSidebarTab('paper');
          setIsWatchlistOpen(true);
          setShowPaperMonitor(true);
        }}
      />

      {/* Non-blocking error/stale banner when candles are already visible */}
      {(status === 'stale' || status === 'offline') && candles.length > 0 && errorMessage ? (
        <div className="glass-panel flex items-center justify-between gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
          <span className="truncate">
            Показаны последние загруженные свечи. {errorMessage}
          </span>
          <button
            type="button"
            onClick={() => void loadCandles({ isBackground: false })}
            className="shrink-0 font-semibold underline hover:no-underline"
          >
            Повторить
          </button>
        </div>
      ) : null}

      {/* Triggered price alert toast */}
      {triggeredToast ? (
        <div className="glass-panel flex items-center justify-between gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="font-medium">{triggeredToast}</span>
          <button
            type="button"
            onClick={() => setTriggeredToast(null)}
            className="shrink-0 font-semibold underline hover:no-underline"
          >
            Скрыть
          </button>
        </div>
      ) : null}

      <div className="relative flex min-h-0 flex-1 gap-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 overflow-hidden">
          <div className="flex min-h-0 flex-1 gap-1 overflow-hidden">
            <main className="glass-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border">
              <ChartToolbar
                activeTool={activeTool}
                levelsCount={horizontalLevels.length}
                measureSummary={measureSummary}
                enabledIndicators={workspace.enabledIndicators}
                isSplitView={workspace.isSplitView}
                onSelectTool={setActiveTool}
                onToggleIndicator={handleToggleIndicator}
                onToggleSplitView={() =>
                  setWorkspace((prev) => ({ ...prev, isSplitView: !prev.isSplitView }))
                }
                onClearLevels={handleClearLevels}
                onFitContent={() => setFitTrigger((n) => n + 1)}
              />

            <div className="relative min-h-0 flex-1">
              {candles.length === 0 && status === 'loading' ? (
                <div className="flex h-full items-center justify-center text-sm text-slate-500">
                  Загрузка свечей {prefs.symbol} ({prefs.timeframe})…
                </div>
              ) : candles.length === 0 && (status === 'error' || status === 'offline') ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <AlertCircle className="h-8 w-8 text-rose-500" />
                  <div className="max-w-md text-sm text-slate-600 dark:text-slate-300">
                    {errorMessage ?? 'Нет подключения к сети. Кэшированные данные отсутствуют.'}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadCandles({ isBackground: false })}
                      className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Повторить запрос
                    </button>
                    <button
                      type="button"
                      data-testid="fallback-exchange-btn"
                      onClick={() =>
                        handleSelectSymbol(
                          prefs.market === 'binance-futures' ? 'bybit-futures' : 'binance-futures',
                          prefs.symbol,
                        )
                      }
                      className="glass-control inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-100"
                    >
                      Переключиться на{' '}
                      {prefs.market === 'binance-futures' ? 'Bybit Futures' : 'Binance Futures'}
                    </button>
                  </div>
                </div>
              ) : (
                <CandlestickChart
                  candles={candles}
                  settings={prefs.chartSettings}
                  resolvedTheme={resolvedTheme}
                  pricePrecision={pricePrecision}
                  activeTool={activeTool}
                  horizontalLevels={horizontalLevels}
                  strategyOverlays={[
                    ...indicatorOverlays,
                    ...(showStrategyOnChart &&
                    strategyVisualContext?.market === prefs.market &&
                    strategyVisualContext?.symbol === prefs.symbol &&
                    strategyVisualContext?.timeframe === prefs.timeframe
                      ? strategyOverlays
                      : []),
                  ]}
                  strategyIntents={
                    showStrategyOnChart &&
                    strategyVisualContext?.market === prefs.market &&
                    strategyVisualContext?.symbol === prefs.symbol &&
                    strategyVisualContext?.timeframe === prefs.timeframe
                      ? strategyIntents
                      : []
                  }
                  strategyPriceLines={
                    showStrategyOnChart &&
                    strategyVisualContext?.market === prefs.market &&
                    strategyVisualContext?.symbol === prefs.symbol
                      ? strategyPriceLines
                      : []
                  }
                  fitTrigger={fitTrigger}
                  focusRange={focusTradeRange}
                  isLoadingMoreHistory={isLoadingMoreHistory}
                  hasMoreHistory={hasMoreHistory}
                  onLoadMoreHistory={handleLoadMoreHistory}
                  onAddHorizontalLevel={handleAddHorizontalLevel}
                  onMeasureChange={setMeasureSummary}
                />
              )}
            </div>
          </main>

            {workspace.isSplitView ? (
              <div className="hidden lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1">
                <SecondaryChartPane
                  market={prefs.market}
                  symbol={workspace.secondarySymbol}
                  timeframe={workspace.secondaryTimeframe}
                  settings={prefs.chartSettings}
                  resolvedTheme={resolvedTheme}
                  onChangeSymbol={(secondarySymbol) =>
                    setWorkspace((prev) => ({ ...prev, secondarySymbol }))
                  }
                  onChangeTimeframe={(secondaryTimeframe) =>
                    setWorkspace((prev) => ({ ...prev, secondaryTimeframe }))
                  }
                  onClose={() => setWorkspace((prev) => ({ ...prev, isSplitView: false }))}
                />
              </div>
            ) : null}
          </div>

          {/* Resizable Bottom Drawer: unified glass-panel with tabs INSIDE */}
          {backtestReport || batchJob || (showPaperMonitor && paperState) ? (
            <>
              {/* Zero-height centered edge drag zone right on the seam between chart and bottom panel */}
              <div className="relative z-30 h-0 w-full shrink-0">
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Изменить высоту нижней панели"
                  data-testid="bottom-drawer-resize-handle"
                  title="Потяните границу вверх/вниз для изменения размера (двойной клик — сброс)"
                  onPointerDown={handleStartDrawerResize}
                  onDoubleClick={() => {
                    setBottomDrawerHeight(280);
                    try {
                      window.localStorage.setItem('ots.bottomDrawerHeight', '280');
                    } catch {
                      // Ignore
                    }
                  }}
                  className="absolute inset-x-0 -top-1.5 h-3 cursor-row-resize select-none"
                />
              </div>

              <div
                style={{ height: `${bottomDrawerHeight}px` }}
                className="glass-panel relative flex shrink-0 flex-col overflow-hidden rounded-2xl border"
                data-testid="resizable-bottom-drawer"
              >
                {(() => {
                  const hasMultiTabs =
                    [Boolean(backtestReport), Boolean(batchJob), Boolean(showPaperMonitor && paperState)].filter(Boolean).length > 1;
                  const drawerTabsNode = hasMultiTabs ? (
                    <div className="glass-control mr-1 inline-flex items-center gap-0.5 rounded-xl p-0.5">
                      {batchJob ? (
                        <button
                          type="button"
                          onClick={() => setBottomDrawerTab('batch')}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition-all ${
                            bottomDrawerTab === 'batch'
                              ? 'glass-active-pill'
                              : 'text-sky-700 hover:bg-slate-900/5 dark:text-sky-300 dark:hover:bg-white/10'
                          }`}
                        >
                          Мульти-тест ({batchJob.completedCount}/{batchJob.totalSymbols})
                        </button>
                      ) : null}
                      {backtestReport ? (
                        <button
                          type="button"
                          onClick={() => setBottomDrawerTab('backtest')}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition-all ${
                            bottomDrawerTab === 'backtest'
                              ? 'glass-active-pill'
                              : 'text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/10'
                          }`}
                        >
                          Тест ({backtestReport.snapshot.symbol})
                        </button>
                      ) : null}
                      {showPaperMonitor && paperState ? (
                        <button
                          type="button"
                          onClick={() => setBottomDrawerTab('paper')}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition-all ${
                            bottomDrawerTab === 'paper'
                              ? 'glass-active-pill'
                              : 'text-amber-700 hover:bg-slate-900/5 dark:text-amber-300 dark:hover:bg-white/10'
                          }`}
                        >
                          DEMO (${paperState.account.equity.toFixed(2)})
                        </button>
                      ) : null}
                    </div>
                  ) : null;

                  if (
                    batchJob &&
                    (bottomDrawerTab === 'batch' ||
                      (!backtestReport && !(showPaperMonitor && paperState)))
                  ) {
                    return (
                      <BatchBacktestReportPanel
                        batch={batchJob}
                        drawerTabs={drawerTabsNode}
                        onCancel={handleCancelBatchBacktest}
                        onRetryFailed={handleRetryFailedBatchBacktest}
                        onOpenCoinOnChart={handleOpenBatchCoinOnChart}
                        onClose={() => {
                          setBatchJob(null);
                          if (backtestReport) setBottomDrawerTab('backtest');
                          else if (showPaperMonitor && paperState) setBottomDrawerTab('paper');
                        }}
                      />
                    );
                  }

                  if (
                    backtestReport &&
                    (bottomDrawerTab === 'backtest' ||
                      (!batchJob && !(showPaperMonitor && paperState)))
                  ) {
                    return (
                      <BacktestReportPanel
                        report={backtestReport}
                        pricePrecision={pricePrecision}
                        drawerTabs={drawerTabsNode}
                        onSelectTrade={handleFocusBacktestTrade}
                        onAnalyzeWithAi={() => {
                          setAiInitialTab('backtest');
                          setIsAiAssistantOpen(true);
                        }}
                        onGoToDemo={() => {
                          setSidebarTab('paper');
                          setIsWatchlistOpen(true);
                        }}
                        onClose={() => {
                          setBacktestReport(null);
                          setBacktestError(null);
                          if (
                            strategyLifecycle !== 'running' &&
                            strategyLifecycle !== 'paused' &&
                            paperState?.session?.status !== 'running' &&
                            paperState?.session?.status !== 'paused'
                          ) {
                            setStrategyIntents([]);
                            setStrategyOverlays([]);
                            setStrategyPriceLines([]);
                          }
                          if (batchJob) setBottomDrawerTab('batch');
                          else if (showPaperMonitor && paperState) setBottomDrawerTab('paper');
                        }}
                      />
                    );
                  }

                  if (
                    showPaperMonitor &&
                    paperState &&
                    (bottomDrawerTab === 'paper' || (!backtestReport && !batchJob))
                  ) {
                    return (
                      <PaperMonitorPanel
                        paperState={paperState}
                        pricePrecision={pricePrecision}
                        isBusy={isPaperBusy}
                        drawerTabs={drawerTabsNode}
                        onClosePosition={handleClosePaperPosition}
                        onClearHistory={handleClearPaperHistory}
                        onDismiss={() => {
                          setShowPaperMonitor(false);
                          if (batchJob) setBottomDrawerTab('batch');
                          else if (backtestReport) setBottomDrawerTab('backtest');
                        }}
                      />
                    );
                  }

                  return null;
                })()}
              </div>
            </>
          ) : null}
        </div>

        {isWatchlistOpen ? (
          <aside
            aria-label="Боковая панель терминала"
            className="glass-panel fixed inset-y-2 right-2 z-40 flex w-80 max-w-[90vw] flex-col overflow-hidden rounded-2xl border lg:static lg:z-auto lg:w-80"
          >
            {/* Unified Right Sidebar Tabs: Watchlist | Strategies | Backtest | DEMO Paper */}
            <div className="flex items-center justify-between gap-1.5 border-b border-white/40 px-2 py-2 dark:border-white/10">
              <div
                className="glass-control grid flex-1 grid-cols-4 rounded-xl p-0.5"
                role="tablist"
                aria-label="Разделы боковой панели"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'watchlist'}
                  onClick={() => setSidebarTab('watchlist')}
                  className={`inline-flex items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                    sidebarTab === 'watchlist'
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Star className="h-3 w-3 shrink-0" />
                  <span className="truncate">Пары</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'strategies'}
                  onClick={() => setSidebarTab('strategies')}
                  data-testid="sidebar-tab-strategies"
                  className={`inline-flex items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                    sidebarTab === 'strategies'
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Activity className="h-3 w-3 shrink-0" />
                  <span className="truncate">Алго</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'backtest'}
                  onClick={() => setSidebarTab('backtest')}
                  data-testid="sidebar-tab-backtest"
                  className={`inline-flex items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                    sidebarTab === 'backtest'
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <FlaskConical className="h-3 w-3 shrink-0" />
                  <span className="truncate">Тест</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'paper'}
                  onClick={() => setSidebarTab('paper')}
                  data-testid="sidebar-tab-paper"
                  className={`inline-flex items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[10px] font-medium transition-all ${
                    sidebarTab === 'paper'
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Wallet className="h-3 w-3 shrink-0" />
                  <span className="truncate">Демо</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsWatchlistOpen(false)}
                aria-label="Скрыть боковую панель"
                className="glass-control rounded-lg p-1 text-slate-600 lg:hidden dark:text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sidebarTab === 'watchlist' ? (
              <WatchlistPanel
                items={watchlist}
                activeMarket={prefs.market}
                activeSymbol={prefs.symbol}
                symbolLookup={symbolLookup}
                onSelect={handleSelectSymbol}
                onRemove={handleToggleWatchlist}
                onOpenAdd={() => {
                  setSelectorMarket(prefs.market);
                  setIsMarketSelectorOpen(true);
                }}
                onCloseMobile={() => {
                  if (window.innerWidth < 1024) setIsWatchlistOpen(false);
                }}
              />
            ) : sidebarTab === 'strategies' ? (
              <StrategyPanel
                strategy={selectedStrategy}
                strategies={strategies}
                params={strategyParams}
                validationErrors={strategyValidationErrors}
                intents={strategyIntents}
                showOnChart={showStrategyOnChart}
                isEvaluating={isEvaluatingStrategy}
                evalError={strategyEvalError}
                pricePrecision={pricePrecision}
                onSelectStrategy={handleSelectStrategy}
                onOpenPicker={() => setIsStrategyPickerOpen(true)}
                onOpenLab={() => {
                  setLabInitialDraft(null);
                  setIsStrategyLabOpen(true);
                }}
                onGoToBacktest={() => setSidebarTab('backtest')}
                onChangeParam={handleChangeStrategyParam}
                onApplyPreset={handleApplyStrategyPreset}
                onResetDefaults={handleResetStrategyDefaults}
                onToggleShowOnChart={() => setShowStrategyOnChart((v) => !v)}
              />
            ) : sidebarTab === 'backtest' ? (
              <BacktestPanel
                strategy={selectedStrategy}
                strategies={strategies}
                symbol={prefs.symbol}
                marketLabel={marketLabel}
                timeframe={prefs.timeframe}
                candleLimit={backtestLimit}
                config={backtestConfig}
                marketSpecs={marketSpecs}
                specsLoading={specsLoading}
                isRunning={isBacktestRunning}
                isBatchRunning={isBatchStarting || batchJob?.status === 'running'}
                error={backtestError}
                hasValidationErrors={strategyValidationErrors.length > 0}
                availableSymbols={symbolsByMarket[prefs.market] ?? []}
                watchlistSymbols={watchlist
                  .filter((w) => w.market === prefs.market)
                  .map((w) => w.symbol)}
                onSelectStrategy={handleSelectStrategy}
                onChangeLimit={setBacktestLimit}
                onChangeConfig={setBacktestConfig}
                onRun={handleRunBacktest}
                onRunBatch={handleRunBatchBacktest}
                onOpenCompare={() => setIsCompareOpen(true)}
              />
            ) : (
              <PaperTradingPanel
                strategy={selectedStrategy}
                strategies={strategies}
                symbol={prefs.symbol}
                marketLabel={marketLabel}
                timeframe={prefs.timeframe}
                config={backtestConfig}
                stopBehavior={paperStopBehavior}
                marketSpecs={marketSpecs}
                paperState={paperState}
                isBusy={isPaperBusy}
                error={paperError}
                hasValidationErrors={strategyValidationErrors.length > 0}
                onSelectStrategy={handleSelectStrategy}
                onChangeConfig={setBacktestConfig}
                onChangeStopBehavior={setPaperStopBehavior}
                onStart={handleStartPaper}
                onPause={handlePausePaper}
                onResume={handleResumePaper}
                onStop={handleStopPaper}
                onTick={handleTickPaper}
                onReset={handleResetPaper}
              />
            )}

            <div className="border-t border-white/40 px-3 py-2 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-400">
              v1.0 · Open Trade Sandbox · DEMO / Read-Only
            </div>
          </aside>
        ) : null}
      </div>

      {/* Mobile Bottom Navigation Bar (< lg) */}
      <nav
        aria-label="Мобильная навигация"
        data-testid="mobile-bottom-nav"
        className="glass-panel grid shrink-0 grid-cols-5 gap-1 rounded-2xl border p-1 lg:hidden"
      >
        <button
          type="button"
          onClick={() => setIsWatchlistOpen(false)}
          className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium ${
            !isWatchlistOpen ? 'glass-active-pill' : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <BarChart2 className="h-3.5 w-3.5" />
          <span>График</span>
        </button>
        {(
          [
            { id: 'watchlist', label: 'Пары', Icon: Star },
            { id: 'strategies', label: 'Алго', Icon: Activity },
            { id: 'backtest', label: 'Тест', Icon: FlaskConical },
            { id: 'paper', label: 'Демо', Icon: Wallet },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = isWatchlistOpen && sidebarTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSidebarTab(id);
                setIsWatchlistOpen(true);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium ${
                active ? 'glass-active-pill' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <MarketSelector
        isOpen={isMarketSelectorOpen}
        markets={markets}
        selectedMarket={selectorMarket}
        selectedSymbol={prefs.symbol}
        symbols={symbolsByMarket[selectorMarket] ?? []}
        symbolsLoading={symbolsLoading}
        symbolsError={symbolsError}
        watchlistIds={watchlistIds}
        onSelectMarket={(m) => setSelectorMarket(m)}
        onSelectSymbol={handleSelectSymbol}
        onToggleWatchlist={handleToggleWatchlist}
        onClose={() => setIsMarketSelectorOpen(false)}
      />

      <StrategyPickerModal
        isOpen={isStrategyPickerOpen}
        strategies={strategies}
        selectedStrategyId={selectedStrategyId}
        onSelectStrategy={handleSelectStrategy}
        onClose={() => setIsStrategyPickerOpen(false)}
      />

      <ChartSettingsModal
        isOpen={isSettingsOpen}
        settings={prefs.chartSettings}
        onChange={handleChangeChartSettings}
        onClose={() => setIsSettingsOpen(false)}
      />

      <AlertsModal
        isOpen={isAlertsOpen}
        market={prefs.market}
        symbol={prefs.symbol}
        currentPrice={latestCandlePrice}
        alerts={priceAlerts}
        onAddAlert={handleAddPriceAlert}
        onDeleteAlert={handleDeletePriceAlert}
        onClose={() => setIsAlertsOpen(false)}
      />

      <BacktestCompareModal
        isOpen={isCompareOpen}
        market={prefs.market}
        symbol={prefs.symbol}
        timeframe={prefs.timeframe}
        candleLimit={backtestLimit}
        execution={backtestConfig}
        selectedStrategy={selectedStrategy}
        currentParams={strategyParams}
        onApplyStrategyParams={handleApplyCompareStrategyParams}
        onClose={() => setIsCompareOpen(false)}
      />

      <StrategyLabModal
        isOpen={isStrategyLabOpen}
        market={prefs.market}
        symbol={prefs.symbol}
        timeframe={prefs.timeframe}
        initialDraft={labInitialDraft}
        onSaved={handleCustomStrategySaved}
        onClose={() => setIsStrategyLabOpen(false)}
      />

      <AiAssistantModal
        isOpen={isAiAssistantOpen}
        initialTab={aiInitialTab}
        symbol={prefs.symbol}
        timeframe={prefs.timeframe}
        selectedStrategy={selectedStrategy}
        strategyParams={strategyParams}
        backtestReport={backtestReport}
        onConfirmApplyParams={handleApplyCompareStrategyParams}
        onConfirmOpenCodeInLab={(draft) => {
          setLabInitialDraft(draft);
          setIsStrategyLabOpen(true);
        }}
        onClose={() => setIsAiAssistantOpen(false)}
      />

      <SecurityConnectionsModal
        isOpen={isSecurityOpen}
        onStatusChange={(st) => setKillSwitchEngaged(st.killSwitch.engaged)}
        onClose={() => setIsSecurityOpen(false)}
      />
    </div>
  );
}
