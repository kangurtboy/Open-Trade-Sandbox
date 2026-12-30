import {
  isValidMarketId,
  isValidTimeframe,
  type BacktestExecutionConfig,
  type BacktestResponse,
  type PaperStopBehavior,
  type StrategyLifecycleState,
} from '@ots/shared';
import {
  DEFAULT_CHART_SETTINGS,
  DEFAULT_PREFERENCES,
  type HorizontalLevel,
  type TerminalPreferences,
} from '../features/terminal/types';

const PREFERENCES_KEY = 'ots:v1:terminal-preferences';
const DRAWINGS_KEY_PREFIX = 'ots:v1:drawings:';
const ALERTS_KEY = 'ots:v1:price-alerts';
const WORKSPACE_KEY = 'ots:v1:workspace-layout';

export interface PriceAlert {
  id: string;
  market: string;
  symbol: string;
  condition: 'above' | 'below';
  targetPrice: number;
  triggered: boolean;
  createdAt: string;
  triggeredAt?: string;
}

export interface WorkspaceLayout {
  enabledIndicators: ('sma20' | 'ema50' | 'bb20' | 'vwap')[];
  isSplitView: boolean;
  secondarySymbol: string;
  secondaryTimeframe: '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
}

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayout = {
  enabledIndicators: [],
  isSplitView: false,
  secondarySymbol: 'ETHUSDT',
  secondaryTimeframe: '1h',
};

export function loadWorkspaceLayout(): WorkspaceLayout {
  try {
    const raw = window.localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return DEFAULT_WORKSPACE_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayout>;
    return {
      enabledIndicators: Array.isArray(parsed.enabledIndicators)
        ? parsed.enabledIndicators.filter(
            (x): x is WorkspaceLayout['enabledIndicators'][number] =>
              x === 'sma20' || x === 'ema50' || x === 'bb20' || x === 'vwap',
          )
        : [],
      isSplitView: Boolean(parsed.isSplitView),
      secondarySymbol:
        typeof parsed.secondarySymbol === 'string' && parsed.secondarySymbol.length >= 3
          ? parsed.secondarySymbol
          : 'ETHUSDT',
      secondaryTimeframe:
        typeof parsed.secondaryTimeframe === 'string' && isValidTimeframe(parsed.secondaryTimeframe)
          ? parsed.secondaryTimeframe
          : '1h',
    };
  } catch {
    return DEFAULT_WORKSPACE_LAYOUT;
  }
}

export function saveWorkspaceLayout(layout: WorkspaceLayout): void {
  try {
    window.localStorage.setItem(WORKSPACE_KEY, JSON.stringify(layout));
  } catch {
    // Ignore storage errors
  }
}

export function loadPriceAlerts(): PriceAlert[] {
  try {
    const raw = window.localStorage.getItem(ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is PriceAlert =>
        typeof a === 'object' &&
        a !== null &&
        typeof (a as PriceAlert).id === 'string' &&
        typeof (a as PriceAlert).targetPrice === 'number',
    );
  } catch {
    return [];
  }
}

export function savePriceAlerts(alerts: PriceAlert[]): void {
  try {
    window.localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts.slice(0, 50)));
  } catch {
    // Ignore storage errors
  }
}

const ACTIVE_SESSION_UI_KEY = 'ots:v1:active-session-ui';

export interface PersistedActiveSessionUi {
  sidebarTab: 'watchlist' | 'strategies' | 'backtest' | 'paper';
  selectedStrategyId: string | null;
  strategyParams: Record<string, number | string | boolean>;
  strategyLifecycle: StrategyLifecycleState;
  showStrategyOnChart: boolean;
  backtestLimit: number;
  backtestConfig: BacktestExecutionConfig;
  backtestReport: BacktestResponse | null;
  paperStopBehavior: PaperStopBehavior;
  showPaperMonitor: boolean;
}

export const DEFAULT_EXECUTION_CONFIG: BacktestExecutionConfig = {
  initialCapital: 100,
  positionSizePct: 50,
  leverage: 5,
  slippageBps: 2,
  stopLossPct: 2,
  takeProfitPct: 4,
  trailingStopPct: 0,
  trailingActivationPct: 1,
  useExchangeFunding: true,
  riskLimits: {
    maxLeverage: 20,
    maxPositionSizePct: 100,
    maxDrawdownPct: 50,
  },
};

