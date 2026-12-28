import type {
  BacktestExecutionConfig,
  Candle,
  FundingRatePoint,
  PaperExchangeSnapshot,
  StrategyIntent,
} from '@ots/shared';
import { describe, expect, it } from 'vitest';
import type { StrategyImplementation } from '../strategy-catalog/types.js';
import { PaperTradingEngine } from './engine.js';

const MOCK_SNAPSHOT: PaperExchangeSnapshot = {
  market: 'binance-futures',
  symbol: 'ETHUSDT',
  fees: {
    makerFeeBps: 2,
    takerFeeBps: 5,
    source: 'Binance Futures Public Base Tier',
    isPublicBaseTier: true,
  },
  latestFundingRate: { time: 1_700_000_000, rate: 0.0001 },
  tickSize: 0.01,
  stepSize: 0.001,
  minQty: 0.001,
  minNotional: 5,
  fetchedAt: '2026-12-28T00:00:00.000Z',
};

const DEFAULT_EXECUTION: BacktestExecutionConfig = {
  initialCapital: 100,
  positionSizePct: 50,
  leverage: 5,
  slippageBps: 2,
  useExchangeFunding: true,
  riskLimits: {
    maxLeverage: 20,
    maxPositionSizePct: 100,
    maxDrawdownPct: 50,
  },
};

function makeCandles(prices: number[], startSec = 1_700_000_000, stepSec = 60): Candle[] {
  return prices.map((price, idx) => ({
    time: startSec + idx * stepSec,
    open: price,
    high: price * 1.005,
    low: price * 0.995,
    close: price,
    volume: 100,
  }));
}

function makeStubStrategy(intentsToEmit: StrategyIntent[]): StrategyImplementation {
  return {
    meta: {
      id: 'stub-strategy',
      version: '1.0.0',
      name: 'Stub Strategy',
      category: 'trend',
      summary: 'Test stub',
      logicDescription: 'Test stub',
      riskProfile: { level: 'low', notes: [] },
      supportedMarketTypes: ['futures'],
      supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
      minWarmupCandles: 2,
      paramsSchema: [],
      presets: [],
    },
    validateParams: (params) => ({ valid: true, errors: [], normalizedParams: params }),
    evaluate: (candles) => {
      const maxClosedTime = candles.length > 0 ? candles[candles.length - 1]!.time : 0;
      return {
        intents: intentsToEmit.filter((i) => i.candleTime <= maxClosedTime),
        overlays: [],
        priceLines: [],
      };
    },
  };
}

