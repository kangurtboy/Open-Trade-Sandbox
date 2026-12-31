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
    {
      market: 'binance-futures',
      symbol: 'ETHUSDT',
      baseAsset: 'ETH',
      quoteAsset: 'USDT',
      pricePrecision: 2,
      quantityPrecision: 3,
      tickSize: 0.1,
      stepSize: 0.001,
      minQty: 0.001,
      minNotional: 5,
      status: 'TRADING',
    },
    {
      market: 'binance-futures',
      symbol: 'SOLUSDT',
      baseAsset: 'SOL',
      quoteAsset: 'USDT',
      pricePrecision: 2,
      quantityPrecision: 2,
      tickSize: 0.01,
      stepSize: 0.01,
      minQty: 0.01,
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

  it('runs multi-coin batch backtest (selected & random), supports coin drill-down and AI JSON export', async () => {
    const providers = new Map<MarketId, MarketDataProvider>([
      ['binance-futures', createMockProvider()],
    ]);
    const app = await createApp({ providers, logger: false });

    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/api/v1/backtests/batch/start',
        payload: {
          mode: 'selected',
          strategyId: 'ema-crossover',
          market: 'binance-futures',
          timeframe: '1h',
          limit: 180,
          params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
          symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
          execution: {
            initialCapital: 100,
            positionSizePct: 50,
            leverage: 5,
            slippageBps: 2,
            stopLossPct: 2,
            takeProfitPct: 4,
            useExchangeFunding: true,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
        },
      });
      expect(startRes.statusCode).toBe(200);
      const started = startRes.json();
      expect(started.totalSymbols).toBe(3);

      // Poll until completion
      let state = started;
      for (let attempt = 0; attempt < 40 && state.status === 'running'; attempt++) {
        await new Promise((r) => setTimeout(r, 25));
        const pollRes = await app.inject({
          method: 'GET',
          url: `/api/v1/backtests/batch/${started.id}`,
        });
        expect(pollRes.statusCode).toBe(200);
        state = pollRes.json();
      }

      expect(state.status).toBe('completed');
      expect(state.completedCount).toBe(3);
      expect(state.failedCount).toBe(0);
      expect(state.bestSymbol).toBeTruthy();
      expect(state.worstSymbol).toBeTruthy();
      expect(state.results[0].marketContext).toBeDefined();
      expect(state.results[0].exitBreakdown).toBeDefined();
      expect(state.results[0].candlesCount).toBeGreaterThan(0);

      // Coin drill-down detail
      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/v1/backtests/batch/${started.id}/coin/BTCUSDT`,
      });
      expect(detailRes.statusCode).toBe(200);
      const detail = detailRes.json();
      expect(detail.snapshot.symbol).toBe('BTCUSDT');
      expect(detail.metrics).toBeDefined();

      // AI JSON export
      const exportRes = await app.inject({
        method: 'GET',
        url: `/api/v1/backtests/batch/${started.id}/ai-export`,
      });
      expect(exportRes.statusCode).toBe(200);
      const aiExport = exportRes.json();
      expect(aiExport.exportVersion).toBe('1.0.0');
      expect(aiExport.coins.length).toBe(3);
      expect(aiExport.aggregateSummary.regimeSummary).toBeDefined();

      // Random mode test
      const randRes = await app.inject({
        method: 'POST',
        url: '/api/v1/backtests/batch/start',
        payload: {
          mode: 'random',
          randomCount: 2,
          strategyId: 'ema-crossover',
          market: 'binance-futures',
          timeframe: '1h',
          limit: 180,
          params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
          execution: {
            initialCapital: 100,
            positionSizePct: 50,
            leverage: 5,
            slippageBps: 2,
            useExchangeFunding: false,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
        },
      });
      expect(randRes.statusCode).toBe(200);
      expect(randRes.json().totalSymbols).toBe(2);
    } finally {
      await app.close();
    }
  });
});
