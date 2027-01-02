import {
  TIMEFRAMES,
  normalizeCandles,
  type Candle,
  type StrategyDefinitionMeta,
  type StrategyDirection,
  type StrategyIntent,
  type StrategyOverlayPoint,
  type StrategyOverlaySeries,
  type StrategyValidationError,
  type StrategyValidationResult,
} from '@ots/shared';
import type { StrategyEvaluationOutput, StrategyImplementation } from './types.js';

interface BollingerBreakoutParams {
  period: number;
  stdDev: number;
  volumeMultiplier: number;
  minAdx: number;
  useTrendFilter: boolean;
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

export class BollingerVolumeBreakoutStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'bollinger-volume-breakout',
    version: '1.0.0',
    name: 'Bollinger Volume Breakout',
    category: 'momentum',
    summary:
      'Пробой границ Боллинджера с подтверждением всплеска объёма и фильтром силы тренда ADX.',
    logicDescription:
      'Входит в начале импульса при закрытии свечи за пределами полос Боллинджера, если объём превышает средний в заданное число раз и ADX подтверждает импульс. Закрывает позицию при возврате цены к средней линии (SMA) или по SL / TP / Trailing Stop.',
    riskProfile: {
      level: 'medium',
      notes: [
        'Входит на старте импульса без длинного запаздывания скользящих средних.',
        'Фильтр объёма и ADX отсекает большинство ложных пробоев во флэте.',
        'Сигналы формируются строго по закрытой свече без look-ahead bias.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 35,
    paramsSchema: [
      {
        key: 'period',
        label: 'Период Bollinger',
        description: 'Количество свечей для расчёта средней линии и стандартного отклонения.',
        type: 'number',
        defaultValue: 20,
        min: 10,
        max: 100,
        step: 1,
      },
      {
        key: 'stdDev',
        label: 'Ширина канала (σ)',
        description: 'Множитель стандартного отклонения для верхней и нижней границ.',
        type: 'number',
        defaultValue: 2,
        min: 1,
        max: 4,
        step: 0.1,
      },
      {
        key: 'volumeMultiplier',
        label: 'Всплеск объёма (×, 0 = выкл)',
        description: 'Минимальное отношение объёма пробойной свечи к среднему объёму за 20 свечей.',
        type: 'number',
        defaultValue: 1.5,
        min: 0,
        max: 5,
        step: 0.1,
      },
      {
        key: 'minAdx',
        label: 'Фильтр силы ADX(14) (0 = выкл)',
        description: 'Минимальное значение ADX(14) для подтверждения импульса.',
        type: 'number',
        defaultValue: 20,
        min: 0,
        max: 50,
        step: 1,
      },
      {
        key: 'useTrendFilter',
        label: 'Фильтр тренда EMA(200)',
        description: 'Входить в Long только выше EMA(200), в Short только ниже EMA(200).',
        type: 'boolean',
        defaultValue: false,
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
        id: 'bb-impulse',
        name: 'Импульс 20 / 2σ · Vol 1.5×',
        description: 'Баланс скорости входа и фильтрации ложных пробоев.',
        params: {
          period: 20,
          stdDev: 2,
          volumeMultiplier: 1.5,
          minAdx: 20,
          useTrendFilter: false,
          direction: 'both',
        },
      },
      {
        id: 'bb-fast',
        name: 'Быстрый 15 / 1.8σ',
        description: 'Более частые пробои для 5m–15m.',
        params: {
          period: 15,
          stdDev: 1.8,
          volumeMultiplier: 1.3,
          minAdx: 18,
          useTrendFilter: false,
          direction: 'both',
        },
      },
      {
        id: 'bb-trend',
        name: 'По тренду · EMA200 + ADX 25',
        description: 'Консервативный пробой строго по старшему тренду.',
        params: {
          period: 20,
          stdDev: 2.2,
          volumeMultiplier: 1.6,
          minAdx: 25,
          useTrendFilter: true,
          direction: 'both',
        },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];
    const period = Number(raw.period ?? 20);
    const stdDev = Number(raw.stdDev ?? 2);
    const volumeMultiplier = Number(raw.volumeMultiplier ?? 1.5);
    const minAdx = Number(raw.minAdx ?? 20);
    const useTrendFilter = raw.useTrendFilter === true || raw.useTrendFilter === 'true';
    const direction = String(raw.direction ?? 'both') as StrategyDirection;

    if (!Number.isInteger(period) || period < 10 || period > 100) {
      errors.push({ field: 'period', message: 'Период Bollinger должен быть от 10 до 100' });
    }
    if (!Number.isFinite(stdDev) || stdDev < 1 || stdDev > 4) {
      errors.push({ field: 'stdDev', message: 'Ширина канала σ должна быть от 1 до 4' });
    }
    if (!Number.isFinite(volumeMultiplier) || volumeMultiplier < 0 || volumeMultiplier > 5) {
      errors.push({
        field: 'volumeMultiplier',
        message: 'Всплеск объёма должен быть от 0 до 5',
      });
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
        period,
        stdDev,
        volumeMultiplier,
        minAdx,
        useTrendFilter,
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

    const params: BollingerBreakoutParams = {
      period: Number(validation.normalizedParams.period),
      stdDev: Number(validation.normalizedParams.stdDev),
      volumeMultiplier: Number(validation.normalizedParams.volumeMultiplier),
      minAdx: Number(validation.normalizedParams.minAdx),
      useTrendFilter: Boolean(validation.normalizedParams.useTrendFilter),
      direction: validation.normalizedParams.direction as StrategyDirection,
    };

    const candles = normalizeCandles(rawCandles);
    if (candles.length < params.period + 2) {
      return { intents: [], overlays: [] };
    }

    const basisArr: (number | null)[] = new Array(candles.length).fill(null);
    const upperArr: (number | null)[] = new Array(candles.length).fill(null);
    const lowerArr: (number | null)[] = new Array(candles.length).fill(null);

    const basisPoints: StrategyOverlayPoint[] = [];
    const upperPoints: StrategyOverlayPoint[] = [];
    const lowerPoints: StrategyOverlayPoint[] = [];

    for (let i = params.period - 1; i < candles.length; i++) {
      let sum = 0;
      for (let j = i - params.period + 1; j <= i; j++) {
        sum += candles[j]!.close;
      }
      const mean = sum / params.period;
      let varianceSum = 0;
      for (let j = i - params.period + 1; j <= i; j++) {
        const diff = candles[j]!.close - mean;
        varianceSum += diff * diff;
      }
      const sd = Math.sqrt(varianceSum / params.period);
      const upper = mean + params.stdDev * sd;
      const lower = mean - params.stdDev * sd;

      basisArr[i] = mean;
      upperArr[i] = upper;
      lowerArr[i] = lower;

      const t = candles[i]!.time;
      basisPoints.push({ time: t, value: Number(mean.toFixed(6)) });
      upperPoints.push({ time: t, value: Number(upper.toFixed(6)) });
      lowerPoints.push({ time: t, value: Number(lower.toFixed(6)) });
    }

    const adxSeries = params.minAdx > 0 ? computeCausalAdx(candles, 14) : null;
    const trendEma = params.useTrendFilter ? computeCausalEma(candles, 200) : null;
    const trendPoints: StrategyOverlayPoint[] = [];
    if (trendEma) {
      for (let i = 0; i < candles.length; i++) {
        const v = trendEma[i];
        if (v !== null && v !== undefined) {
          trendPoints.push({ time: candles[i]!.time, value: Number(v.toFixed(6)) });
        }
      }
    }

    const volWindow = 20;
    const intents: StrategyIntent[] = [];
    let activeSide: 'LONG' | 'SHORT' | null = null;

    for (let i = params.period; i < candles.length; i++) {
      const c = candles[i]!;
      const prev = candles[i - 1]!;
      const basis = basisArr[i];
      const upper = upperArr[i];
      const lower = lowerArr[i];
      const prevUpper = upperArr[i - 1];
      const prevLower = lowerArr[i - 1];
      if (
        basis === null ||
        basis === undefined ||
        upper === null ||
        upper === undefined ||
        lower === null ||
        lower === undefined ||
        prevUpper === null ||
        prevUpper === undefined ||
        prevLower === null ||
        prevLower === undefined
      ) {
        continue;
      }

      // Skip completely flat bands (zero volatility)
      if (upper <= lower) continue;

      // Mean-reversion exit when price returns across BB basis
      if (activeSide === 'LONG' && c.close < basis) {
        intents.push({
          id: `${this.meta.id}-${c.time}-exit-long`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'EXIT_LONG',
          side: 'LONG',
          reason: `Цена вернулась ниже средней BB(${params.period})`,
        });
        activeSide = null;
      } else if (activeSide === 'SHORT' && c.close > basis) {
        intents.push({
          id: `${this.meta.id}-${c.time}-exit-short`,
          strategyId: this.meta.id,
          strategyVersion: this.meta.version,
          candleTime: c.time,
          price: c.close,
          action: 'EXIT_SHORT',
          side: 'SHORT',
          reason: `Цена вернулась выше средней BB(${params.period})`,
        });
        activeSide = null;
      }

      // Volume spike check strictly against prior 20 closed candles
      let volumeOk = true;
      let volRatio = 1;
      if (params.volumeMultiplier > 0 && i >= volWindow) {
        let volSum = 0;
        for (let j = i - volWindow; j < i; j++) {
          volSum += candles[j]!.volume;
        }
        const avgVol = volSum / volWindow;
        volRatio = avgVol > 0 ? c.volume / avgVol : 0;
        volumeOk = avgVol > 0 && volRatio >= params.volumeMultiplier;
      }

      // ADX strength check
      let adxOk = true;
      let adxVal: number | null = null;
      if (adxSeries && params.minAdx > 0) {
        adxVal = adxSeries[i] ?? null;
        adxOk = adxVal !== null && adxVal >= params.minAdx;
      }

      const tEmaVal = trendEma ? (trendEma[i] ?? null) : null;
      const longTrendOk = !params.useTrendFilter || (tEmaVal !== null && c.close > tEmaVal);
      const shortTrendOk = !params.useTrendFilter || (tEmaVal !== null && c.close < tEmaVal);

      const brokeUp = prev.close <= prevUpper && c.close > upper;
      const brokeDown = prev.close >= prevLower && c.close < lower;

      if (
        brokeUp &&
        volumeOk &&
        adxOk &&
        longTrendOk &&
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
          reason: `Пробой верхней BB(${params.period},${params.stdDev}σ)${
            params.volumeMultiplier > 0 ? ` · Vol ${volRatio.toFixed(1)}×` : ''
          }${adxVal !== null ? ` · ADX ${adxVal.toFixed(0)}` : ''}`,
        });
        activeSide = 'LONG';
      } else if (
        brokeDown &&
        volumeOk &&
        adxOk &&
        shortTrendOk &&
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
          reason: `Пробой нижней BB(${params.period},${params.stdDev}σ)${
            params.volumeMultiplier > 0 ? ` · Vol ${volRatio.toFixed(1)}×` : ''
          }${adxVal !== null ? ` · ADX ${adxVal.toFixed(0)}` : ''}`,
        });
        activeSide = 'SHORT';
      }
    }

    const overlays: StrategyOverlaySeries[] = [
      {
        id: 'bb-upper',
        label: `BB Upper (${params.period}, ${params.stdDev}σ)`,
        color: '#38bdf8',
        lineWidth: 1,
        points: upperPoints,
      },
      {
        id: 'bb-basis',
        label: `BB Basis (${params.period})`,
        color: '#94a3b8',
        lineWidth: 1,
        points: basisPoints,
      },
      {
        id: 'bb-lower',
        label: `BB Lower (${params.period}, ${params.stdDev}σ)`,
        color: '#a78bfa',
        lineWidth: 1,
        points: lowerPoints,
      },
    ];
    if (trendPoints.length > 0) {
      overlays.push({
        id: 'bb-trend-ema200',
        label: 'EMA(200) Тренд',
        color: '#f59e0b',
        lineWidth: 2,
        points: trendPoints,
      });
    }

    return { intents, overlays };
  }
}
