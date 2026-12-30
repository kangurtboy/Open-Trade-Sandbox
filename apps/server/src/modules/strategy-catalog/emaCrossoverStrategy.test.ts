import type { Candle } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { EmaCrossoverStrategy } from './emaCrossoverStrategy.js';

function makeCandles(closes: number[], startTime = 1700000000, stepSec = 3600): Candle[] {
  return closes.map((close, idx) => ({
    time: startTime + idx * stepSec,
    open: close,
    high: close * 1.005,
    low: close * 0.995,
    close,
    volume: 100,
  }));
}

describe('EmaCrossoverStrategy (strategy-logic-verification)', () => {
  const strategy = new EmaCrossoverStrategy();

  it('validates parameter bounds and fastPeriod < slowPeriod invariant', () => {
    expect(strategy.validateParams({ fastPeriod: 9, slowPeriod: 21, direction: 'both' }).valid).toBe(
      true,
    );

    const badOrder = strategy.validateParams({ fastPeriod: 25, slowPeriod: 20, direction: 'both' });
    expect(badOrder.valid).toBe(false);
    expect(badOrder.errors.some((e) => e.field === 'fastPeriod')).toBe(true);

    const badDir = strategy.validateParams({ fastPeriod: 9, slowPeriod: 21, direction: 'invalid' });
    expect(badDir.valid).toBe(false);
  });

  it('is strictly deterministic (identical inputs produce byte-identical outputs)', () => {
    const series = makeCandles([
      100, 99, 98, 97, 96, 95, 96, 98, 101, 105, 110, 112, 109, 104, 99, 94, 92, 95, 102, 108,
    ]);
    const params = { fastPeriod: 3, slowPeriod: 6, direction: 'both' as const };

    const first = strategy.evaluate(series, params);
    const second = strategy.evaluate(series, params);

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.intents.length).toBeGreaterThanOrEqual(2);
    expect(first.overlays).toHaveLength(2);
  });

  it('has ZERO look-ahead bias (prefix-invariance across every prefix length)', () => {
    const closes = [
      100, 98, 96, 94, 93, 95, 99, 104, 109, 112, 110, 105, 99, 94, 90, 92, 97, 103, 109, 114,
    ];
    const fullCandles = makeCandles(closes);
    const params = { fastPeriod: 3, slowPeriod: 6, direction: 'both' as const };
    const fullResult = strategy.evaluate(fullCandles, params);

    for (let k = 1; k <= fullCandles.length; k++) {
      const prefixCandles = fullCandles.slice(0, k);
      const lastPrefixTime = prefixCandles[prefixCandles.length - 1]!.time;
      const prefixResult = strategy.evaluate(prefixCandles, params);

      const expectedIntentsUpToK = fullResult.intents.filter(
        (intent) => intent.candleTime <= lastPrefixTime,
      );
      expect(prefixResult.intents).toEqual(expectedIntentsUpToK);
    }
  });

  it('respects both, long-only, and short-only direction modes', () => {
    const candles = makeCandles([
      100, 98, 96, 95, 94, 93, 96, 101, 107, 113, 115, 110, 103, 96, 90, 88, 94, 102, 110,
    ]);

    const both = strategy.evaluate(candles, { fastPeriod: 3, slowPeriod: 6, direction: 'both' });
    expect(both.intents.some((i) => i.action === 'ENTER_LONG')).toBe(true);
    expect(both.intents.some((i) => i.action === 'ENTER_SHORT')).toBe(true);

    const longOnly = strategy.evaluate(candles, {
      fastPeriod: 3,
      slowPeriod: 6,
      direction: 'long-only',
    });
    expect(longOnly.intents.some((i) => i.action === 'ENTER_LONG')).toBe(true);
    expect(longOnly.intents.some((i) => i.action === 'ENTER_SHORT')).toBe(false);
    expect(longOnly.intents.some((i) => i.action === 'EXIT_LONG')).toBe(true);

    const shortOnly = strategy.evaluate(candles, {
      fastPeriod: 3,
      slowPeriod: 6,
      direction: 'short-only',
    });
    expect(shortOnly.intents.some((i) => i.action === 'ENTER_SHORT')).toBe(true);
    expect(shortOnly.intents.some((i) => i.action === 'ENTER_LONG')).toBe(false);
  });

  it('handles edge cases safely: empty candles, insufficient warmup, flat market', () => {
    expect(strategy.evaluate([], { fastPeriod: 9, slowPeriod: 21, direction: 'both' })).toEqual({
      intents: [],
      overlays: [],
    });

    const shortHistory = makeCandles([100, 101, 102]);
    const shortRes = strategy.evaluate(shortHistory, {
      fastPeriod: 9,
      slowPeriod: 21,
      direction: 'both',
    });
    expect(shortRes.intents).toHaveLength(0);

    const flat = makeCandles(Array.from({ length: 40 }, () => 50000));
    const flatRes = strategy.evaluate(flat, { fastPeriod: 5, slowPeriod: 12, direction: 'both' });
    expect(flatRes.intents).toHaveLength(0);
  });

  it('emits EXIT_LONG on bearish crossover above EMA(200) when useTrendFilter is true in both mode', () => {
    // 220 bars trending up from 100 -> 200 so EMA(200) stays well below price (~150),
    // followed by a short dip (200 -> 185) causing bearish EMA(3/8) cross while still above EMA(200)
    const closes: number[] = [];
    for (let i = 0; i < 205; i++) closes.push(100 + i * 0.5); // ends at 202
    for (let i = 0; i < 5; i++) closes.push(204 + i * 2); // rally to 212 (bullish cross)
    for (let i = 0; i < 10; i++) closes.push(210 - i * 2.5); // pullback to 187.5 (bearish cross, still >> EMA200 ~155)

    const res = strategy.evaluate(makeCandles(closes), {
      fastPeriod: 3,
      slowPeriod: 8,
      direction: 'both',
      useTrendFilter: true,
    });
    expect(res.intents.some((i) => i.action === 'EXIT_LONG')).toBe(true);
    expect(res.intents.some((i) => i.action === 'ENTER_SHORT')).toBe(false);
  });

  it('matches independently hand-calculated EMA values and never emits duplicate signals on consecutive trend bars', () => {
    // Independent reference for EMA(3), k = 2/(3+1) = 0.5 on closes [10, 12, 14, 16, 14, 18]:
    // idx 2: SMA(10,12,14) = 12.0
    // idx 3: 16*0.5 + 12*0.5 = 14.0
    // idx 4: 14*0.5 + 14*0.5 = 14.0
    // idx 5: 18*0.5 + 14*0.5 = 16.0
    const closes = [10, 12, 14, 16, 14, 18, 22, 26, 30, 34];
    const res = strategy.evaluate(makeCandles(closes), {
      fastPeriod: 3,
      slowPeriod: 5,
      direction: 'both',
    });
    const fastOverlay = res.overlays.find((o) => o.id === 'ema-fast');
    expect(fastOverlay).toBeDefined();
    expect(fastOverlay!.points[0]!.value).toBeCloseTo(12.0, 6);
    expect(fastOverlay!.points[1]!.value).toBeCloseTo(14.0, 6);
    expect(fastOverlay!.points[2]!.value).toBeCloseTo(14.0, 6);
    expect(fastOverlay!.points[3]!.value).toBeCloseTo(16.0, 6);

    // Monotonic rally after crossover must NOT emit repeated ENTER_LONG on every bar
    const longSignals = res.intents.filter((i) => i.action === 'ENTER_LONG');
    expect(longSignals.length).toBeLessThanOrEqual(1);
  });
});