describe('PaperTradingEngine (DEMO)', () => {
  it('reconciles append-only ledger sum with cashBalance across open, funding, close, and reset', () => {
    const engine = new PaperTradingEngine(100, new Date('2026-12-28T00:00:00.000Z'));
    const candles1 = makeCandles([2000, 2010, 2020, 2050]);
    // Closed candles are indices 0, 1, 2 (times +0, +60, +120). Forming candle is index 3 (+180, open=2050).
    const enterIntent: StrategyIntent = {
      id: 'i1',
      strategyId: 'stub-strategy',
      strategyVersion: '1.0.0',
      candleTime: candles1[2]!.time,
      price: 2020,
      action: 'ENTER_LONG',
      side: 'LONG',
      reason: 'Bullish cross',
    };
    const strategy = makeStubStrategy([enterIntent]);

    engine.startSession({
      strategy,
      params: {},
      market: 'binance-futures',
      symbol: 'ETHUSDT',
      timeframe: '1m',
      execution: DEFAULT_EXECUTION,
      stopBehavior: 'CLOSE_POSITIONS',
      exchangeSnapshot: MOCK_SNAPSHOT,
    });

    const tick1 = engine.processTick({
      strategy,
      candles: candles1,
      fundingHistory: [],
    });

    expect(tick1.mode).toBe('DEMO');
    expect(tick1.positions).toHaveLength(1);
    expect(tick1.positions[0]!.side).toBe('LONG');
    expect(tick1.orders).toHaveLength(1);
    expect(tick1.orders[0]!.status).toBe('FILLED');
    expect(tick1.orders[0]!.statusHistory.map((s) => s.status)).toEqual([
      'SUBMITTED',
      'ACCEPTED',
      'FILLED',
    ]);

    // Apply a funding event on tick 2 with higher mark price
    const candles2 = makeCandles([2000, 2010, 2020, 2050, 2100]);
    const funding: FundingRatePoint[] = [{ time: candles2[3]!.time + 10, rate: 0.0005 }];
    const tick2 = engine.processTick({
      strategy,
      candles: candles2,
      fundingHistory: funding,
    });
    expect(tick2.account.totalFunding).toBeGreaterThan(0);
    expect(tick2.positions[0]!.unrealizedPnl).toBeGreaterThan(0);

    // Stop session with CLOSE_POSITIONS
    const stopped = engine.stopSession('CLOSE_POSITIONS', 2100);
    expect(stopped.session?.status).toBe('stopped');
    expect(stopped.positions).toHaveLength(0);
    expect(stopped.trades).toHaveLength(1);
    expect(stopped.trades[0]!.mode).toBe('DEMO');
    expect(stopped.trades[0]!.netPnl).toBeGreaterThan(0);

    // Append-only ledger invariant: sum(amount) === cashBalance
    const ledgerSum = stopped.ledger.reduce((acc, entry) => acc + entry.amount, 0);
    expect(ledgerSum).toBeCloseTo(stopped.account.cashBalance, 4);

    // Reset account preserves append-only ledger by appending RESET entry
    const prevLedgerLen = stopped.ledger.length;
    const reset = engine.resetAccount(250);
    expect(reset.account.cashBalance).toBe(250);
    expect(reset.ledger.length).toBe(prevLedgerLen + 1);
    expect(reset.ledger[0]!.type).toBe('RESET');
    const resetSum = reset.ledger.reduce((acc, entry) => acc + entry.amount, 0);
    expect(resetSum).toBeCloseTo(250, 4);
  });

  it('enforces Risk Manager limits and records REJECTED order', () => {
    const engine = new PaperTradingEngine(100);
    const candles = makeCandles([2000, 2010, 2020, 2030]);
    const strategy = makeStubStrategy([
      {
        id: 'i-risk',
        strategyId: 'stub-strategy',
        strategyVersion: '1.0.0',
        candleTime: candles[2]!.time,
        price: 2020,
        action: 'ENTER_LONG',
        side: 'LONG',
        reason: 'Entry signal',
      },
    ]);

    engine.startSession({
      strategy,
      params: {},
      market: 'binance-futures',
      symbol: 'ETHUSDT',
      timeframe: '1m',
      execution: {
        ...DEFAULT_EXECUTION,
        leverage: 15,
        riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
      },
      stopBehavior: 'CLOSE_POSITIONS',
      exchangeSnapshot: MOCK_SNAPSHOT,
    });

    const tick = engine.processTick({ strategy, candles, fundingHistory: [] });
    expect(tick.positions).toHaveLength(0);
    expect(tick.riskRejections).toHaveLength(1);
    expect(tick.orders).toHaveLength(1);
    expect(tick.orders[0]!.status).toBe('REJECTED');
  });

  it('supports KEEP_POSITIONS on stop and simulates PARTIALLY_FILLED for large notional orders', () => {
    const engine = new PaperTradingEngine(10_000);
    const candles = makeCandles([2000, 2010, 2020, 2030]);
    const strategy = makeStubStrategy([
      {
        id: 'i-large',
        strategyId: 'stub-strategy',
        strategyVersion: '1.0.0',
        candleTime: candles[2]!.time,
        price: 2020,
        action: 'ENTER_SHORT',
        side: 'SHORT',
        reason: 'Large short',
      },
    ]);

    engine.startSession({
      strategy,
      params: {},
      market: 'binance-futures',
      symbol: 'ETHUSDT',
      timeframe: '1m',
      execution: {
        ...DEFAULT_EXECUTION,
        initialCapital: 10_000,
        positionSizePct: 80,
        leverage: 5, // notional = 40,000 >= 25,000 -> partial fill step in statusHistory
      },
      stopBehavior: 'KEEP_POSITIONS',
      exchangeSnapshot: MOCK_SNAPSHOT,
    });

    const tick = engine.processTick({ strategy, candles, fundingHistory: [] });
    expect(tick.positions).toHaveLength(1);
    expect(tick.orders[0]!.statusHistory.some((s) => s.status === 'PARTIALLY_FILLED')).toBe(true);

    // Pause does not close position
    const paused = engine.pauseSession();
    expect(paused.session?.status).toBe('paused');
    expect(paused.positions).toHaveLength(1);

    // Stop with KEEP_POSITIONS leaves position open until manually closed
    const stopped = engine.stopSession('KEEP_POSITIONS');
    expect(stopped.session?.status).toBe('stopped');
    expect(stopped.positions).toHaveLength(1);

    const afterManualClose = engine.closePositionManual('ETHUSDT', 2000);
    expect(afterManualClose.positions).toHaveLength(0);
    expect(afterManualClose.trades).toHaveLength(1);
  });
});