export function loadActiveSessionUi(): PersistedActiveSessionUi | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_SESSION_UI_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedActiveSessionUi>;
    if (!parsed || typeof parsed !== 'object') return null;
    const validTabs = ['watchlist', 'strategies', 'backtest', 'paper'] as const;
    const sidebarTab = validTabs.includes(parsed.sidebarTab as (typeof validTabs)[number])
      ? (parsed.sidebarTab as PersistedActiveSessionUi['sidebarTab'])
      : 'watchlist';
    return {
      sidebarTab,
      selectedStrategyId:
        typeof parsed.selectedStrategyId === 'string' ? parsed.selectedStrategyId : null,
      strategyParams:
        parsed.strategyParams && typeof parsed.strategyParams === 'object'
          ? parsed.strategyParams
          : {},
      strategyLifecycle:
        typeof parsed.strategyLifecycle === 'string'
          ? parsed.strategyLifecycle
          : 'validated',
      showStrategyOnChart:
        typeof parsed.showStrategyOnChart === 'boolean' ? parsed.showStrategyOnChart : true,
      backtestLimit:
        typeof parsed.backtestLimit === 'number' && parsed.backtestLimit >= 50
          ? parsed.backtestLimit
          : 300,
      backtestConfig:
        parsed.backtestConfig && typeof parsed.backtestConfig === 'object'
          ? { ...DEFAULT_EXECUTION_CONFIG, ...parsed.backtestConfig }
          : DEFAULT_EXECUTION_CONFIG,
      backtestReport:
        parsed.backtestReport &&
        typeof parsed.backtestReport === 'object' &&
        'metrics' in parsed.backtestReport
          ? parsed.backtestReport
          : null,
      paperStopBehavior:
        parsed.paperStopBehavior === 'KEEP_POSITIONS' ? 'KEEP_POSITIONS' : 'CLOSE_POSITIONS',
      showPaperMonitor: Boolean(parsed.showPaperMonitor),
    };
  } catch {
    return null;
  }
}

export function saveActiveSessionUi(state: PersistedActiveSessionUi): void {
  try {
    window.localStorage.setItem(ACTIVE_SESSION_UI_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function loadPreferences(): TerminalPreferences {
  try {
    const raw = window.localStorage.getItem(PREFERENCES_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<TerminalPreferences>;

    const market =
      typeof parsed.market === 'string' && isValidMarketId(parsed.market)
        ? parsed.market
        : DEFAULT_PREFERENCES.market;
    const symbol =
      typeof parsed.symbol === 'string' && parsed.symbol.trim().length >= 3
        ? parsed.symbol.trim().toUpperCase()
        : DEFAULT_PREFERENCES.symbol;
    const timeframe =
      typeof parsed.timeframe === 'string' && isValidTimeframe(parsed.timeframe)
        ? parsed.timeframe
        : DEFAULT_PREFERENCES.timeframe;

    const cs = parsed.chartSettings;
    const theme =
      cs?.theme === 'light' || cs?.theme === 'dark' || cs?.theme === 'system'
        ? cs.theme
        : DEFAULT_CHART_SETTINGS.theme;
    const chartSettings = {
      theme,
      upColor: typeof cs?.upColor === 'string' ? cs.upColor : DEFAULT_CHART_SETTINGS.upColor,
      downColor: typeof cs?.downColor === 'string' ? cs.downColor : DEFAULT_CHART_SETTINGS.downColor,
      showGrid: typeof cs?.showGrid === 'boolean' ? cs.showGrid : DEFAULT_CHART_SETTINGS.showGrid,
      showVolume:
        typeof cs?.showVolume === 'boolean' ? cs.showVolume : DEFAULT_CHART_SETTINGS.showVolume,
      priceScaleMode:
        cs?.priceScaleMode === 'logarithmic' ? 'logarithmic' : 'normal',
    } as const;

    return { market, symbol, timeframe, chartSettings };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: TerminalPreferences): void {
  try {
    window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function loadHorizontalLevels(market: string, symbol: string): HorizontalLevel[] {
  try {
    const raw = window.localStorage.getItem(`${DRAWINGS_KEY_PREFIX}${market}:${symbol}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is HorizontalLevel =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as HorizontalLevel).id === 'string' &&
        typeof (item as HorizontalLevel).price === 'number' &&
        Number.isFinite((item as HorizontalLevel).price) &&
        typeof (item as HorizontalLevel).color === 'string',
    );
  } catch {
    return [];
  }
}

export function saveHorizontalLevels(
  market: string,
  symbol: string,
  levels: HorizontalLevel[],
): void {
  try {
    window.localStorage.setItem(
      `${DRAWINGS_KEY_PREFIX}${market}:${symbol}`,
      JSON.stringify(levels.slice(0, 30)),
    );
  } catch {
    // Ignore storage errors
  }
}
