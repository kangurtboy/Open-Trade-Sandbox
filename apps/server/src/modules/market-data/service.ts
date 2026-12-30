import {
  TIMEFRAME_MS,
  normalizeCandles,
  type Candle,
  type CandlesResponse,
  type ExchangeFeeSchedule,
  type FundingRatePoint,
  type MarketId,
  type MarketInfo,
  type MarketsResponse,
  type MarketSpecsResponse,
  type SymbolInfo,
  type SymbolsResponse,
  type Timeframe,
} from '@ots/shared';
import type { MarketDataProvider } from '../../providers/market-data/types.js';
import type { DiagnosticLogger } from '../../shared/diagnosticLogger.js';
import { AppError } from '../../shared/errors.js';
import { JsonFileStore } from '../../shared/stateStore.js';

interface SymbolsCacheEntry {
  symbols: SymbolInfo[];
  fetchedAt: string;
  expiresAt: number;
}

interface CandleSeriesBuffer {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  updatedAtMs: number;
  fetchedAt: string;
  source: string;
}

const CANDLES_FRESH_TTL_MS = 4_000;
const MAX_BUFFER_CANDLES = 5_000;
const MAX_PERSISTED_SERIES = 40;
const EXCHANGE_PAGE_LIMIT = 1_000;

export class MarketDataService {
  private readonly symbolsCache = new Map<MarketId, SymbolsCacheEntry>();
  private readonly inFlightSymbols = new Map<MarketId, Promise<SymbolsResponse>>();
  private readonly seriesBuffers = new Map<string, CandleSeriesBuffer>();
  private readonly inFlightCandles = new Map<string, Promise<CandlesResponse>>();
  private readonly diskSymbolsStore: JsonFileStore<Record<string, SymbolsCacheEntry>>;
  private readonly diskCandlesStore: JsonFileStore<Record<string, CandleSeriesBuffer>>;
  private persistCandlesTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly providers: Map<MarketId, MarketDataProvider>,
    private readonly symbolsCacheTtlMs: number,
    dataDir?: string | null,
    private readonly diagLogger?: DiagnosticLogger,
  ) {
    this.diskSymbolsStore = new JsonFileStore<Record<string, SymbolsCacheEntry>>(
      dataDir,
      'symbols-cache.json',
    );
    this.diskCandlesStore = new JsonFileStore<Record<string, CandleSeriesBuffer>>(
      dataDir,
      'candles-cache.json',
    );

    const persistedSymbols = this.diskSymbolsStore.load();
    if (persistedSymbols) {
      const now = Date.now();
      for (const [marketId, entry] of Object.entries(persistedSymbols)) {
        if (entry && Array.isArray(entry.symbols) && entry.symbols.length > 0) {
          this.symbolsCache.set(marketId as MarketId, {
            symbols: entry.symbols,
            fetchedAt: entry.fetchedAt,
            expiresAt: Math.max(entry.expiresAt, now + 120_000),
          });
        }
      }
    }

    const persistedCandles = this.diskCandlesStore.load();
    if (persistedCandles) {
      for (const [key, buf] of Object.entries(persistedCandles)) {
        if (buf && Array.isArray(buf.candles) && buf.candles.length >= 10) {
          this.seriesBuffers.set(key, {
            ...buf,
            candles: normalizeCandles(buf.candles).slice(-MAX_BUFFER_CANDLES),
          });
        }
      }
    }
  }

  private persistSymbolsToDisk(): void {
    const record: Record<string, SymbolsCacheEntry> = {};
    for (const [k, v] of this.symbolsCache.entries()) {
      record[k] = v;
    }
    this.diskSymbolsStore.save(record);
  }

  private schedulePersistCandlesToDisk(immediate = false): void {
    const flush = () => {
      this.persistCandlesTimer = null;
      const sorted = Array.from(this.seriesBuffers.entries())
        .sort((a, b) => b[1].updatedAtMs - a[1].updatedAtMs)
        .slice(0, MAX_PERSISTED_SERIES);
      const record: Record<string, CandleSeriesBuffer> = {};
      for (const [k, v] of sorted) {
        record[k] = v;
      }
      this.diskCandlesStore.save(record);
    };

    if (immediate) {
      if (this.persistCandlesTimer !== null) {
        clearTimeout(this.persistCandlesTimer);
        this.persistCandlesTimer = null;
      }
      flush();
      return;
    }

    if (this.persistCandlesTimer !== null) return;
    this.persistCandlesTimer = setTimeout(flush, 2_500);
    if (typeof this.persistCandlesTimer.unref === 'function') {
      this.persistCandlesTimer.unref();
    }
  }

  private mergeIntoSeriesBuffer(params: {
    market: MarketId;
    symbol: string;
    timeframe: Timeframe;
    incoming: Candle[];
    source: string;
    immediateDiskFlush?: boolean;
  }): CandleSeriesBuffer {
    const normalizedSymbol = params.symbol.trim().toUpperCase();
    const seriesKey = `${params.market}:${normalizedSymbol}:${params.timeframe}`;
    const existing = this.seriesBuffers.get(seriesKey);

    const byTime = new Map<number, Candle>();
    if (existing) {
      for (const c of existing.candles) {
        byTime.set(c.time, c);
      }
    }
    for (const c of normalizeCandles(params.incoming)) {
      byTime.set(c.time, c);
    }

    const merged = Array.from(byTime.values())
      .sort((a, b) => a.time - b.time)
      .slice(-MAX_BUFFER_CANDLES);

    const now = Date.now();
    const next: CandleSeriesBuffer = {
      market: params.market,
      symbol: normalizedSymbol,
      timeframe: params.timeframe,
      candles: merged,
      updatedAtMs: now,
      fetchedAt: new Date(now).toISOString(),
      source: params.source,
    };
    this.seriesBuffers.set(seriesKey, next);
    this.schedulePersistCandlesToDisk(Boolean(params.immediateDiskFlush));
    return next;
  }

  /**
   * Accepts browser-fetched or WebSocket-streamed candles so Backtest, Strategy Evaluate,
   * and DEMO Paper Trading have instant 0ms warm data even when Node upstream is ISP-throttled.
   */
  public ingestCandles(params: {
    market: MarketId;
    symbol: string;
    timeframe: Timeframe;
    candles: Candle[];
    source?: string;
  }): { stored: number } {
    this.getProvider(params.market);
    if (!Array.isArray(params.candles) || params.candles.length === 0) {
      return { stored: 0 };
    }
    const existingKey = `${params.market}:${params.symbol.trim().toUpperCase()}:${params.timeframe}`;
    const existingBuf = this.seriesBuffers.get(existingKey);
    // Do not create a 1-candle stub buffer from a live WebSocket tick before historical candles exist!
    if (
      params.candles.length < 5 &&
      params.source === 'Live WebSocket Stream' &&
      (!existingBuf || existingBuf.candles.length < 15)
    ) {
      return { stored: existingBuf?.candles.length ?? 0 };
    }
    const hadExisting = existingBuf !== undefined;
    const buf = this.mergeIntoSeriesBuffer({
      market: params.market,
      symbol: params.symbol,
      timeframe: params.timeframe,
      incoming: params.candles,
      source: params.source ?? 'Browser Live Sync',
      immediateDiskFlush: !hadExisting || params.candles.length >= 100,
    });
    return { stored: buf.candles.length };
  }

  /**
   * Warms the server symbol catalog from browser direct exchange fetch while preserving
   * exact exchangeInfo tickSize/stepSize metadata whenever already known.
   */
  public ingestSymbols(market: MarketId, incoming: SymbolInfo[]): { stored: number } {
    this.getProvider(market);
    if (!Array.isArray(incoming) || incoming.length === 0) {
      return { stored: 0 };
    }

    const existing = this.symbolsCache.get(market);
    const existingMap = new Map<string, SymbolInfo>();
    if (existing) {
      for (const s of existing.symbols) {
        existingMap.set(s.symbol, s);
      }
    }

    const mergedMap = new Map<string, SymbolInfo>(existingMap);
    for (const item of incoming) {
      const sym = item.symbol.trim().toUpperCase();
      const prev = existingMap.get(sym);
      if (prev) {
        mergedMap.set(sym, {
          ...prev,
          ...(item.lastPrice !== undefined ? { lastPrice: item.lastPrice } : {}),
          ...(item.priceChangePercent24h !== undefined
            ? { priceChangePercent24h: item.priceChangePercent24h }
            : {}),
          ...(item.volume24h !== undefined ? { volume24h: item.volume24h } : {}),
        });
      } else {
        mergedMap.set(sym, { ...item, market, symbol: sym });
      }
    }

    const merged = Array.from(mergedMap.values()).sort(
      (a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0) || a.symbol.localeCompare(b.symbol),
    );

    this.symbolsCache.set(market, {
      symbols: merged,
      fetchedAt: new Date().toISOString(),
      expiresAt: Date.now() + this.symbolsCacheTtlMs,
    });
    this.persistSymbolsToDisk();
    return { stored: merged.length };
  }

  listMarkets(): MarketsResponse {
    const markets: MarketInfo[] = Array.from(this.providers.values()).map((p) => p.info);
    return {
      markets,
      fetchedAt: new Date().toISOString(),
    };
  }

  getSupportedMarketIds(): MarketId[] {
    return Array.from(this.providers.keys());
  }

  private getProvider(market: MarketId): MarketDataProvider {
    const provider = this.providers.get(market);
    if (!provider) {
      throw new AppError('UNSUPPORTED_MARKET', `Market "${market}" is not supported`);
    }
    return provider;
  }

  async getSymbols(market: MarketId, options?: { forceRefresh?: boolean }): Promise<SymbolsResponse> {
    const provider = this.getProvider(market);
    const now = Date.now();
    const cached = this.symbolsCache.get(market);

    if (!options?.forceRefresh && cached && cached.expiresAt > now) {
      return {
        market,
        symbols: cached.symbols,
        fetchedAt: cached.fetchedAt,
        cached: true,
      };
    }

    const existingFlight = this.inFlightSymbols.get(market);
    if (!options?.forceRefresh && existingFlight) {
      return existingFlight;
    }

    const startedAt = Date.now();
    const flight = provider
      .fetchSymbols()
      .then((symbols): SymbolsResponse => {
        const fetchedAt = new Date().toISOString();
        this.symbolsCache.set(market, {
          symbols,
          fetchedAt,
          expiresAt: Date.now() + this.symbolsCacheTtlMs,
        });
        this.persistSymbolsToDisk();
        const durationMs = Date.now() - startedAt;
        if (durationMs > 3000) {
          this.diagLogger?.log({
            level: 'info',
            source: 'upstream',
            event: 'SLOW_SYMBOLS_FETCH',
            durationMs,
            details: { market, count: symbols.length },
          });
        }
        return { market, symbols, fetchedAt, cached: false };
      })
      .catch((err: unknown) => {
        const durationMs = Date.now() - startedAt;
        this.diagLogger?.log({
          level: 'error',
          source: 'upstream',
          event: 'SYMBOLS_FETCH_FAILED',
          durationMs,
          details: {
            market,
            error: err instanceof Error ? err.message : String(err),
          },
        });
        if (cached && cached.symbols.length > 0) {
          return {
            market,
            symbols: cached.symbols,
            fetchedAt: cached.fetchedAt,
            cached: true,
          };
        }
        throw err;
      })
      .finally(() => {
        this.inFlightSymbols.delete(market);
      });

    this.inFlightSymbols.set(market, flight);
    return flight;
  }

  async getCandles(params: {
    market: MarketId;
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    startTimeMs?: number;
    endTimeMs?: number;
    cacheOnly?: boolean;
  }): Promise<CandlesResponse> {
    const provider = this.getProvider(params.market);
    const normalizedSymbol = params.symbol.trim().toUpperCase();
    const hasCustomRange = params.startTimeMs !== undefined || params.endTimeMs !== undefined;
    const seriesKey = `${params.market}:${normalizedSymbol}:${params.timeframe}`;
    const now = Date.now();

    if (!hasCustomRange) {
      const buf = this.seriesBuffers.get(seriesKey);

      if (params.cacheOnly) {
        if (buf && buf.candles.length >= Math.min(params.limit, 20) && now - buf.updatedAtMs <= 30_000) {
          return {
            market: params.market,
            symbol: normalizedSymbol,
            timeframe: params.timeframe,
            candles: buf.candles.slice(-params.limit),
            fetchedAt: buf.fetchedAt,
            source: `${buf.source} (Warm Cache)`,
          };
        }
        throw new AppError('SYMBOL_NOT_FOUND', 'No fresh cached candles yet');
      }

      // Instant 0ms hit when buffer already covers requested limit and was refreshed within 4s
      if (buf && buf.candles.length >= params.limit && now - buf.updatedAtMs <= CANDLES_FRESH_TTL_MS) {
        return {
          market: params.market,
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          candles: buf.candles.slice(-params.limit),
          fetchedAt: buf.fetchedAt,
          source: buf.source,
        };
      }
    }

    const flightKey = hasCustomRange
      ? `${seriesKey}:${params.limit}:${params.startTimeMs ?? ''}:${params.endTimeMs ?? ''}`
      : `${seriesKey}:${params.limit}`;

    const existingFlight = this.inFlightCandles.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const buf = !hasCustomRange ? this.seriesBuffers.get(seriesKey) : undefined;
    const tfMs = TIMEFRAME_MS[params.timeframe];
    // Delta optimization: if we already have >= limit historical bars and gap is <= 8 bars,
    // only request 10 latest bars (~700 bytes) instead of re-downloading 300-500 bars (50 KB)!
    const canDeltaFetch =
      !hasCustomRange &&
      buf !== undefined &&
      buf.candles.length >= params.limit &&
      now - buf.updatedAtMs <= Math.max(60_000, tfMs * 8);
    const upstreamLimit = canDeltaFetch ? Math.min(params.limit, 10) : params.limit;

    const startedAt = Date.now();
    const fetchUpstreamCandles = async (): Promise<Candle[]> => {
      if (hasCustomRange || upstreamLimit <= EXCHANGE_PAGE_LIMIT) {
        return provider.fetchCandles({
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          limit: upstreamLimit,
          startTimeMs: params.startTimeMs,
          endTimeMs: params.endTimeMs,
        });
      }

      // Paginate backwards in chunks of 1000 up to 5000 candles for statistically valid backtests
      const collected = new Map<number, Candle>();
      let cursorEndTimeMs: number | undefined;
      const maxPages = Math.min(5, Math.ceil(upstreamLimit / EXCHANGE_PAGE_LIMIT));

      for (let page = 0; page < maxPages && collected.size < upstreamLimit; page++) {
        const remaining = upstreamLimit - collected.size;
        const pageLimit = Math.min(EXCHANGE_PAGE_LIMIT, remaining);
        const batch = await provider.fetchCandles({
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          limit: pageLimit,
          endTimeMs: cursorEndTimeMs,
        });
        if (batch.length === 0) break;
        const sizeBefore = collected.size;
        for (const c of batch) {
          collected.set(c.time, c);
        }
        if (collected.size === sizeBefore || batch.length < Math.min(pageLimit, 50)) {
          break;
        }
        const earliestSec = batch[0]!.time;
        cursorEndTimeMs = earliestSec * 1000 - 1;
      }

      return normalizeCandles(Array.from(collected.values())).slice(-upstreamLimit);
    };

    const flight = fetchUpstreamCandles()
      .then((candles): CandlesResponse => {
        const durationMs = Date.now() - startedAt;
        if (durationMs > 3000) {
          this.diagLogger?.log({
            level: 'warn',
            source: 'upstream',
            event: 'SLOW_CANDLES_FETCH',
            durationMs,
            details: {
              market: params.market,
              symbol: normalizedSymbol,
              timeframe: params.timeframe,
              limit: upstreamLimit,
              requestedLimit: params.limit,
            },
          });
        }

        if (hasCustomRange) {
          return {
            market: params.market,
            symbol: normalizedSymbol,
            timeframe: params.timeframe,
            candles,
            fetchedAt: new Date().toISOString(),
            source: provider.info.name,
          };
        }

        const mergedBuf = this.mergeIntoSeriesBuffer({
          market: params.market,
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          incoming: candles,
          source: provider.info.name,
          immediateDiskFlush: !canDeltaFetch,
        });

        return {
          market: params.market,
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          candles: mergedBuf.candles.slice(-params.limit),
          fetchedAt: mergedBuf.fetchedAt,
          source: provider.info.name,
        };
      })
      .catch((err: unknown) => {
        const durationMs = Date.now() - startedAt;
        this.diagLogger?.log({
          level: 'error',
          source: 'upstream',
          event: 'CANDLES_FETCH_FAILED',
          durationMs,
          details: {
            market: params.market,
            symbol: normalizedSymbol,
            timeframe: params.timeframe,
            error: err instanceof Error ? err.message : String(err),
          },
        });

        // Stale-if-error resilience: if buffer already holds candles for this series,
        // keep Backtest, Strategy Preview & DEMO alive rather than failing with 504!
        const fallbackBuf = !hasCustomRange ? this.seriesBuffers.get(seriesKey) : undefined;
        if (fallbackBuf && fallbackBuf.candles.length > 0) {
          this.diagLogger?.log({
            level: 'warn',
            source: 'server',
            event: 'CANDLES_SERVED_FROM_WARM_BUFFER',
            details: {
              market: params.market,
              symbol: normalizedSymbol,
              timeframe: params.timeframe,
              bufferedCount: fallbackBuf.candles.length,
            },
          });
          return {
            market: params.market,
            symbol: normalizedSymbol,
            timeframe: params.timeframe,
            candles: fallbackBuf.candles.slice(-params.limit),
            fetchedAt: fallbackBuf.fetchedAt,
            source: `${fallbackBuf.source} (Buffer Fallback)`,
          };
        }

        throw err;
      })
      .finally(() => {
        this.inFlightCandles.delete(flightKey);
      });

    this.inFlightCandles.set(flightKey, flight);

    // Stale-While-Revalidate (SWR): if buffer already has >= limit bars from recent minutes,
    // serve instantly in ~2ms while delta refresh completes asynchronously in background!
    if (
      !hasCustomRange &&
      buf !== undefined &&
      buf.candles.length >= params.limit &&
      now - buf.updatedAtMs <= Math.max(5 * 60_000, tfMs * 4)
    ) {
      void flight.catch(() => {});
      return {
        market: params.market,
        symbol: normalizedSymbol,
        timeframe: params.timeframe,
        candles: buf.candles.slice(-params.limit),
        fetchedAt: buf.fetchedAt,
        source: buf.source,
      };
    }

    return flight;
  }

  getFeeSchedule(market: MarketId): ExchangeFeeSchedule {
    return this.getProvider(market).feeSchedule;
  }

  async getFundingHistory(params: {
    market: MarketId;
    symbol: string;
    startTimeMs?: number;
    endTimeMs?: number;
    limit?: number;
  }): Promise<FundingRatePoint[]> {
    const provider = this.getProvider(params.market);
    return provider.fetchFundingHistory({
      symbol: params.symbol.trim().toUpperCase(),
      startTimeMs: params.startTimeMs,
      endTimeMs: params.endTimeMs,
      limit: params.limit,
    });
  }

  async getMarketSpecs(market: MarketId, symbol: string): Promise<MarketSpecsResponse> {
    const provider = this.getProvider(market);
    const normalizedSymbol = symbol.trim().toUpperCase();

    const cachedSymbols = this.symbolsCache.get(market)?.symbols ?? null;
    if (!cachedSymbols) {
      void this.getSymbols(market).catch(() => {});
    }

    // Cap funding rate lookup to 2.5s so switching coins or starting DEMO never stalls on ISP-throttled upstream
    const fundingHistory = await Promise.race([
      provider
        .fetchFundingHistory({ symbol: normalizedSymbol, limit: 5 })
        .catch((): FundingRatePoint[] => []),
      new Promise<FundingRatePoint[]>((resolve) => setTimeout(() => resolve([]), 2_500)),
    ]);

    const symInfo = cachedSymbols?.find((s) => s.symbol === normalizedSymbol);
    const latestFundingRate =
      fundingHistory.length > 0 ? (fundingHistory[fundingHistory.length - 1] ?? null) : null;

    return {
      market,
      symbol: normalizedSymbol,
      fees: provider.feeSchedule,
      latestFundingRate,
      tickSize: symInfo?.tickSize ?? 0.01,
      stepSize: symInfo?.stepSize ?? 0.001,
      minQty: symInfo?.minQty ?? 0.001,
      ...(symInfo?.minNotional !== undefined ? { minNotional: symInfo.minNotional } : {}),
      fetchedAt: new Date().toISOString(),
    };
  }
}
