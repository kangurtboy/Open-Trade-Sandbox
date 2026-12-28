import type { Candle, MarketId, MarketInfo, SymbolInfo } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import type { MarketDataProvider } from '../../providers/market-data/types.js';

function createMockProvider(): MarketDataProvider {
  const marketInfo: MarketInfo = {
    id: 'binance-futures',
    exchange: 'binance',
    name: 'Binance USDT-M Futures',
    marketType: 'futures',
    contractType: 'linear-perpetual',
    supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    defaultSymbol: 'BTCUSDT',
    status: 'active',
  };

  const symbols: SymbolInfo[] = [
    {
      market: 'binance-futures',
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      pricePrecision: 2,
      quantityPrecision: 3,
      tickSize: 0.1,
      stepSize: 0.001,
      minQty: 0.001,
      minNotional: 5,
      status: 'TRADING',
    },
  ];

  const baseTime = 1_700_000_000;
  const candles: Candle[] = Array.from({ length: 120 }, (_, i) => {
    const price = 60_000 + Math.sin(i / 6) * 800 + i * 5;
    return {
      time: baseTime + i * 60,
      open: price,
      high: price + 50,
      low: price - 50,
      close: price + 10,
      volume: 100,
    };
  });

  return {
    info: marketInfo,
    feeSchedule: {
      makerFeeBps: 2,
      takerFeeBps: 5,
      source: 'Mock Binance Base Tier',
      isPublicBaseTier: true,
    },
    fetchSymbols: async () => symbols,
    fetchCandles: async () => candles,
    fetchFundingHistory: async () => [{ time: baseTime + 119 * 60, rate: 0.0001 }],
  };
}

describe('Paper Trading API routes (/api/v1/paper/*)', () => {
  it('supports full DEMO session lifecycle: state -> start -> pause -> resume -> tick -> stop -> reset', async () => {
    const providers = new Map<MarketId, MarketDataProvider>([
      ['binance-futures', createMockProvider()],
    ]);
    const app = await createApp({ providers, logger: false });

    try {
      // 1. Initial state
      const stateRes = await app.inject({ method: 'GET', url: '/api/v1/paper/state' });
      expect(stateRes.statusCode).toBe(200);
      const initial = stateRes.json();
      expect(initial.mode).toBe('DEMO');
      expect(initial.account.cashBalance).toBe(100);
      expect(initial.session).toBeNull();

      // 2. Start DEMO session
      const startRes = await app.inject({
        method: 'POST',
        url: '/api/v1/paper/session/start',
        payload: {
          strategyId: 'ema-crossover',
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1m',
          params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
          execution: {
            initialCapital: 100,
            positionSizePct: 50,
            leverage: 5,
            slippageBps: 2,
            useExchangeFunding: true,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
          stopBehavior: 'CLOSE_POSITIONS',
        },
      });
      expect(startRes.statusCode).toBe(200);
      const started = startRes.json();
      expect(started.mode).toBe('DEMO');
      expect(started.session.status).toBe('running');
      expect(started.session.exchangeSnapshot.fees.takerFeeBps).toBe(5);

      // 3. Pause
      const pauseRes = await app.inject({ method: 'POST', url: '/api/v1/paper/session/pause' });
      expect(pauseRes.statusCode).toBe(200);
      expect(pauseRes.json().session.status).toBe('paused');

      // 4. Resume
      const resumeRes = await app.inject({ method: 'POST', url: '/api/v1/paper/session/resume' });
      expect(resumeRes.statusCode).toBe(200);
      expect(resumeRes.json().session.status).toBe('running');

      // 5. Manual tick
      const tickRes = await app.inject({ method: 'POST', url: '/api/v1/paper/session/tick' });
      expect(tickRes.statusCode).toBe(200);
      expect(tickRes.json().mode).toBe('DEMO');

      // 6. Stop
      const stopRes = await app.inject({
        method: 'POST',
        url: '/api/v1/paper/session/stop',
        payload: { stopBehavior: 'CLOSE_POSITIONS' },
      });
      expect(stopRes.statusCode).toBe(200);
      expect(stopRes.json().session.status).toBe('stopped');

      // 7. Reset
      const resetRes = await app.inject({
        method: 'POST',
        url: '/api/v1/paper/account/reset',
        payload: { initialCapital: 200 },
      });
      expect(resetRes.statusCode).toBe(200);
      expect(resetRes.json().account.cashBalance).toBe(200);
    } finally {
      await app.close();
    }
  });
});
