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
import { AppError } from '../../shared/errors.js';

interface SymbolsCacheEntry {
  symbols: SymbolInfo[];
  fetchedAt: string;
  expiresAt: number;
}

export class MarketDataService {
  private readonly symbolsCache = new Map<MarketId, SymbolsCacheEntry>();

  constructor(
    private readonly providers: Map<MarketId, MarketDataProvider>,
    private readonly symbolsCacheTtlMs: number,
  ) {}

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

    const symbols = await provider.fetchSymbols();
    const fetchedAt = new Date().toISOString();
    this.symbolsCache.set(market, {
      symbols,
      fetchedAt,
      expiresAt: now + this.symbolsCacheTtlMs,
    });

    return {
      market,
      symbols,
      fetchedAt,
      cached: false,
    };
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

    const candles = await provider.fetchCandles({
      symbol: normalizedSymbol,
      timeframe: params.timeframe,
      limit: params.limit,
      startTimeMs: params.startTimeMs,
      endTimeMs: params.endTimeMs,
    });

    return {
      market: params.market,
      symbol: normalizedSymbol,
      timeframe: params.timeframe,
      candles,
      fetchedAt: new Date().toISOString(),
      source: provider.info.name,
    };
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

    const [symbolsRes, fundingHistory] = await Promise.all([
      this.getSymbols(market).catch(() => null),
      provider
        .fetchFundingHistory({ symbol: normalizedSymbol, limit: 5 })
        .catch((): FundingRatePoint[] => []),
    ]);

    const symInfo = symbolsRes?.symbols.find((s) => s.symbol === normalizedSymbol);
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
