export const MARKET_IDS = ['binance-futures', 'bybit-futures'] as const;
export type MarketId = (typeof MARKET_IDS)[number];

export const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

export interface MarketInfo {
  id: MarketId;
  exchange: 'binance' | 'bybit';
  name: string;
  marketType: 'futures';
  contractType: 'linear-perpetual';
  supportedTimeframes: readonly Timeframe[];
  defaultSymbol: string;
  status: 'active';
}

export interface SymbolInfo {
  market: MarketId;
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status: 'TRADING' | 'HALTED' | 'UNKNOWN';
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional?: number;
  lastPrice?: number;
  priceChangePercent24h?: number;
  volume24h?: number;
}

/**
 * Canonical normalized OHLCV candle.
 * `time` is open time in Unix seconds (UTC), matching Lightweight Charts UTCTimestamp.
 */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  timestamp: string;
  markets: MarketId[];
}

export interface MarketsResponse {
  markets: MarketInfo[];
  fetchedAt: string;
}

export interface SymbolsResponse {
  market: MarketId;
  symbols: SymbolInfo[];
  fetchedAt: string;
  cached: boolean;
}

export interface CandlesResponse {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  fetchedAt: string;
  source: string;
}

export interface ApiErrorResponse {
  error: {
    code:
      | 'BAD_REQUEST'
      | 'UNSUPPORTED_MARKET'
      | 'SYMBOL_NOT_FOUND'
      | 'UPSTREAM_TIMEOUT'
      | 'UPSTREAM_RATE_LIMIT'
      | 'UPSTREAM_ERROR'
      | 'INVALID_UPSTREAM_DATA'
      | 'INTERNAL_ERROR';
    message: string;
    details?: unknown;
  };
}

export function isValidMarketId(value: string): value is MarketId {
  return (MARKET_IDS as readonly string[]).includes(value);
}

export function isValidTimeframe(value: string): value is Timeframe {
  return (TIMEFRAMES as readonly string[]).includes(value);
}

export interface CandleSanitizationStats {
  rawCount: number;
  validCount: number;
  droppedCount: number;
  duplicateCount: number;
  clampedCount: number;
  zeroVolumeCount: number;
}

/**
 * Validates, deduplicates (latest entry wins), and sorts candles ascending by open time,
 * returning both the clean candles and sanitization diagnostics.
 */
export function normalizeCandlesWithStats(raw: readonly Candle[]): {
  candles: Candle[];
  stats: CandleSanitizationStats;
} {
  const byTime = new Map<number, Candle>();
  let droppedCount = 0;
  let duplicateCount = 0;
  let clampedCount = 0;
  let zeroVolumeCount = 0;

  for (const c of raw) {
    if (
      !Number.isFinite(c.time) ||
      c.time <= 0 ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      !Number.isFinite(c.volume) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0 ||
      c.volume < 0
    ) {
      droppedCount += 1;
      continue;
    }

    const high = Math.max(c.high, c.open, c.close, c.low);
    const low = Math.min(c.low, c.open, c.close, c.high);
    if (high !== c.high || low !== c.low) {
      clampedCount += 1;
    }
    if (c.volume === 0) {
      zeroVolumeCount += 1;
    }
    const time = Math.floor(c.time);
    if (byTime.has(time)) {
      duplicateCount += 1;
    }

    byTime.set(time, {
      time,
      open: c.open,
      high,
      low,
      close: c.close,
      volume: c.volume,
    });
  }

  const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return {
    candles,
    stats: {
      rawCount: raw.length,
      validCount: candles.length,
      droppedCount,
      duplicateCount,
      clampedCount,
      zeroVolumeCount,
    },
  };
}

/**
 * Validates, deduplicates (latest entry wins), and sorts candles ascending by open time.
 * Drops malformed entries (NaN, non-finite, negative volume, invalid OHLC bounds).
 */
export function normalizeCandles(raw: readonly Candle[]): Candle[] {
  return normalizeCandlesWithStats(raw).candles;
}

/**
 * Calculates decimal precision from a numeric step/tick size (e.g. 0.01 -> 2, 0.0001 -> 4).
 */
export function precisionFromStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  const normalized = step.toFixed(10).replace(/0+$/, '');
  const dotIdx = normalized.indexOf('.');
  if (dotIdx === -1) return 0;
  return normalized.length - dotIdx - 1;
}
