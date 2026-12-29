import type {
  BacktestExecutionConfig,
  Candle,
  FundingRatePoint,
  PaperExchangeSnapshot,
  StrategyIntent,
} from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { GridTradingStrategy } from '../strategy-catalog/gridTradingStrategy.js';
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
  it('does not retroactively enter on first tick, fills at live markPrice on next closed candle, reconciles ledger & persists state', () => {
    const t0 = new Date('2026-12-28T00:00:00.000Z');
    const engine = new PaperTradingEngine(100, t0);
    const candlesInit = makeCandles([2000, 2010, 2020, 2030]);
    const candlesNext = makeCandles([2000, 2010, 2020, 2030, 2060]);
    // Signal occurs on newly closed candle[3] (time = +180), while forming candle[4] has live markPrice = 2060
    const enterIntent: StrategyIntent = {
      id: 'i1',
      strategyId: 'stub-strategy',
      strategyVersion: '1.0.0',
      candleTime: candlesNext[3]!.time,
      price: 2030,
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
      now: t0,
    });

    // Tick 0 sets watermark cleanly without retroactive entry
    const tick0 = engine.processTick({ strategy, candles: candlesInit, fundingHistory: [], now: t0 });
    expect(tick0.positions).toHaveLength(0);

    // Tick 1 sees newly closed candle[3] and fills at live markPrice=2060 (+slippage)
    const t1 = new Date('2026-12-28T00:01:05.000Z');
    const tick1 = engine.processTick({
      strategy,
      candles: candlesNext,
      fundingHistory: [],
      now: t1,
    });

    expect(tick1.mode).toBe('DEMO');
    expect(tick1.positions).toHaveLength(1);
    expect(tick1.positions[0]!.side).toBe('LONG');
    expect(tick1.positions[0]!.entryPrice).toBeGreaterThanOrEqual(2060);
    expect(tick1.orders).toHaveLength(1);
    expect(tick1.orders[0]!.status).toBe('FILLED');
    expect(tick1.orders[0]!.statusHistory.map((s) => s.status)).toEqual([
      'SUBMITTED',
      'ACCEPTED',
      'FILLED',
    ]);

    // Test full persistence round-trip (simulating server restart)
    const exported = engine.exportState();
    const restored = new PaperTradingEngine(100);
    restored.importState(exported);
    expect(restored.getState().positions).toHaveLength(1);
    expect(restored.getState().account.cashBalance).toBe(tick1.account.cashBalance);

    // Apply a funding event on restored engine with higher mark price
    const candles2 = makeCandles([2000, 2010, 2020, 2030, 2060, 2120]);
    const funding: FundingRatePoint[] = [{ time: Math.floor(t1.getTime() / 1000) + 60, rate: 0.0005 }];
    const tick2 = restored.processTick({
      strategy,
      candles: candles2,
      fundingHistory: funding,
      now: new Date('2026-12-28T00:02:05.000Z'),
    });
    expect(tick2.account.totalFunding).toBeGreaterThan(0);
    expect(tick2.positions[0]!.unrealizedPnl).toBeGreaterThan(0);

    // Stop session with CLOSE_POSITIONS
    const stopped = restored.stopSession('CLOSE_POSITIONS', 2120);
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
    const reset = restored.resetAccount(250);
    expect(reset.account.cashBalance).toBe(250);
    expect(reset.ledger.length).toBe(prevLedgerLen + 1);
    expect(reset.ledger[0]!.type).toBe('RESET');
    const resetSum = reset.ledger.reduce((acc, entry) => acc + entry.amount, 0);
    expect(resetSum).toBeCloseTo(250, 4);
  });

  it('enforces Risk Manager limits and records REJECTED order', () => {
    const engine = new PaperTradingEngine(100);
    const candlesInit = makeCandles([2000, 2010, 2020]);
    const candlesNext = makeCandles([2000, 2010, 2020, 2030]);
    const strategy = makeStubStrategy([
      {
        id: 'i-risk',
        strategyId: 'stub-strategy',
        strategyVersion: '1.0.0',
        candleTime: candlesNext[2]!.time,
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

    engine.processTick({ strategy, candles: candlesInit, fundingHistory: [] });
    const tick = engine.processTick({ strategy, candles: candlesNext, fundingHistory: [] });
    expect(tick.positions).toHaveLength(0);
    expect(tick.riskRejections).toHaveLength(1);
    expect(tick.orders).toHaveLength(1);
    expect(tick.orders[0]!.status).toBe('REJECTED');
  });

  it('supports KEEP_POSITIONS, simulates PARTIALLY_FILLED, and keeps Grid anchor fixed on sliding window', () => {
    const engine = new PaperTradingEngine(10_000);
    const candlesInit = makeCandles([2000, 2010, 2020]);
    const candlesNext = makeCandles([2000, 2010, 2020, 2030]);
    const strategy = makeStubStrategy([
      {
        id: 'i-large',
        strategyId: 'stub-strategy',
        strategyVersion: '1.0.0',
        candleTime: candlesNext[2]!.time,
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
        leverage: 5,
      },
      stopBehavior: 'KEEP_POSITIONS',
      exchangeSnapshot: MOCK_SNAPSHOT,
    });

    engine.processTick({ strategy, candles: candlesInit, fundingHistory: [] });
    const tick = engine.processTick({ strategy, candles: candlesNext, fundingHistory: [] });
    expect(tick.positions).toHaveLength(1);
    expect(tick.orders[0]!.statusHistory.some((s) => s.status === 'PARTIALLY_FILLED')).toBe(true);

    // Transient error keeps session running
    const transient = engine.recordTransientError('Temporary timeout');
    expect(transient.session?.status).toBe('running');
    expect(transient.session?.lastError).toBe('Temporary timeout');

    // Stop with KEEP_POSITIONS leaves position open until manually closed
    const stopped = engine.stopSession('KEEP_POSITIONS');
    expect(stopped.session?.status).toBe('stopped');
    expect(stopped.positions).toHaveLength(1);

    const afterManualClose = engine.closePositionManual('ETHUSDT', 2000);
    expect(afterManualClose.positions).toHaveLength(0);
    expect(afterManualClose.trades).toHaveLength(1);

    // Grid strategy with fixed anchorPrice must produce identical priceLines even as candles[0] shifts!
    const grid = new GridTradingStrategy();
    const outA = grid.evaluate(makeCandles([100, 101, 102, 103]), {
      gridLevels: 5,
      rangePercent: 4,
      anchorPrice: 100,
      direction: 'both',
    });
    const outB = grid.evaluate(makeCandles([115, 116, 117, 118]), {
      gridLevels: 5,
      rangePercent: 4,
      anchorPrice: 100,
      direction: 'both',
    });
    expect(outA.priceLines).toEqual(outB.priceLines);
  });

  it('triggers live Stop Loss / Take Profit and emits Entry/SL/TP/Liq chart priceLines in DEMO', () => {
    const engine = new PaperTradingEngine(100);
    const candlesInit = makeCandles([1000, 1000, 1000]);
    const candlesEnter = makeCandles([1000, 1000, 1000, 1000]);
    const strategy = makeStubStrategy([
      {
        id: 'sl-test',
        strategyId: 'stub-strategy',
        strategyVersion: '1.0.0',
        candleTime: candlesEnter[2]!.time,
        price: 1000,
        action: 'ENTER_LONG',
        side: 'LONG',
        reason: 'SL/TP test entry',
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
        slippageBps: 0,
        stopLossPct: 2, // 980
        takeProfitPct: 4, // 1040
      },
      stopBehavior: 'CLOSE_POSITIONS',
      exchangeSnapshot: MOCK_SNAPSHOT,
    });

    engine.processTick({ strategy, candles: candlesInit, fundingHistory: [] });
    const entered = engine.processTick({ strategy, candles: candlesEnter, fundingHistory: [] });
    expect(entered.positions).toHaveLength(1);
    expect(entered.positions[0]!.stopLossPrice).toBe(980);
    expect(entered.positions[0]!.takeProfitPrice).toBe(1040);
    expect(entered.priceLines.some((l) => l.label === 'SL')).toBe(true);
    expect(entered.priceLines.some((l) => l.label === 'TP')).toBe(true);

    // Price drops to 975 -> Stop Loss triggers automatically!
    const candlesSl = makeCandles([1000, 1000, 1000, 1000, 975]);
    const afterSl = engine.processTick({ strategy, candles: candlesSl, fundingHistory: [] });
    expect(afterSl.positions).toHaveLength(0);
    expect(afterSl.trades).toHaveLength(1);
    expect(afterSl.trades[0]!.exitReason).toContain('Stop Loss DEMO LONG');
  });
});
