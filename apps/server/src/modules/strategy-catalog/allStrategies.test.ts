import type { Candle } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { GridTradingStrategy } from './gridTradingStrategy.js';
import { MacdSignalStrategy } from './macdSignalStrategy.js';
import { RsiMeanReversionStrategy } from './rsiMeanReversionStrategy.js';
import type { StrategyImplementation } from './types.js';

function makeOscillatingCandles(count = 60): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    // Oscillating wave +/- 6% around 100 so RSI, MACD, and Grid all trigger cleanly
    const price = 100 + Math.sin(i * 0.45) * 6 + Math.cos(i * 0.15) * 2;
    candles.push({
      time: 1700000000 + i * 3600,
      open: price,
      high: price * 1.005,
      low: price * 0.995,
      close: price,
      volume: 100,
    });
  }
  return candles;
}

const STRATEGIES: {
  name: string;
  impl: StrategyImplementation;
  params: Record<string, number | string | boolean>;
  badParams: Record<string, unknown>;
}[] = [
  {
    name: 'RSI Mean-Reversion',
    impl: new RsiMeanReversionStrategy(),
    params: { period: 5, oversold: 35, overbought: 65, direction: 'both' },
    badParams: { period: 1, oversold: 80, overbought: 60, direction: 'both' },
  },
  {
    name: 'MACD Signal',
    impl: new MacdSignalStrategy(),
    params: { fastPeriod: 5, slowPeriod: 12, signalPeriod: 4, direction: 'both' },
    badParams: { fastPeriod: 20, slowPeriod: 10, signalPeriod: 9, direction: 'both' },
  },
  {
    name: 'Grid Strategy',
    impl: new GridTradingStrategy(),
    params: { gridLevels: 6, rangePercent: 4, direction: 'both' },
    badParams: { gridLevels: 1, rangePercent: 99, direction: 'invalid' },
  },
];

describe.each(STRATEGIES)('$name (strategy-logic-verification)', ({ impl, params, badParams }) => {
  const candles = makeOscillatingCandles(60);

  it('validates valid and invalid parameters', () => {
    expect(impl.validateParams(params).valid).toBe(true);
    expect(impl.validateParams(badParams).valid).toBe(false);
  });

  it('is strictly deterministic', () => {
    const a = impl.evaluate(candles, params);
    const b = impl.evaluate(candles, params);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.intents.length).toBeGreaterThanOrEqual(2);
  });

  it('has ZERO look-ahead bias (prefix-invariance across prefixes)', () => {
    const full = impl.evaluate(candles, params);
    for (let k = 2; k <= candles.length; k += 2) {
      const prefix = candles.slice(0, k);
      const lastTime = prefix[prefix.length - 1]!.time;
      const prefixRes = impl.evaluate(prefix, params);
      const expected = full.intents.filter((i) => i.candleTime <= lastTime);
      expect(prefixRes.intents).toEqual(expected);
    }
  });

  it('handles empty candles and flat market without crashing or spurious signals', () => {
    expect(impl.evaluate([], params).intents).toHaveLength(0);
    const flat: Candle[] = Array.from({ length: 40 }, (_, i) => ({
      time: 1700000000 + i * 3600,
      open: 1000,
      high: 1000,
      low: 1000,
      close: 1000,
      volume: 10,
    }));
    expect(impl.evaluate(flat, params).intents).toHaveLength(0);
  });
});

describe('GridTradingStrategy priceLines & zone-aware exits', () => {
  it('generates exact requested number of grid price lines', () => {
    const grid = new GridTradingStrategy();
    const res = grid.evaluate(makeOscillatingCandles(20), {
      gridLevels: 8,
      rangePercent: 5,
      direction: 'both',
    });
    expect(res.priceLines).toHaveLength(8);
  });

  it('takes profit on lower-zone bounces (EXIT_LONG) instead of shorting at the bottom of the grid', () => {
    const grid = new GridTradingStrategy();
    // Anchor=100, range=4% -> levels [96, 97.6, 99.2, 100.8, 102.4, 104]
    // Price drops below 97.6 -> ENTER_LONG; bounces back above 97.6 (still < anchor 100) -> EXIT_LONG (NOT ENTER_SHORT!)
    const prices = [100, 99.5, 97.0, 98.0];
    const candles: Candle[] = prices.map((p, i) => ({
      time: 1700000000 + i * 3600,
      open: p,
      high: p * 1.002,
      low: p * 0.998,
      close: p,
      volume: 100,
    }));
    const res = grid.evaluate(candles, {
      gridLevels: 6,
      rangePercent: 4,
      anchorPrice: 100,
      direction: 'both',
    });
    expect(res.intents.map((i) => i.action)).toEqual(['ENTER_LONG', 'EXIT_LONG']);
  });
});
