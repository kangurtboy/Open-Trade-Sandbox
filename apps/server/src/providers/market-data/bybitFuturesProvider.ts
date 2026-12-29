import {
  TIMEFRAMES,
  normalizeCandles,
  precisionFromStep,
  type Candle,
  type ExchangeFeeSchedule,
  type FundingRatePoint,
  type MarketInfo,
  type SymbolInfo,
  type Timeframe,
} from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import { fetchJsonWithRetry } from '../../shared/httpClient.js';
import type {
  GetCandlesParams,
  GetFundingHistoryParams,
  MarketDataProvider,
} from './types.js';

interface BybitInstrument {
  symbol: string;
  contractType?: string;
  status: string;
  baseCoin: string;
  quoteCoin: string;
  priceScale?: string;
  priceFilter?: {
    tickSize?: string;
  };
  lotSizeFilter?: {
    qtyStep?: string;
    minOrderQty?: string;
    minNotionalValue?: string;
  };
}

interface BybitResponse<T> {
  retCode: number;
  retMsg?: string;
  result?: T;
}

interface BybitTicker {
  symbol: string;
  lastPrice?: string;
  price24hPcnt?: string;
  turnover24h?: string;
}

type BybitKlineRow = [
  string, // startTime ms
  string, // open
  string, // high
  string, // low
  string, // close
  string, // volume
  ...unknown[],
];

const BYBIT_INTERVAL_MAP: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

