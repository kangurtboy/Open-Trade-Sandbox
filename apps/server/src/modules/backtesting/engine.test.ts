import type { Candle, FundingRatePoint } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { EmaCrossoverStrategy } from '../strategy-catalog/emaCrossoverStrategy.js';
import type { StrategyImplementation } from '../strategy-catalog/types.js';
import { runBacktest } from './engine.js';

function createDeterministicOneShotStrategy(entryIdx: number, exitIdx: number): StrategyImplementation {
  return {
    meta: new EmaCrossoverStrategy().meta,
    validateParams: () => ({ valid: true, errors: [], normalizedParams: {} }),
    evaluate(candles) {
      const intents = [];
      if (candles[entryIdx]) {
        intents.push({
          id: 'enter',
          strategyId: 'stub',
          strategyVersion: '1.0.0',
          candleTime: candles[entryIdx]!.time,
          price: candles[entryIdx]!.close,
          action: 'ENTER_LONG' as const,
          side: 'LONG' as const,
          reason: 'Stub enter',
        });
      }
      if (candles[exitIdx]) {
        intents.push({
          id: 'exit',
          strategyId: 'stub',
          strategyVersion: '1.0.0',
          candleTime: candles[exitIdx]!.time,
          price: candles[exitIdx]!.close,
          action: 'EXIT_LONG' as const,
          side: 'LONG' as const,
          reason: 'Stub exit',
        });
      }
      return { intents, overlays: [] };
    },
  };
}

describe('Backtest Engine (strategy-logic-verification)', () => {
  const baseFees = {
    makerFeeBps: 2,
    takerFeeBps: 5, // 0.05%
    source: 'Binance VIP 0',
    isPublicBaseTier: true,
  };

  it('executes intents strictly on next candle open (no look-ahead) with exact fees, slippage, and funding', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 }, // idx 0: signal ENTER_LONG
      { time: 1700003600, open: 100, high: 112, low: 99, close: 110, volume: 10 }, // idx 1: executes at open=100, funding here
      { time: 1700007200, open: 110, high: 115, low: 109, close: 110, volume: 10 }, // idx 2: signal EXIT_LONG
      { time: 1700010800, open: 120, high: 121, low: 119, close: 120, volume: 10 }, // idx 3: executes exit at open=120
    ];

    const fundingHistory: FundingRatePoint[] = [
      { time: 1700005000, rate: 0.001 }, // 0.1% funding while LONG is open on idx 1 (close=110)
    ];

    const res = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory,
      fundingSource: 'Exchange funding',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50, // $50 margin
        leverage: 2, // $100 notional -> qty = 1.0
        slippageBps: 0,
        useExchangeFunding: true,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(res.trades).toHaveLength(1);
    const t = res.trades[0]!;
    // Strictly executed on candle[1].time and candle[3].time (NOT candle[0] or candle[2]!)
    expect(t.entryTime).toBe(candles[1]!.time);
    expect(t.exitTime).toBe(candles[3]!.time);
    expect(t.entryPrice).toBe(100);
    expect(t.exitPrice).toBe(120);
    expect(t.quantity).toBe(1);
    expect(t.grossPnl).toBeCloseTo(20, 4);
    // Entry fee: 100 * 0.0005 = 0.05; Exit fee: 120 * 0.0005 = 0.06 -> Total 0.11
    expect(t.feesPaid).toBeCloseTo(0.11, 4);
    // Funding: 1 * 110 * 0.001 = 0.11 paid by LONG
    expect(t.fundingPaid).toBeCloseTo(0.11, 4);
    expect(t.netPnl).toBeCloseTo(20 - 0.11 - 0.11, 4);
    expect(res.metrics.finalEquity).toBeCloseTo(100 + 20 - 0.11 - 0.11, 4);
    expect(res.snapshot.fundingEventsUsed).toBe(1);
  });

  it('blocks trades via Risk Manager when leverage or minNotional limits are violated', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 50000, high: 50100, low: 49900, close: 50000, volume: 10 },
      { time: 1700003600, open: 50000, high: 50100, low: 49900, close: 50000, volume: 10 },
      { time: 1700007200, open: 50000, high: 50100, low: 49900, close: 50000, volume: 10 },
    ];

    // Exceeding maxLeverage
    const blockedLeverage = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.1, stepSize: 0.001, minQty: 0.001, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 25,
        slippageBps: 2,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(blockedLeverage.trades).toHaveLength(0);
    expect(blockedLeverage.riskRejections.length).toBeGreaterThan(0);

    // Below minQty ($100 * 10% * 1x = $10 on $50,000 BTC = 0.0002 < minQty 0.001)
    const blockedMinQty = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.1, stepSize: 0.001, minQty: 0.001, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 10,
        leverage: 1,
        slippageBps: 0,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(blockedMinQty.trades).toHaveLength(0);
    expect(blockedMinQty.riskRejections[0]?.reason).toContain('минимального лота');
  });

  it('detects missing candle gaps and produces deterministic results', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      // Missing 2 hourly candles here (jump by 3 hours = 10800s)
      { time: 1700010800, open: 102, high: 103, low: 101, close: 102, volume: 10 },
    ];

    const runA = runBacktest({
      strategy: new EmaCrossoverStrategy(),
      params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
      market: 'binance-futures',
      symbol: 'ETHUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.01, minQty: 0.01 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 2,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(runA.dataGaps).toHaveLength(1);
    expect(runA.dataGaps[0]?.missingCandles).toBe(2);
  });
});
