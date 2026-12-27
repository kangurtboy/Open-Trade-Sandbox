import { TIMEFRAMES, type Candle, type MarketId, type SymbolInfo } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import type { MarketDataProvider } from '../../providers/market-data/types.js';
import { AppError } from '../../shared/errors.js';

function createStubProvider(id: MarketId, name: string): MarketDataProvider {
  return {
    info: {
      id,
      exchange: id === 'binance-futures' ? 'binance' : 'bybit',
      name,
      marketType: 'futures',
      contractType: 'linear-perpetual',
      supportedTimeframes: TIMEFRAMES,
      defaultSymbol: 'BTCUSDT',
      status: 'active',
    },
    feeSchedule: {
      makerFeeBps: 2,
      takerFeeBps: 5,
      source: 'Stub VIP 0',
      isPublicBaseTier: true,
    },
    async fetchFundingHistory() {
      return [];
    },
    async fetchSymbols(): Promise<SymbolInfo[]> {
      return [
        {
          market: id,
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          status: 'TRADING',
          pricePrecision: 1,
          quantityPrecision: 3,
          tickSize: 0.1,
          stepSize: 0.001,
          minQty: 0.001,
          lastPrice: 95000,
          priceChangePercent24h: 1.25,
          volume24h: 1000000,
        },
        {
          market: id,
          symbol: 'SOLUSDT',
          baseAsset: 'SOL',
          quoteAsset: 'USDT',
          status: 'TRADING',
          pricePrecision: 2,
          quantityPrecision: 1,
          tickSize: 0.01,
          stepSize: 0.1,
          minQty: 0.1,
          lastPrice: 200,
        },
      ];
    },
    async fetchCandles(params): Promise<Candle[]> {
      if (params.symbol === 'TIMEOUTUSDT') {
        throw new AppError('UPSTREAM_TIMEOUT', 'Upstream timed out');
      }
      return [
        { time: 1700000000, open: 94000, high: 95200, low: 93800, close: 95000, volume: 120 },
      ];
    },
  };
}

describe('Market Data API routes', () => {
  const makeProviders = () =>
    new Map<MarketId, MarketDataProvider>([
      ['binance-futures', createStubProvider('binance-futures', 'Binance USDT-M Futures')],
      ['bybit-futures', createStubProvider('bybit-futures', 'Bybit Linear Futures')],
    ]);

  it('serves /api/v1/health and /api/v1/markets', async () => {
    const app = await createApp({ providers: makeProviders(), logger: false });

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      status: 'ok',
      markets: ['binance-futures', 'bybit-futures'],
    });

    const markets = await app.inject({ method: 'GET', url: '/api/v1/markets' });
    expect(markets.statusCode).toBe(200);
    expect(markets.json().markets).toHaveLength(2);

    await app.close();
  });

  it('serves /api/v1/symbols with caching and search filtering', async () => {
    const app = await createApp({ providers: makeProviders(), logger: false });

    const first = await app.inject({
      method: 'GET',
      url: '/api/v1/symbols?market=bybit-futures',
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().cached).toBe(false);
    expect(first.json().symbols).toHaveLength(2);

    const second = await app.inject({
      method: 'GET',
      url: '/api/v1/symbols?market=bybit-futures&search=sol',
    });
    expect(second.statusCode).toBe(200);
    expect(second.json().cached).toBe(true);
    expect(second.json().symbols).toHaveLength(1);
    expect(second.json().symbols[0].symbol).toBe('SOLUSDT');

    await app.close();
  });

  it('validates /api/v1/candles query parameters and propagates upstream errors', async () => {
    const app = await createApp({ providers: makeProviders(), logger: false });

    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/candles?market=binance-futures&symbol=btcusdt&timeframe=1h&limit=100',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().symbol).toBe('BTCUSDT');
    expect(ok.json().candles).toHaveLength(1);

    const badMarket = await app.inject({
      method: 'GET',
      url: '/api/v1/candles?market=kraken&symbol=BTCUSDT&timeframe=1h',
    });
    expect(badMarket.statusCode).toBe(400);
    expect(badMarket.json().error.code).toBe('UNSUPPORTED_MARKET');

    const badTf = await app.inject({
      method: 'GET',
      url: '/api/v1/candles?market=binance-futures&symbol=BTCUSDT&timeframe=2h',
    });
    expect(badTf.statusCode).toBe(400);
    expect(badTf.json().error.code).toBe('BAD_REQUEST');

    const timeout = await app.inject({
      method: 'GET',
      url: '/api/v1/candles?market=binance-futures&symbol=TIMEOUTUSDT&timeframe=1h',
    });
    expect(timeout.statusCode).toBe(504);
    expect(timeout.json().error.code).toBe('UPSTREAM_TIMEOUT');

    await app.close();
  });
});
