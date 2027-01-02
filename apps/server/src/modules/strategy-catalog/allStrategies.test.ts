import type { Candle } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { BollingerVolumeBreakoutStrategy } from './bollingerVolumeBreakoutStrategy.js';
import { EmaTrendPullbackStrategy } from './emaTrendPullbackStrategy.js';
import type { StrategyImplementation } from './types.js';

function makeTrendingPullbackCandles(count = 160): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    // Strong uptrend first half, sharp downtrend second half, with clean pullbacks & volume spikes
    const trend = i < 85 ? 100 + i * 0.65 : 155 - (i - 85) * 0.75;
    const wave = Math.sin(i * 0.55) * 3.2;
    const close = Math.max(20, trend + wave);
    const open = Math.max(20, close - Math.cos(i * 0.55) * 1.1);
    const high = Math.max(open, close) * 1.008;
    const low = Math.min(open, close) * 0.992;
    const volume = i % 7 === 0 ? 350 : 100;
    candles.push({
      time: 1700000000 + i * 900,
      open,
      high,
      low,
      close,
      volume,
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
    name: 'Bollinger Volume Breakout',
    impl: new BollingerVolumeBreakoutStrategy(),
    params: {
      period: 15,
      stdDev: 1.6,
      volumeMultiplier: 1.0,
      minAdx: 0,
      useTrendFilter: false,
      direction: 'both',
    },
    badParams: { period: 3, stdDev: 9, volumeMultiplier: -1, minAdx: 99, direction: 'invalid' },
  },
  {
    name: 'EMA Trend Pullback',
    impl: new EmaTrendPullbackStrategy(),
    params: {
      pullbackPeriod: 10,
      fastTrendPeriod: 20,
      slowTrendPeriod: 45,
      rsiPullback: 50,
      minAdx: 0,
      direction: 'both',
    },
    badParams: {
      pullbackPeriod: 30,
      fastTrendPeriod: 20,
      slowTrendPeriod: 15,
      rsiPullback: 90,
      minAdx: -5,
      direction: 'invalid',
    },
  },
];

describe.each(STRATEGIES)('$name (strategy-logic-verification)', ({ impl, params, badParams }) => {
  const candles = makeTrendingPullbackCandles(160);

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
    for (let k = 10; k <= candles.length; k += 5) {
      const prefix = candles.slice(0, k);
      const lastTime = prefix[prefix.length - 1]!.time;
      const prefixRes = impl.evaluate(prefix, params);
      const expected = full.intents.filter((i) => i.candleTime <= lastTime);
      expect(prefixRes.intents).toEqual(expected);
    }
  });

  it('handles empty candles and flat market without crashing or spurious signals', () => {
    expect(impl.evaluate([], params).intents).toHaveLength(0);
    const flat: Candle[] = Array.from({ length: 80 }, (_, i) => ({
      time: 1700000000 + i * 900,
      open: 1000,
      high: 1000,
      low: 1000,
      close: 1000,
      volume: 10,
    }));
    expect(impl.evaluate(flat, params).intents).toHaveLength(0);
  });
});