export interface BybitFuturesProviderOptions {
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export class BybitFuturesProvider implements MarketDataProvider {
  readonly info: MarketInfo = {
    id: 'bybit-futures',
    exchange: 'bybit',
    name: 'Bybit Linear Futures',
    marketType: 'futures',
    contractType: 'linear-perpetual',
    supportedTimeframes: TIMEFRAMES,
    defaultSymbol: 'BTCUSDT',
    status: 'active',
  };

  readonly feeSchedule: ExchangeFeeSchedule = {
    makerFeeBps: 2, // 0.02%
    takerFeeBps: 5.5, // 0.055%
    source: 'Bybit Linear Futures Non-VIP (публичная базовая сетка)',
    isPublicBaseTier: true,
  };

  private readonly baseUrl: string;
  private readonly fallbackBaseUrls: string[];
  private readonly timeoutMs: number;
  private readonly fetchImpl?: typeof fetch;

  constructor(options: BybitFuturesProviderOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs;
    this.fetchImpl = options.fetchImpl;
    // Official Bybit mirror failover (api.bytick.com avoids ISP DPI throttling on api.bybit.com)
    this.fallbackBaseUrls = options.fetchImpl
      ? [this.baseUrl]
      : Array.from(new Set([this.baseUrl, 'https://api.bytick.com', 'https://api.bybit.com']));
  }

  private async fetchWithMirrorFailover<T>(
    pathAndQuery: string,
    maxRetries = 1,
  ): Promise<T> {
    let lastError: unknown;
    for (const base of this.fallbackBaseUrls) {
      try {
        return await fetchJsonWithRetry<T>(`${base}${pathAndQuery}`, {
          timeoutMs: this.timeoutMs,
          maxRetries,
          fetchImpl: this.fetchImpl,
          providerName: 'Bybit Futures',
        });
      } catch (err) {
        lastError = err;
        // Do not retry other mirrors on non-network logical HTTP 4xx errors
        if (
          err instanceof AppError &&
          err.code !== 'UPSTREAM_TIMEOUT' &&
          err.code !== 'UPSTREAM_ERROR'
        ) {
          throw err;
        }
      }
    }
    throw lastError;
  }

  async fetchSymbols(): Promise<SymbolInfo[]> {
    const [infoSettled, tickerSettled] = await Promise.allSettled([
      this.fetchWithMirrorFailover<BybitResponse<{ list?: BybitInstrument[] }>>(
        '/v5/market/instruments-info?category=linear&limit=1000',
        1,
      ),
      this.fetchWithMirrorFailover<BybitResponse<{ list?: BybitTicker[] }>>(
        '/v5/market/tickers?category=linear',
        0,
      ),
    ]);

    if (infoSettled.status === 'rejected') {
      throw infoSettled.reason;
    }

    const infoData = infoSettled.value;
    if (infoData.retCode !== 0) {
      throw new AppError(
        'UPSTREAM_ERROR',
        `Bybit Futures instruments error: ${infoData.retMsg ?? `code ${infoData.retCode}`}`,
      );
    }

    const list = infoData.result?.list;
    if (!Array.isArray(list)) {
      throw new AppError(
        'INVALID_UPSTREAM_DATA',
        'Bybit Futures instruments-info payload missing list array',
      );
    }

    const tickerMap = new Map<string, BybitTicker>();
    if (
      tickerSettled.status === 'fulfilled' &&
      tickerSettled.value.retCode === 0 &&
      Array.isArray(tickerSettled.value.result?.list)
    ) {
      for (const t of tickerSettled.value.result.list) {
        if (t && typeof t.symbol === 'string') {
          tickerMap.set(t.symbol, t);
        }
      }
    }

    const symbols: SymbolInfo[] = [];

    for (const item of list) {
      if (
        item.contractType !== 'LinearPerpetual' ||
        item.status !== 'Trading' ||
        item.quoteCoin !== 'USDT'
      ) {
        continue;
      }

      const tickSize = Number(item.priceFilter?.tickSize ?? 0.01);
      const stepSize = Number(item.lotSizeFilter?.qtyStep ?? 0.001);
      const minQty = Number(item.lotSizeFilter?.minOrderQty ?? stepSize);
      const minNotionalRaw = item.lotSizeFilter?.minNotionalValue
        ? Number(item.lotSizeFilter.minNotionalValue)
        : undefined;

      const ticker = tickerMap.get(item.symbol);
      const lastPrice = ticker?.lastPrice !== undefined ? Number(ticker.lastPrice) : undefined;
      const priceChangePercent24h =
        ticker?.price24hPcnt !== undefined ? Number(ticker.price24hPcnt) * 100 : undefined;
      const volume24h = ticker?.turnover24h !== undefined ? Number(ticker.turnover24h) : undefined;

      symbols.push({
        market: 'bybit-futures',
        symbol: item.symbol,
        baseAsset: item.baseCoin,
        quoteAsset: item.quoteCoin,
        status: 'TRADING',
        pricePrecision:
          Number.isFinite(tickSize) && tickSize > 0
            ? precisionFromStep(tickSize)
            : Number(item.priceScale ?? 2),
        quantityPrecision:
          Number.isFinite(stepSize) && stepSize > 0 ? precisionFromStep(stepSize) : 3,
        tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01,
        stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.001,
        minQty: Number.isFinite(minQty) && minQty > 0 ? minQty : 0.001,
        ...(minNotionalRaw !== undefined && Number.isFinite(minNotionalRaw)
          ? { minNotional: minNotionalRaw }
          : {}),
        ...(lastPrice !== undefined && Number.isFinite(lastPrice) ? { lastPrice } : {}),
        ...(priceChangePercent24h !== undefined && Number.isFinite(priceChangePercent24h)
          ? { priceChangePercent24h }
          : {}),
        ...(volume24h !== undefined && Number.isFinite(volume24h) ? { volume24h } : {}),
      });
    }

    symbols.sort((a, b) => {
      const volDiff = (b.volume24h ?? 0) - (a.volume24h ?? 0);
      if (volDiff !== 0) return volDiff;
      return a.symbol.localeCompare(b.symbol);
    });

    return symbols;
  }

  async fetchCandles(params: GetCandlesParams): Promise<Candle[]> {
    const query = new URLSearchParams({
      category: 'linear',
      symbol: params.symbol.toUpperCase(),
      interval: BYBIT_INTERVAL_MAP[params.timeframe],
      limit: String(params.limit),
    });

    if (params.startTimeMs !== undefined) {
      query.set('start', String(params.startTimeMs));
    }
    if (params.endTimeMs !== undefined) {
      query.set('end', String(params.endTimeMs));
    }

    const payload = await this.fetchWithMirrorFailover<
      BybitResponse<{ list?: BybitKlineRow[] }>
    >(`/v5/market/kline?${query.toString()}`, 1);

    if (payload.retCode !== 0) {
      const msg = payload.retMsg ?? `code ${payload.retCode}`;
      if (msg.toLowerCase().includes('symbol') || payload.retCode === 10001) {
        throw new AppError('SYMBOL_NOT_FOUND', `Bybit Futures symbol error: ${msg}`);
      }
      throw new AppError('UPSTREAM_ERROR', `Bybit Futures kline error: ${msg}`);
    }

    const list = payload.result?.list;
    if (!Array.isArray(list)) {
      throw new AppError(
        'INVALID_UPSTREAM_DATA',
        'Bybit Futures kline payload missing list array',
      );
    }

    const parsed: Candle[] = [];
    for (const row of list) {
      if (!Array.isArray(row) || row.length < 6) continue;
      parsed.push({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }

    return normalizeCandles(parsed);
  }

  async fetchFundingHistory(params: GetFundingHistoryParams): Promise<FundingRatePoint[]> {
    const query = new URLSearchParams({
      category: 'linear',
      symbol: params.symbol.toUpperCase(),
      limit: String(Math.min(params.limit ?? 200, 200)),
    });
    if (params.startTimeMs !== undefined) query.set('startTime', String(params.startTimeMs));
    if (params.endTimeMs !== undefined) query.set('endTime', String(params.endTimeMs));

    const payload = await this.fetchWithMirrorFailover<
      BybitResponse<{
        list?: Array<{ fundingRate?: string; fundingRateTimestamp?: string }>;
      }>
    >(`/v5/market/funding/history?${query.toString()}`, 0);

    if (payload.retCode !== 0 || !Array.isArray(payload.result?.list)) return [];

    const byTime = new Map<number, FundingRatePoint>();
    for (const row of payload.result.list) {
      const timeSec = Math.floor(Number(row.fundingRateTimestamp) / 1000);
      const rate = Number(row.fundingRate);
      if (Number.isFinite(timeSec) && timeSec > 0 && Number.isFinite(rate)) {
        byTime.set(timeSec, { time: timeSec, rate });
      }
    }

    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }
}
