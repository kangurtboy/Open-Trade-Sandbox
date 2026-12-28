import type { Candle, MarketId, MarketInfo, SymbolInfo } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import type { MarketDataProvider } from '../../providers/market-data/types.js';
import { evaluateCustomStrategyInSandbox } from './sandbox.js';
import { STRATEGY_LAB_TEMPLATES } from './templates.js';

function makeCandles(count = 120): Candle[] {
  const base = 1_700_000_000;
  return Array.from({ length: count }, (_, i) => {
    const price = 50_000 + Math.sin(i / 7) * 1_500 + i * 10;
    return {
      time: base + i * 3600,
      open: price,
      high: price + 150,
      low: price - 150,
      close: price + Math.cos(i / 5) * 80,
      volume: 100 + (i % 5) * 40,
    };
  });
}

describe('Strategy Lab Sandbox security & determinism', () => {
  it('blocks forbidden globals, prototype escapes, Date, Math.random, and infinite loops', () => {
    const candles = makeCandles(30);

    const maliciousSamples = [
      'function onCandle(ctx) { return process.env; }',
      'function onCandle(ctx) { require("fs"); }',
      'function onCandle(ctx) { fetch("https://evil.test"); }',
      'function onCandle(ctx) { ({}).constructor.constructor("return 1")(); }',
      'function onCandle(ctx) { if (Math.random() > 0.5) ctx.emit("ENTER_LONG"); }',
      'function onCandle(ctx) { const d = Date.now(); }',
    ];

    for (const code of maliciousSamples) {
      const res = evaluateCustomStrategyInSandbox({
        strategyId: 'mal',
        strategyVersion: '1.0.0',
        code,
        candles,
      });
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBeGreaterThan(0);
    }

    // Infinite loop must be terminated by VM timeout
    const loopRes = evaluateCustomStrategyInSandbox({
      strategyId: 'loop',
      strategyVersion: '1.0.0',
      code: 'function onCandle(ctx) { while (true) {} }',
      candles,
    });
    expect(loopRes.valid).toBe(false);
    expect(loopRes.errors[0]).toMatch(/timed out/i);
  });

  it('executes built-in Lab templates deterministically and without look-ahead bias', () => {
    const candles = makeCandles(120);
    const tpl = STRATEGY_LAB_TEMPLATES[0]!;

    const r1 = evaluateCustomStrategyInSandbox({
      strategyId: 'test-1',
      strategyVersion: '1.0.0',
      code: tpl.code,
      candles,
    });
    const r2 = evaluateCustomStrategyInSandbox({
      strategyId: 'test-1',
      strategyVersion: '1.0.0',
      code: tpl.code,
      candles,
    });

    expect(r1.valid).toBe(true);
    expect(r1.intents.length).toBeGreaterThan(0);
    expect(r1.intents).toEqual(r2.intents);

    // Prefix invariance check (zero look-ahead bias):
    // Evaluating on first 80 candles must produce identical intents up to candle 80
    const prefix = candles.slice(0, 80);
    const cutoffTime = prefix[prefix.length - 1]!.time;
    const rPrefix = evaluateCustomStrategyInSandbox({
      strategyId: 'test-1',
      strategyVersion: '1.0.0',
      code: tpl.code,
      candles: prefix,
    });
    const fullUpToCutoff = r1.intents.filter((i) => i.candleTime <= cutoffTime);
    expect(rPrefix.intents).toEqual(fullUpToCutoff);
  });

  it('registers custom strategy via API and allows running backtests on it immediately', async () => {
    const candles = makeCandles(120);
    const mockProvider: MarketDataProvider = {
      info: {
        id: 'binance-futures',
        exchange: 'binance',
        name: 'Binance USDT-M Futures',
        marketType: 'futures',
        contractType: 'linear-perpetual',
        supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
        defaultSymbol: 'BTCUSDT',
        status: 'active',
      } as MarketInfo,
      feeSchedule: {
        makerFeeBps: 2,
        takerFeeBps: 5,
        source: 'Mock',
        isPublicBaseTier: true,
      },
      fetchSymbols: async (): Promise<SymbolInfo[]> => [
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
      ],
      fetchCandles: async () => candles,
      fetchFundingHistory: async () => [],
    };

    const app = await createApp({
      providers: new Map<MarketId, MarketDataProvider>([['binance-futures', mockProvider]]),
      logger: false,
    });

    try {
      const tpl = STRATEGY_LAB_TEMPLATES[0]!;
      const testRes = await app.inject({
        method: 'POST',
        url: '/api/v1/strategy-lab/test',
        payload: {
          code: tpl.code,
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1h',
          limit: 120,
        },
      });
      expect(testRes.statusCode).toBe(200);
      expect(testRes.json().valid).toBe(true);
      expect(testRes.json().deterministicVerified).toBe(true);

      const saveRes = await app.inject({
        method: 'POST',
        url: '/api/v1/strategy-lab/save',
        payload: {
          name: 'My Custom Breakout',
          summary: 'Custom EMA + Volume test',
          code: tpl.code,
        },
      });
      expect(saveRes.statusCode).toBe(200);
      const savedId = saveRes.json().strategy.id as string;
      expect(savedId).toMatch(/^custom-/);

      // Verify custom strategy immediately works in /api/v1/backtests/run!
      const btRes = await app.inject({
        method: 'POST',
        url: '/api/v1/backtests/run',
        payload: {
          strategyId: savedId,
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1h',
          limit: 120,
          params: {},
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
      expect(btRes.statusCode).toBe(200);
      expect(btRes.json().snapshot.strategyId).toBe(savedId);

      // Delete custom strategy
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/strategy-lab/custom/${savedId}`,
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().deleted).toBe(true);
    } finally {
      await app.close();
    }
  });
});
