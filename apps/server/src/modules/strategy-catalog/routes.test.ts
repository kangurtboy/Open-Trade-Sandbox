import { TIMEFRAMES, type Candle, type MarketId } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import type { MarketDataProvider } from '../../providers/market-data/types.js';

function createTrendProvider(): MarketDataProvider {
  const closes = [
    100, 99, 98, 97, 96, 95, 96, 98, 101, 105, 110, 113, 111, 106, 100, 94, 91, 95, 101, 107, 112,
    115, 112, 107, 102,
  ];
  const candles: Candle[] = closes.map((c, idx) => ({
    time: 1700000000 + idx * 3600,
    open: c,
    high: c * 1.005,
    low: c * 0.995,
    close: c,
    volume: 100,
  }));

  return {
    info: {
      id: 'binance-futures',
      exchange: 'binance',
      name: 'Binance USDT-M Futures',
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
    async fetchSymbols() {
      return [];
    },
    async fetchCandles() {
      return candles;
    },
  };
}

describe('Strategy API routes', () => {
  it('lists strategies, validates params, and evaluates EMA Crossover on candles', async () => {
    const providers = new Map<MarketId, MarketDataProvider>([
      ['binance-futures', createTrendProvider()],
    ]);
    const app = await createApp({ providers, logger: false });

    const listRes = await app.inject({ method: 'GET', url: '/api/v1/strategies' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().strategies).toHaveLength(4);
    expect(listRes.json().strategies.map((s: { id: string }) => s.id)).toEqual([
      'ema-crossover',
      'rsi-mean-reversion',
      'macd-signal',
      'grid-trading',
    ]);

    const badVal = await app.inject({
      method: 'POST',
      url: '/api/v1/strategies/validate',
      payload: { strategyId: 'ema-crossover', params: { fastPeriod: 50, slowPeriod: 20 } },
    });
    expect(badVal.statusCode).toBe(200);
    expect(badVal.json().valid).toBe(false);

    const evalRes = await app.inject({
      method: 'POST',
      url: '/api/v1/strategies/evaluate',
      payload: {
        strategyId: 'ema-crossover',
        market: 'binance-futures',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        params: { fastPeriod: 3, slowPeriod: 6, direction: 'both' },
      },
    });
    expect(evalRes.statusCode).toBe(200);
    const body = evalRes.json();
    expect(body.strategyId).toBe('ema-crossover');
    expect(body.overlays).toHaveLength(2);
    expect(body.intents.length).toBeGreaterThanOrEqual(2);

    await app.close();
  });
});
