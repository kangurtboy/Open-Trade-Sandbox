import type { Candle, StrategyOverlaySeries } from '@ots/shared';

export type IndicatorId = 'sma20' | 'ema50' | 'bb20' | 'vwap';

export interface IndicatorMeta {
  id: IndicatorId;
  label: string;
  shortLabel: string;
  color: string;
}

export const AVAILABLE_INDICATORS: readonly IndicatorMeta[] = [
  { id: 'sma20', label: 'SMA (20)', shortLabel: 'SMA20', color: '#38bdf8' },
  { id: 'ema50', label: 'EMA (50)', shortLabel: 'EMA50', color: '#f59e0b' },
  { id: 'bb20', label: 'Bollinger Bands (20, 2)', shortLabel: 'BB', color: '#a78bfa' },
  { id: 'vwap', label: 'VWAP (сессионный)', shortLabel: 'VWAP', color: '#ec4899' },
];

export function computeIndicatorOverlays(
  candles: readonly Candle[],
  enabled: readonly IndicatorId[],
): StrategyOverlaySeries[] {
  if (candles.length === 0 || enabled.length === 0) return [];
  const active = new Set(enabled);
  const series: StrategyOverlaySeries[] = [];

  if (active.has('sma20')) {
    const period = 20;
    const points: { time: number; value: number }[] = [];
    let sum = 0;
    for (let i = 0; i < candles.length; i++) {
      sum += candles[i]!.close;
      if (i >= period) sum -= candles[i - period]!.close;
      if (i >= period - 1) {
        points.push({ time: candles[i]!.time, value: sum / period });
      }
    }
    series.push({
      id: 'ind-sma20',
      label: 'SMA 20',
      color: '#38bdf8',
      lineWidth: 1,
      points,
    });
  }

  if (active.has('ema50')) {
    const period = 50;
    const k = 2 / (period + 1);
    const points: { time: number; value: number }[] = [];
    let ema = candles[0]!.close;
    for (let i = 0; i < candles.length; i++) {
      ema = i === 0 ? candles[i]!.close : candles[i]!.close * k + ema * (1 - k);
      if (i >= Math.min(period - 1, 10)) {
        points.push({ time: candles[i]!.time, value: ema });
      }
    }
    series.push({
      id: 'ind-ema50',
      label: 'EMA 50',
      color: '#f59e0b',
      lineWidth: 2,
      points,
    });
  }

  if (active.has('bb20')) {
    const period = 20;
    const mult = 2;
    const upper: { time: number; value: number }[] = [];
    const lower: { time: number; value: number }[] = [];
    for (let i = period - 1; i < candles.length; i++) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += candles[j]!.close;
      const mean = sum / period;
      let variance = 0;
      for (let j = i - period + 1; j <= i; j++) {
        const diff = candles[j]!.close - mean;
        variance += diff * diff;
      }
      const std = Math.sqrt(variance / period);
      upper.push({ time: candles[i]!.time, value: mean + mult * std });
      lower.push({ time: candles[i]!.time, value: mean - mult * std });
    }
    series.push(
      { id: 'ind-bb20-upper', label: 'BB Upper', color: '#a78bfa', lineWidth: 1, points: upper },
      { id: 'ind-bb20-lower', label: 'BB Lower', color: '#a78bfa', lineWidth: 1, points: lower },
    );
  }

  if (active.has('vwap')) {
    const points: { time: number; value: number }[] = [];
    let cumPv = 0;
    let cumVol = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i]!;
      const typical = (c.high + c.low + c.close) / 3;
      const vol = Math.max(c.volume, 0);
      cumPv += typical * vol;
      cumVol += vol;
      if (cumVol > 0) {
        points.push({ time: c.time, value: cumPv / cumVol });
      }
    }
    series.push({
      id: 'ind-vwap',
      label: 'VWAP',
      color: '#ec4899',
      lineWidth: 1,
      points,
    });
  }

  return series;
}
