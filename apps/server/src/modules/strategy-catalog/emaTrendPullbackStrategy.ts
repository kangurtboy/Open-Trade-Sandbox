import {
  TIMEFRAMES,
  normalizeCandles,
  type Candle,
  type StrategyDefinitionMeta,
  type StrategyDirection,
  type StrategyIntent,
  type StrategyOverlayPoint,
  type StrategyValidationError,
  type StrategyValidationResult,
} from '@ots/shared';
import type { StrategyEvaluationOutput, StrategyImplementation } from './types.js';

interface EmaTrendPullbackParams {
  pullbackPeriod: number;
  fastTrendPeriod: number;
  slowTrendPeriod: number;
  rsiPullback: number;
  minAdx: number;
  direction: StrategyDirection;
}

const VALID_DIRECTIONS: readonly StrategyDirection[] = ['both', 'long-only', 'short-only'];

function computeCausalEma(candles: readonly Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (period < 1 || candles.length < period) return result;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += candles[i]!.close;
  let ema = sum / period;
  result[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < candles.length; i++) {
    ema = candles[i]!.close * k + ema * (1 - k);
    result[i] = ema;
  }
  return result;
}

function computeCausalRsi(candles: readonly Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return result;
}

function computeCausalAdx(candles: readonly Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length < period * 2 + 1) return result;

  const tr: number[] = new Array(candles.length).fill(0);
  const plusDm: number[] = new Array(candles.length).fill(0);
  const minusDm: number[] = new Array(candles.length).fill(0);

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!;
    const p = candles[i - 1]!;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const up = c.high - p.high;
    const down = p.low - c.low;
    plusDm[i] = up > down && up > 0 ? up : 0;
    minusDm[i] = down > up && down > 0 ? down : 0;
  }

  let sTr = 0;
  let sPlus = 0;
  let sMinus = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i]!;
    sPlus += plusDm[i]!;
    sMinus += minusDm[i]!;
  }

  const dxValues: number[] = [];
  for (let i = period; i < candles.length; i++) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i]!;
      sPlus = sPlus - sPlus / period + plusDm[i]!;
      sMinus = sMinus - sMinus / period + minusDm[i]!;
    }
    const pDi = sTr > 0 ? (100 * sPlus) / sTr : 0;
    const mDi = sTr > 0 ? (100 * sMinus) / sTr : 0;
    const diSum = pDi + mDi;
    const dx = diSum > 0 ? (100 * Math.abs(pDi - mDi)) / diSum : 0;
    dxValues.push(dx);

    if (dxValues.length === period) {
      result[i] = dxValues.reduce((a, b) => a + b, 0) / period;
    } else if (dxValues.length > period) {
      const prevAdx = result[i - 1] ?? dx;
      result[i] = (prevAdx * (period - 1) + dx) / period;
    }
  }
  return result;
}

