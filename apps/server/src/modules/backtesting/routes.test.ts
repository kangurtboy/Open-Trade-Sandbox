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
  const candles: Candle[] = Array.from({ length: 180 }, (_, i) => {
    const price = 60_000 + Math.sin(i / 8) * 1_200 + i * 8;
    return {
      time: baseTime + i * 3600,
      open: price,
      high: price + 120,
      low: price - 120,
      close: price + Math.cos(i / 4) * 60,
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
    fetchFundingHistory: async () => [{ time: baseTime + 100 * 3600, rate: 0.0001 }],
  };
}

describe('Backtesting compare & parameter sweep API routes', () => {
  it('compares all built-in strategies and runs parameter sweep deterministically', async () => {
    const providers = new Map<MarketId, MarketDataProvider>([
      ['binance-futures', createMockProvider()],
    ]);
    const app = await createApp({ providers, logger: false });

    try {
      const compareRes = await app.inject({
        method: 'POST',
        url: '/api/v1/backtests/compare',
        payload: {
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1h',
          limit: 180,
          execution: {
            initialCapital: 100,
            positionSizePct: 50,
            leverage: 5,
            slippageBps: 2,
            useExchangeFunding: true,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
        },
      });
      expect(compareRes.statusCode).toBe(200);
      const compare = compareRes.json();
      expect(compare.results.length).toBe(4);
      // Sorted descending by netPnl
      for (let i = 1; i < compare.results.length; i++) {
        expect(compare.results[i - 1].metrics.netPnl).toBeGreaterThanOrEqual(
          compare.results[i].metrics.netPnl,
        );
      }

      const sweepRes = await app.inject({
        method: 'POST',
        url: '/api/v1/backtests/sweep',
        payload: {
          strategyId: 'ema-crossover',
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1h',
          limit: 180,
          baseParams: { slowPeriod: 21, direction: 'both' },
          paramKey: 'fastPeriod',
          values: [5, 7, 9, 12, 15],
          execution: {
            initialCapital: 100,
            positionSizePct: 50,
            leverage: 5,
            slippageBps: 2,
            useExchangeFunding: true,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
        },
      });
      expect(sweepRes.statusCode).toBe(200);
      const sweep = sweepRes.json();
      expect(sweep.results.length).toBe(5);
      expect(sweep.paramKey).toBe('fastPeriod');
      for (let i = 1; i < sweep.results.length; i++) {
        expect(sweep.results[i - 1].metrics.netPnl).toBeGreaterThanOrEqual(
          sweep.results[i].metrics.netPnl,
        );
      }
    } finally {
      await app.close();
    }
  });
});
