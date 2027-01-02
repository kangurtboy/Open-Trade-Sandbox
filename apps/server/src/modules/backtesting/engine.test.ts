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

  it('triggers intrabar isolated-margin liquidation when a flash-crash wick breaches liqPrice even if close recovers', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 }, // idx 0: signal ENTER_LONG
      { time: 1700003600, open: 100, high: 102, low: 99, close: 101, volume: 10 }, // idx 1: enters LONG @ 100 (10x -> liq ~90.5)
      { time: 1700007200, open: 101, high: 103, low: 85, close: 102, volume: 50 }, // idx 2: flash-crash wick to 85! Closes green at 102
      { time: 1700010800, open: 102, high: 105, low: 101, close: 104, volume: 10 },
    ];

    const res = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 3),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 10,
        slippageBps: 0,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 100 },
      },
    });

    expect(res.metrics.liquidationsCount).toBe(1);
    expect(res.trades).toHaveLength(1);
    expect(res.trades[0]!.exitTime).toBe(candles[2]!.time);
    expect(res.trades[0]!.exitReason).toContain('Ликвидация LONG');
    expect(res.trades[0]!.netPnl).toBeLessThan(0);
    expect(res.metrics.maxConsecutiveLosses).toBe(1);
    expect(res.metrics.buyAndHoldReturnPct).toBeCloseTo(4, 1);
  });

  it('respects executionDelayCandles for latency stress testing and computes expectancy & Sharpe', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 }, // idx 0: signal ENTER_LONG
      { time: 1700003600, open: 100, high: 106, low: 99, close: 105, volume: 10 }, // idx 1: skipped due to delay=1
      { time: 1700007200, open: 105, high: 112, low: 104, close: 110, volume: 10 }, // idx 2: executes entry @ open=105
      { time: 1700010800, open: 110, high: 116, low: 109, close: 115, volume: 10 }, // idx 3: signal EXIT_LONG
      { time: 1700014400, open: 115, high: 121, low: 114, close: 120, volume: 10 }, // idx 4: skipped due to delay=1
      { time: 1700018000, open: 120, high: 122, low: 119, close: 120, volume: 10 }, // idx 5: executes exit @ open=120
    ];

    const res = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 3),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        executionDelayCandles: 1,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(res.trades).toHaveLength(1);
    expect(res.trades[0]!.entryTime).toBe(candles[2]!.time);
    expect(res.trades[0]!.entryPrice).toBe(105);
    expect(res.trades[0]!.exitTime).toBe(candles[5]!.time);
    expect(res.trades[0]!.exitPrice).toBe(120);
    expect(res.metrics.expectancy).toBeGreaterThan(0);
    expect(res.metrics.avgWin).toBeGreaterThan(0);
    // Per TRADING_METRICS.md, Sharpe & Sortino require >= 5 trades to prevent small-sample distortion
    expect(res.metrics.sharpeRatio).toBeNull();
    expect(res.metrics.sortinoRatio).toBeNull();
  });

  it('enforces conservative SL-over-TP intrabar priority and Trailing Stop in backtesting', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 }, // idx 0: ENTER_LONG
      { time: 1700003600, open: 100, high: 101, low: 99.5, close: 100.5, volume: 10 }, // idx 1: enters @ 100 (SL=98, TP=104)
      { time: 1700007200, open: 100.5, high: 106, low: 97, close: 105, volume: 10 }, // idx 2: hits BOTH SL (97<=98) and TP (106>=104) -> SL must win!
    ];

    const res = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        stopLossPct: 2,
        takeProfitPct: 4,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(res.trades).toHaveLength(1);
    expect(res.trades[0]!.exitReason).toContain('Stop Loss LONG');
    expect(res.trades[0]!.exitPrice).toBe(98);
  });

  it('fills Take Profit as LIMIT_MAKER (maker fee, 0 slippage), clamps isolated liquidation loss, and respects trailingActivationPct', () => {
    // 1. Maker TP test: entry @ 100 (+10 bps slippage = 100.10), TP @ +4% (104.10) with 0 slippage & maker 2 bps
    const tpCandles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1700003600, open: 100, high: 101, low: 99.5, close: 100.5, volume: 10 },
      { time: 1700007200, open: 101, high: 106, low: 100.5, close: 105, volume: 10 },
    ];
    const tpRes = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: tpCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees, // maker 2 bps, taker 5 bps
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 10, // 0.1%
        takeProfitPct: 4,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(tpRes.trades).toHaveLength(1);
    const tpTrade = tpRes.trades[0]!;
    expect(tpTrade.exitReason).toContain('Take Profit LONG');
    // Entry = 100 * 1.001 = 100.10; TP = 100.10 * 1.04 = 104.10 (no adverse slippage deducted!)
    expect(tpTrade.entryPrice).toBeCloseTo(100.1, 2);
    expect(tpTrade.exitPrice).toBeCloseTo(104.1, 2);
    const expectedEntryFee = tpTrade.quantity * tpTrade.entryPrice * (5 / 10_000);
    const expectedExitMakerFee = tpTrade.quantity * tpTrade.exitPrice * (2 / 10_000);
    expect(tpTrade.feesPaid).toBeCloseTo(expectedEntryFee + expectedExitMakerFee, 4);

    // 2. Isolated margin liquidation clamp: $1000 capital, 20% size ($200 isolated margin), 10x leverage
    // Flash crash drops -40% -> free cash (~$800) must remain protected!
    const liqCandles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1700003600, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1700007200, open: 100, high: 100, low: 60, close: 95, volume: 50 },
    ];
    const liqRes = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: liqCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 1000,
        positionSizePct: 20, // $200 isolated margin
        leverage: 10,
        slippageBps: 50,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 100 },
      },
    });
    expect(liqRes.metrics.liquidationsCount).toBe(1);
    // Account cannot lose more than the $200 isolated margin allocated to this position
    expect(liqRes.metrics.finalEquity).toBeGreaterThanOrEqual(799.5);

    // 3. Trailing Stop activation threshold: SL=2%, Trail=1%, Activation=3%
    // Bar 1 enters @ 100, dips to 98.5 (-1.5%) -> must NOT be stopped out by Trail 1% before +3% activation!
    // Bar 2 rallies to 104 (+4% >= 3% activation -> HWM=104, arms trailing SL at 102.96)
    // Bar 3 pulls back to 102 -> triggers Trailing Stop @ 102.96!
    const trailCandles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1700003600, open: 100, high: 100.5, low: 98.5, close: 100, volume: 10 },
      { time: 1700007200, open: 100, high: 104, low: 99.5, close: 103.5, volume: 10 },
      { time: 1700010800, open: 103.5, high: 103.8, low: 102, close: 102.5, volume: 10 },
    ];
    const trailRes = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 3),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: trailCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        stopLossPct: 2,
        trailingStopPct: 1,
        trailingActivationPct: 3,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(trailRes.trades).toHaveLength(1);
    expect(trailRes.trades[0]!.exitReason).toContain('Trailing Stop LONG');
    expect(trailRes.trades[0]!.exitPrice).toBeCloseTo(102.96, 2);
  });

  it('computes 70/30 Walk-Forward IS/OOS validation and flags sampleSizeWarning when trades < 30', () => {
    const candles: Candle[] = Array.from({ length: 160 }, (_, i) => {
      const price = 100 + Math.sin(i * 0.35) * 8;
      return {
        time: 1700000000 + i * 3600,
        open: price,
        high: price * 1.01,
        low: price * 0.99,
        close: price,
        volume: 100,
      };
    });

    const res = runBacktest({
      strategy: new EmaCrossoverStrategy(),
      params: { fastPeriod: 5, slowPeriod: 12, direction: 'both' },
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 2,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(res.walkForward).toBeDefined();
    expect(res.walkForward!.splitRatio).toBe(0.7);
    expect(res.walkForward!.inSampleCandles).toBe(112);
    expect(res.walkForward!.outOfSampleCandles).toBe(48);
    expect(res.sampleSizeWarning).toContain('Выборка слишком мала');
  });

  it('verifies TRADING_METRICS.md reference formulas, accounting invariant, break-even, zero-capital, and excludeFormingCandle', () => {
    // 1. Multi-trade run verifying GrossProfit, GrossLoss, RecoveryFactor, Sortino, MaxConsecutiveWins, accounting invariant
    const oscCandles: Candle[] = Array.from({ length: 120 }, (_, i) => {
      const price = 100 + Math.sin(i * 0.5) * 10;
      return {
        time: 1700000000 + i * 3600,
        open: price,
        high: price * 1.01,
        low: price * 0.99,
        close: price,
        volume: 100,
      };
    });
    const multiRes = runBacktest({
      strategy: new EmaCrossoverStrategy(),
      params: { fastPeriod: 3, slowPeriod: 7, direction: 'both' },
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: oscCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        excludeFormingCandle: true,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 80 },
      },
    });
    // excludeFormingCandle stripped the last candle (120 -> 119)
    expect(multiRes.snapshot.candlesCount).toBe(119);
    expect(multiRes.metrics.totalTrades).toBeGreaterThanOrEqual(5);
    expect(multiRes.metrics.sharpeRatio).not.toBeNull();
    expect(multiRes.metrics.sortinoRatio).not.toBeNull();
    expect(multiRes.metrics.grossProfit).toBeGreaterThanOrEqual(0);
    expect(multiRes.metrics.grossLoss).toBeGreaterThanOrEqual(0);
    expect(multiRes.metrics.maxConsecutiveWins).toBeGreaterThanOrEqual(0);
    // Strict accounting invariant: finalEquity === initialCapital + grossPnl - totalFees - totalFunding
    expect(multiRes.metrics.finalEquity).toBeCloseTo(
      100 + multiRes.metrics.grossPnl - multiRes.metrics.totalFees - multiRes.metrics.totalFunding,
      2,
    );

    // 2. Break-even trade (0 fees, 0 slippage, entry === exit === 100)
    const flatCandles: Candle[] = [
      { time: 1700000000, open: 100, high: 100, low: 100, close: 100, volume: 10 },
      { time: 1700003600, open: 100, high: 100, low: 100, close: 100, volume: 10 },
      { time: 1700007200, open: 100, high: 100, low: 100, close: 100, volume: 10 },
      { time: 1700010800, open: 100, high: 100, low: 100, close: 100, volume: 10 },
    ];
    const beRes = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: flatCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: { makerFeeBps: 0, takerFeeBps: 0, source: 'Zero test', isPublicBaseTier: false },
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(beRes.metrics.totalTrades).toBe(1);
    expect(beRes.metrics.breakEvenTrades).toBe(1);
    expect(beRes.metrics.winningTrades).toBe(0);
    expect(beRes.metrics.losingTrades).toBe(0);
    expect(beRes.metrics.profitFactor).toBe(0);
    expect(beRes.metrics.recoveryFactor).toBe(0);

    // 3. Zero initial capital edge case (no NaN, no trades)
    const zeroCapRes = runBacktest({
      strategy: createDeterministicOneShotStrategy(0, 2),
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles: flatCandles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 0,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });
    expect(zeroCapRes.metrics.totalTrades).toBe(0);
    expect(zeroCapRes.metrics.finalEquity).toBe(0);
    expect(zeroCapRes.metrics.netPnlPct).toBe(0);
    expect(Number.isNaN(zeroCapRes.metrics.expectancy)).toBe(false);
  });

  it('applies volatility-normalized riskPerTradePct sizing, causal ATR(14) SL/TP, cooldownBarsAfterSl, and ADX chop filter', () => {
    // 80 trending + oscillating candles with ~2% per-bar range so ATR(14) ~ 2
    const candles: Candle[] = Array.from({ length: 80 }, (_, i) => {
      const price = 100 + Math.sin(i * 0.4) * 8 + i * 0.15;
      return {
        time: 1700000000 + i * 3600,
        open: price,
        high: price + 1.5,
        low: price - 1.5,
        close: price,
        volume: 100,
      };
    });

    const fixedRes = runBacktest({
      strategy: new EmaCrossoverStrategy(),
      params: { fastPeriod: 3, slowPeriod: 7, direction: 'both' },
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.01, minQty: 0.01, minNotional: 5 },
      execution: {
        initialCapital: 1000,
        positionSizePct: 50,
        leverage: 5, // maxNotional = $2500 -> qty ~25
        slippageBps: 0,
        stopLossPct: 2,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 80 },
      },
    });

    const proRes = runBacktest({
      strategy: new EmaCrossoverStrategy(),
      params: { fastPeriod: 3, slowPeriod: 7, direction: 'both', minAdx: 15 },
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.01, minQty: 0.01, minNotional: 5 },
      execution: {
        initialCapital: 1000,
        positionSizePct: 50,
        leverage: 5,
        slippageBps: 0,
        riskPerTradePct: 1, // $10 risk to SL -> much smaller qty than $2500 maxNotional!
        atrSlMultiplier: 1.5,
        atrTpMultiplier: 3,
        cooldownBarsAfterSl: 3,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 80 },
      },
    });

    expect(fixedRes.trades.length).toBeGreaterThan(0);
    expect(proRes.trades.length).toBeGreaterThan(0);
    // Risk-based sizing (1% = $10 risk / ~$3 ATR SL = ~3.3 qty) MUST be significantly smaller than fixed 50%*5x (~25 qty)
    expect(proRes.trades[0]!.quantity).toBeLessThan(fixedRes.trades[0]!.quantity);
  });

  it('ignores opposite strategy exit/reversal signals when holdUntilSlTp is enabled and holds until TP/SL', () => {
    const candles: Candle[] = [
      { time: 1700000000, open: 100, high: 101, low: 99, close: 100, volume: 10 },
      { time: 1700003600, open: 100, high: 101, low: 99.5, close: 100.5, volume: 10 }, // entry LONG @ 100
      { time: 1700007200, open: 100.5, high: 101, low: 99.5, close: 100.2, volume: 10 }, // opposite EXIT_LONG emitted here
      { time: 1700010800, open: 100.2, high: 105, low: 100, close: 104.5, volume: 10 }, // TP +4% hit @ 104
    ];

    const strat = createDeterministicOneShotStrategy(0, 1);

    const normalRes = runBacktest({
      strategy: strat,
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        stopLossPct: 2,
        takeProfitPct: 4,
        holdUntilSlTp: false,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    const holdRes = runBacktest({
      strategy: strat,
      params: {},
      market: 'binance-futures',
      symbol: 'TESTUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'None',
      fees: baseFees,
      symbolRules: { tickSize: 0.01, stepSize: 0.1, minQty: 0.1, minNotional: 5 },
      execution: {
        initialCapital: 100,
        positionSizePct: 50,
        leverage: 2,
        slippageBps: 0,
        stopLossPct: 2,
        takeProfitPct: 4,
        holdUntilSlTp: true,
        useExchangeFunding: false,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
    });

    expect(normalRes.trades).toHaveLength(1);
    expect(normalRes.trades[0]!.exitReason).toContain('Stub exit');
    expect(holdRes.trades).toHaveLength(1);
    expect(holdRes.trades[0]!.exitReason).toContain('Take Profit LONG');
    expect(holdRes.trades[0]!.exitPrice).toBe(104);
  });
});
