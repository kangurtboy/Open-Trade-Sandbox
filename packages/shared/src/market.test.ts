import { describe, expect, it } from 'vitest';
import {
  isValidMarketId,
  isValidTimeframe,
  normalizeCandles,
  precisionFromStep,
  type Candle,
} from './market.js';

describe('shared market helpers', () => {
  it('validates market IDs and timeframes', () => {
    expect(isValidMarketId('binance-futures')).toBe(true);
    expect(isValidMarketId('bybit-futures')).toBe(true);
    expect(isValidMarketId('unknown')).toBe(false);

    expect(isValidTimeframe('1m')).toBe(true);
    expect(isValidTimeframe('4h')).toBe(true);
    expect(isValidTimeframe('2h')).toBe(false);
  });

  it('sorts, deduplicates, and filters invalid candles', () => {
    const input: Candle[] = [
      { time: 1700000120, open: 102, high: 105, low: 101, close: 104, volume: 12 },
      { time: 1700000060, open: 100, high: 103, low: 99, close: 102, volume: 10 },
      // duplicate timestamp with updated close
      { time: 1700000060, open: 100, high: 104, low: 99, close: 103, volume: 15 },
      // malformed entries
      { time: 1700000180, open: Number.NaN, high: 105, low: 101, close: 104, volume: 12 },
      { time: 1700000240, open: 100, high: 105, low: 99, close: 104, volume: -1 },
      { time: -5, open: 100, high: 105, low: 99, close: 104, volume: 5 },
    ];

    const result = normalizeCandles(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      time: 1700000060,
      open: 100,
      high: 104,
      low: 99,
      close: 103,
      volume: 15,
    });
    expect(result[1]?.time).toBe(1700000120);
  });

  it('normalizes inverted high/low bounds defensively', () => {
    const result = normalizeCandles([
      { time: 1700000060, open: 100, high: 98, low: 105, close: 102, volume: 1 },
    ]);
    expect(result[0]?.high).toBe(105);
    expect(result[0]?.low).toBe(98);
  });

  it('computes precision from step size', () => {
    expect(precisionFromStep(1)).toBe(0);
    expect(precisionFromStep(0.1)).toBe(1);
    expect(precisionFromStep(0.01)).toBe(2);
    expect(precisionFromStep(0.0005)).toBe(4);
  });
});
