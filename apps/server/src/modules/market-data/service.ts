import type {
  CandlesResponse,
  ExchangeFeeSchedule,
  FundingRatePoint,
  MarketId,
  MarketInfo,
  MarketsResponse,
  MarketSpecsResponse,
  SymbolInfo,
  SymbolsResponse,
  Timeframe,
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

interface CandlesCacheEntry {
  response: CandlesResponse;
  expiresAt: number;
}

const CANDLES_SHORT_CACHE_TTL_MS = 2_500;

export class MarketDataService {
  private readonly symbolsCache = new Map<MarketId, SymbolsCacheEntry>();
  private readonly inFlightSymbols = new Map<MarketId, Promise<SymbolsResponse>>();
  private readonly candlesCache = new Map<string, CandlesCacheEntry>();
  private readonly inFlightCandles = new Map<string, Promise<CandlesResponse>>();
  private readonly diskSymbolsStore: JsonFileStore<Record<string, SymbolsCacheEntry>>;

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
    const persisted = this.diskSymbolsStore.load();
    if (persisted) {
      const now = Date.now();
      for (const [marketId, entry] of Object.entries(persisted)) {
        if (entry && Array.isArray(entry.symbols) && entry.symbols.length > 0) {
          this.symbolsCache.set(marketId as MarketId, {
            symbols: entry.symbols,
            fetchedAt: entry.fetchedAt,
            // Give disk-hydrated symbols at least 60s grace so startup is instant, then refresh cleanly
            expiresAt: Math.max(entry.expiresAt, now + 60_000),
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

    // In-flight deduplication prevents parallel multi-MB downloads of exchangeInfo!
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
        // Stale-if-error fallback: if we have older cached symbols on disk/memory, serve them rather than failing!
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
  }): Promise<CandlesResponse> {
    const provider = this.getProvider(params.market);
    const normalizedSymbol = params.symbol.trim().toUpperCase();
    const cacheKey = `${params.market}:${normalizedSymbol}:${params.timeframe}:${params.limit}:${params.startTimeMs ?? ''}:${params.endTimeMs ?? ''}`;
    const now = Date.now();

    const hit = this.candlesCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return hit.response;
    }

    const existingFlight = this.inFlightCandles.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }

    const startedAt = Date.now();
    const flight = provider
      .fetchCandles({
        symbol: normalizedSymbol,
        timeframe: params.timeframe,
        limit: params.limit,
        startTimeMs: params.startTimeMs,
        endTimeMs: params.endTimeMs,
      })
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
              limit: params.limit,
            },
          });
        }
        const response: CandlesResponse = {
          market: params.market,
          symbol: normalizedSymbol,
          timeframe: params.timeframe,
          candles,
          fetchedAt: new Date().toISOString(),
          source: provider.info.name,
        };
        this.candlesCache.set(cacheKey, {
          response,
          expiresAt: Date.now() + CANDLES_SHORT_CACHE_TTL_MS,
        });
        return response;
      })
      .catch((err: unknown) => {
        this.diagLogger?.log({
          level: 'error',
          source: 'upstream',
          event: 'CANDLES_FETCH_FAILED',
          durationMs: Date.now() - startedAt,
          details: {
            market: params.market,
            symbol: normalizedSymbol,
            timeframe: params.timeframe,
            error: err instanceof Error ? err.message : String(err),
          },
        });
        throw err;
      })
      .finally(() => {
        this.inFlightCandles.delete(cacheKey);
      });

    this.inFlightCandles.set(cacheKey, flight);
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

    // Use already-cached symbols immediately without blocking on a 3MB cold download;
    // trigger background symbol warm-up if cache is empty.
    const cachedSymbols = this.symbolsCache.get(market)?.symbols ?? null;
    if (!cachedSymbols) {
      void this.getSymbols(market).catch(() => {});
    }

    const fundingHistory = await provider
      .fetchFundingHistory({ symbol: normalizedSymbol, limit: 5 })
      .catch((): FundingRatePoint[] => []);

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