export class EmaTrendPullbackStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'ema-trend-pullback',
    version: '1.0.0',
    name: 'EMA Trend Pullback',
    category: 'trend',
    summary:
      'Вход строго по тренду (EMA 50/200 + ADX) на откате к быстрой EMA с подтверждением разворота свечи.',
    logicDescription:
      'Определяет главный тренд (быстрая тренд-EMA выше/ниже медленной + ADX), ждёт локальный откат цены к быстрой EMA / зоне RSI и входит по тренду в момент возврата свечи за линию отката. Выходит при смене тренда или по SL / TP / Trailing Stop.',
    riskProfile: {
      level: 'medium',
      notes: [
        'Не заходит на пике движения — ждёт откат, что улучшает цену входа и R:R.',
        'Никогда не торгует против старшего тренда EMA.',
        'Сигналы формируются строго по закрытой свече без look-ahead bias.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 60,
    paramsSchema: [
      {
        key: 'pullbackPeriod',
        label: 'EMA отката',
        description: 'Быстрая EMA, к которой ожидается откат внутри тренда.',
        type: 'number',
        defaultValue: 20,
        min: 5,
        max: 50,
        step: 1,
      },
      {
        key: 'fastTrendPeriod',
        label: 'Быстрый тренд EMA',
        description: 'Средняя EMA для определения направления тренда.',
        type: 'number',
        defaultValue: 50,
        min: 15,
        max: 120,
        step: 1,
      },
      {
        key: 'slowTrendPeriod',
        label: 'Главный тренд EMA',
        description: 'Старшая EMA, задающая глобальный тренд.',
        type: 'number',
        defaultValue: 200,
        min: 40,
        max: 300,
        step: 5,
      },
      {
        key: 'rsiPullback',
        label: 'Порог отката RSI(14)',
        description: 'Для Long ждёт RSI <= порога; для Short ждёт RSI >= (100 - порог).',
        type: 'number',
        defaultValue: 42,
        min: 20,
        max: 55,
        step: 1,
      },
      {
        key: 'minAdx',
        label: 'Фильтр тренда ADX(14) (0 = выкл)',
        description: 'Минимальная сила тренда ADX(14) для входа.',
        type: 'number',
        defaultValue: 20,
        min: 0,
        max: 50,
        step: 1,
      },
      {
        key: 'direction',
        label: 'Направление',
        description: 'Разрешённые стороны сделок.',
        type: 'select',
        defaultValue: 'both',
        options: [
          { value: 'both', label: 'Long + Short' },
          { value: 'long-only', label: 'Только Long' },
          { value: 'short-only', label: 'Только Short' },
        ],
      },
    ],
    presets: [
      {
        id: 'pullback-classic',
        name: 'Классика 20/50/200 · ADX 20',
        description: 'Сбалансированный тренд-откат для 5m–15m.',
        params: {
          pullbackPeriod: 20,
          fastTrendPeriod: 50,
          slowTrendPeriod: 200,
          rsiPullback: 42,
          minAdx: 20,
          direction: 'both',
        },
      },
      {
        id: 'pullback-fast',
        name: 'Быстрый 12/34/100 · ADX 25',
        description: 'Быстрее реагирует на смену тренда для 1m–5m.',
        params: {
          pullbackPeriod: 12,
          fastTrendPeriod: 34,
          slowTrendPeriod: 100,
          rsiPullback: 45,
          minAdx: 25,
          direction: 'both',
        },
      },
      {
        id: 'pullback-deep',
        name: 'Глубокий откат RSI 35',
        description: 'Редкие, но точные входы на глубоких откатах по тренду.',
        params: {
          pullbackPeriod: 20,
          fastTrendPeriod: 50,
          slowTrendPeriod: 200,
          rsiPullback: 35,
          minAdx: 22,
          direction: 'both',
        },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];
    const pullbackPeriod = Number(raw.pullbackPeriod ?? 20);
    const fastTrendPeriod = Number(raw.fastTrendPeriod ?? 50);
    const slowTrendPeriod = Number(raw.slowTrendPeriod ?? 200);
    const rsiPullback = Number(raw.rsiPullback ?? 42);
    const minAdx = Number(raw.minAdx ?? 20);
    const direction = String(raw.direction ?? 'both') as StrategyDirection;

    if (!Number.isInteger(pullbackPeriod) || pullbackPeriod < 5 || pullbackPeriod > 50) {
      errors.push({ field: 'pullbackPeriod', message: 'EMA отката должна быть от 5 до 50' });
    }
    if (!Number.isInteger(fastTrendPeriod) || fastTrendPeriod < 15 || fastTrendPeriod > 120) {
      errors.push({
        field: 'fastTrendPeriod',
        message: 'Быстрый тренд EMA должен быть от 15 до 120',
      });
    }
    if (!Number.isInteger(slowTrendPeriod) || slowTrendPeriod < 40 || slowTrendPeriod > 300) {
      errors.push({
        field: 'slowTrendPeriod',
        message: 'Главный тренд EMA должен быть от 40 до 300',
      });
    }
    if (pullbackPeriod >= fastTrendPeriod) {
      errors.push({
        field: 'pullbackPeriod',
        message: 'EMA отката должна быть меньше быстрого тренда EMA',
      });
    }
    if (fastTrendPeriod >= slowTrendPeriod) {
      errors.push({
        field: 'fastTrendPeriod',
        message: 'Быстрый тренд EMA должен быть меньше главного тренда EMA',
      });
    }
    if (!Number.isFinite(rsiPullback) || rsiPullback < 20 || rsiPullback > 55) {
      errors.push({ field: 'rsiPullback', message: 'Порог отката RSI должен быть от 20 до 55' });
    }
    if (!Number.isFinite(minAdx) || minAdx < 0 || minAdx > 50) {
      errors.push({ field: 'minAdx', message: 'Фильтр ADX(14) должен быть от 0 до 50' });
    }
    if (!VALID_DIRECTIONS.includes(direction)) {
      errors.push({ field: 'direction', message: 'Некорректное направление торговли' });
    }

    if (errors.length > 0) {
      return { valid: false, errors };
    }

    return {
      valid: true,
      errors: [],
      normalizedParams: {
        pullbackPeriod,
        fastTrendPeriod,
        slowTrendPeriod,
        rsiPullback,
        minAdx,
        direction,
      },
    };
  }

  evaluate(
    rawCandles: readonly Candle[],
    rawParams: Record<string, unknown>,
  ): StrategyEvaluationOutput {
    const validation = this.validateParams(rawParams);
    if (!validation.valid || !validation.normalizedParams) {
      return { intents: [], overlays: [] };
    }

    const params: EmaTrendPullbackParams = {
      pullbackPeriod: Number(validation.normalizedParams.pullbackPeriod),
      fastTrendPeriod: Number(validation.normalizedParams.fastTrendPeriod),
      slowTrendPeriod: Number(validation.normalizedParams.slowTrendPeriod),
      rsiPullback: Number(validation.normalizedParams.rsiPullback),
      minAdx: Number(validation.normalizedParams.minAdx),
      direction: validation.normalizedParams.direction as StrategyDirection,
    };

    const candles = normalizeCandles(rawCandles);
    if (candles.length < params.slowTrendPeriod + 2) {
      return { intents: [], overlays: [] };
    }

    const pbEma = computeCausalEma(candles, params.pullbackPeriod);
    const fastEma = computeCausalEma(candles, params.fastTrendPeriod);
    const slowEma = computeCausalEma(candles, params.slowTrendPeriod);
    const rsiSeries = computeCausalRsi(candles, 14);
    const adxSeries = params.minAdx > 0 ? computeCausalAdx(candles, 14) : null;

    const pbPoints: StrategyOverlayPoint[] = [];
    const fastPoints: StrategyOverlayPoint[] = [];
    const slowPoints: StrategyOverlayPoint[] = [];

    for (let i = 0; i < candles.length; i++) {
      const t = candles[i]!.time;
      const pb = pbEma[i];
      const f = fastEma[i];
      const s = slowEma[i];
      if (pb !== null && pb !== undefined) pbPoints.push({ time: t, value: Number(pb.toFixed(6)) });
      if (f !== null && f !== undefined) fastPoints.push({ time: t, value: Number(f.toFixed(6)) });
      if (s !== null && s !== undefined) slowPoints.push({ time: t, value: Number(s.toFixed(6)) });
    }

    const intents: StrategyIntent[] = [];
    let activeSide: 'LONG' | 'SHORT' | null = null;
    let longPullbackArmed = false;
    let shortPullbackArmed = false;

    const shortRsiThreshold = 100 - params.rsiPullback;

    for (let i = params.slowTrendPeriod; i < candles.length; i++) {
      const c = candles[i]!;
      const pb = pbEma[i];
      const f = fastEma[i];
      const s = slowEma[i];
      const rsi = rsiSeries[i];
      if (
        pb === null ||
        pb === undefined ||
        f === null ||
        f === undefined ||
        s === null ||
        s === undefined ||
        rsi === null ||
        rsi === undefined
      ) {
        continue;
      }

      const upTrend = f > s;
      const downTrend = f < s;

      // Exit on major trend flip
      if (activeSide === 'LONG' && downTrend) {
        intents.push({
          id: `${this.meta.id}-${c.time}-exit-long`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'EXIT_LONG',
          side: 'LONG',
          reason: `Смена тренда: EMA(${params.fastTrendPeriod}) ниже EMA(${params.slowTrendPeriod})`,
        });
        activeSide = null;
        longPullbackArmed = false;
      } else if (activeSide === 'SHORT' && upTrend) {
        intents.push({
          id: `${this.meta.id}-${c.time}-exit-short`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'EXIT_SHORT',
          side: 'SHORT',
          reason: `Смена тренда: EMA(${params.fastTrendPeriod}) выше EMA(${params.slowTrendPeriod})`,
        });
        activeSide = null;
        shortPullbackArmed = false;
      }

      // Reset arming when trend changes
      if (!upTrend) longPullbackArmed = false;
      if (!downTrend) shortPullbackArmed = false;

      // Arm pullback detector when price dips into pullback zone inside an established trend
      if (upTrend && (rsi <= params.rsiPullback || c.low <= pb)) {
        longPullbackArmed = true;
      }
      if (downTrend && (rsi >= shortRsiThreshold || c.high >= pb)) {
        shortPullbackArmed = true;
      }

      let adxOk = true;
      let adxVal: number | null = null;
      if (adxSeries && params.minAdx > 0) {
        adxVal = adxSeries[i] ?? null;
        adxOk = adxVal !== null && adxVal >= params.minAdx;
      }

      // Confirmed bullish resumption after pullback in uptrend
      if (
        upTrend &&
        longPullbackArmed &&
        adxOk &&
        c.close > pb &&
        c.close > c.open &&
        c.close > s &&
        activeSide !== 'LONG' &&
        (params.direction === 'both' || params.direction === 'long-only')
      ) {
        intents.push({
          id: `${this.meta.id}-${c.time}-long`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'ENTER_LONG',
          side: 'LONG',
          reason: `Откат по тренду вверх: возврат выше EMA(${params.pullbackPeriod}) · RSI ${rsi.toFixed(0)}${
            adxVal !== null ? ` · ADX ${adxVal.toFixed(0)}` : ''
          }`,
        });
        activeSide = 'LONG';
        longPullbackArmed = false;
      } else if (
        downTrend &&
        shortPullbackArmed &&
        adxOk &&
        c.close < pb &&
        c.close < c.open &&
        c.close < s &&
        activeSide !== 'SHORT' &&
        (params.direction === 'both' || params.direction === 'short-only')
      ) {
        intents.push({
          id: `${this.meta.id}-${c.time}-short`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'ENTER_SHORT',
          side: 'SHORT',
          reason: `Откат по тренду вниз: возврат ниже EMA(${params.pullbackPeriod}) · RSI ${rsi.toFixed(0)}${
            adxVal !== null ? ` · ADX ${adxVal.toFixed(0)}` : ''
          }`,
        });
        activeSide = 'SHORT';
        shortPullbackArmed = false;
      }
    }

    return {
      intents,
      overlays: [
        {
          id: 'pb-ema',
          label: `EMA(${params.pullbackPeriod}) Откат`,
          color: '#2dd4bf',
          lineWidth: 1,
          points: pbPoints,
        },
        {
          id: 'pb-fast-trend',
          label: `EMA(${params.fastTrendPeriod}) Тренд`,
          color: '#38bdf8',
          lineWidth: 2,
          points: fastPoints,
        },
        {
          id: 'pb-slow-trend',
          label: `EMA(${params.slowTrendPeriod}) Глобал`,
          color: '#f59e0b',
          lineWidth: 2,
          points: slowPoints,
        },
      ],
    };
  }
}
