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

interface EmaCrossoverParams {
  fastPeriod: number;
  slowPeriod: number;
  direction: StrategyDirection;
  useTrendFilter: boolean;
}

const VALID_DIRECTIONS: readonly StrategyDirection[] = ['both', 'long-only', 'short-only'];

/**
 * Strictly causal Exponential Moving Average (EMA).
 * Value at index `i` depends solely on `candles[0..i]`. Zero look-ahead bias.
 */
function computeCausalEma(candles: readonly Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (period < 1 || candles.length < period) return result;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i]!.close;
  }

  let ema = sum / period;
  result[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < candles.length; i++) {
    ema = candles[i]!.close * k + ema * (1 - k);
    result[i] = ema;
  }

  return result;
}

export class EmaCrossoverStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'ema-crossover',
    version: '1.0.0',
    name: 'EMA Crossover',
    category: 'trend',
    summary: 'Трендовая стратегия на пересечении быстрой и медленной экспоненциальных скользящих средних.',
    logicDescription:
      'Генерирует намерение на вход в Long при пересечении быстрой EMA выше медленной на закрытии свечи и на вход в Short при обратном пересечении. Поддерживает двустороннюю торговлю (Long + Short) и режимы в одну сторону.',
    riskProfile: {
      level: 'medium',
      notes: [
        'В боковом рынке (флэте) возможны ложные пересечения (whipsaw).',
        'Сигналы формируются строго по закрытию свечи без заглядывания в будущее.',
        'Результаты на истории не гарантируют аналогичной доходности на реальном рынке.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 25,
    paramsSchema: [
      {
        key: 'fastPeriod',
        label: 'Быстрая EMA',
        description: 'Период быстрой экспоненциальной скользящей средней.',
        type: 'number',
        defaultValue: 9,
        min: 2,
        max: 100,
        step: 1,
      },
      {
        key: 'slowPeriod',
        label: 'Медленная EMA',
        description: 'Период медленной экспоненциальной скользящей средней (должен быть больше быстрой).',
        type: 'number',
        defaultValue: 21,
        min: 5,
        max: 300,
        step: 1,
      },
      {
        key: 'direction',
        label: 'Направление',
        description: 'Разрешённые направления сделок на фьючерсах.',
        type: 'select',
        defaultValue: 'both',
        options: [
          { value: 'both', label: 'Long + Short' },
          { value: 'long-only', label: 'Только Long' },
          { value: 'short-only', label: 'Только Short' },
        ],
      },
      {
        key: 'useTrendFilter',
        label: 'Фильтр тренда EMA(200)',
        description:
          'Входить в Long только выше EMA(200), в Short — только ниже EMA(200). Снижает ложные входы против глобального тренда.',
        type: 'boolean',
        defaultValue: false,
      },
    ],
    presets: [
      {
        id: 'scalp-9-21',
        name: 'Скальпинг 9 / 21',
        description: 'Быстрая реакция на импульсы (1m–15m).',
        params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
      },
      {
        id: 'swing-20-50',
        name: 'Свинг 20 / 50',
        description: 'Сбалансированный трендовый пресет (15m–4h).',
        params: { fastPeriod: 20, slowPeriod: 50, direction: 'both' },
      },
      {
        id: 'trend-50-200',
        name: 'Тренд 50 / 200',
        description: 'Классический «золотой / смертельный крест» (1h–1d).',
        params: { fastPeriod: 50, slowPeriod: 200, direction: 'both' },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];

    const fastRaw = raw.fastPeriod ?? 9;
    const slowRaw = raw.slowPeriod ?? 21;
    const dirRaw = raw.direction ?? 'both';
    const useTrendFilter = Boolean(raw.useTrendFilter ?? false);

    const fastPeriod = typeof fastRaw === 'number' ? fastRaw : Number(fastRaw);
    const slowPeriod = typeof slowRaw === 'number' ? slowRaw : Number(slowRaw);
    const direction = typeof dirRaw === 'string' ? dirRaw : '';

    if (!Number.isInteger(fastPeriod) || fastPeriod < 2 || fastPeriod > 100) {
      errors.push({
        field: 'fastPeriod',
        message: 'Быстрая EMA должна быть целым числом от 2 до 100.',
      });
    }

    if (!Number.isInteger(slowPeriod) || slowPeriod < 5 || slowPeriod > 300) {
      errors.push({
        field: 'slowPeriod',
        message: 'Медленная EMA должна быть целым числом от 5 до 300.',
      });
    }

    if (Number.isFinite(fastPeriod) && Number.isFinite(slowPeriod) && fastPeriod >= slowPeriod) {
      errors.push({
        field: 'fastPeriod',
        message: 'Период быстрой EMA должен быть строго меньше медленной EMA.',
      });
    }

    if (!VALID_DIRECTIONS.includes(direction as StrategyDirection)) {
      errors.push({
        field: 'direction',
        message: 'Направление должно быть both, long-only или short-only.',
      });
    }

    if (errors.length > 0) {
      return { valid: false, errors };
    }

    return {
      valid: true,
      errors: [],
      normalizedParams: {
        fastPeriod,
        slowPeriod,
        direction: direction as StrategyDirection,
        useTrendFilter,
      },
    };
  }

  evaluate(
    rawCandles: readonly Candle[],
    rawParams: Record<string, number | string | boolean>,
  ): StrategyEvaluationOutput {
    const validation = this.validateParams(rawParams);
    if (!validation.valid || !validation.normalizedParams) {
      return { intents: [], overlays: [] };
    }

    const params: EmaCrossoverParams = {
      fastPeriod: Number(validation.normalizedParams.fastPeriod),
      slowPeriod: Number(validation.normalizedParams.slowPeriod),
      direction: validation.normalizedParams.direction as StrategyDirection,
      useTrendFilter: Boolean(validation.normalizedParams.useTrendFilter),
    };

    const candles = normalizeCandles(rawCandles);
    if (candles.length === 0) {
      return { intents: [], overlays: [] };
    }

    const fastSeries = computeCausalEma(candles, params.fastPeriod);
    const slowSeries = computeCausalEma(candles, params.slowPeriod);
    const trendSeries = params.useTrendFilter ? computeCausalEma(candles, 200) : null;

    const fastPoints: StrategyOverlayPoint[] = [];
    const slowPoints: StrategyOverlayPoint[] = [];
    const trendPoints: StrategyOverlayPoint[] = [];
    const intents: StrategyIntent[] = [];

    for (let i = 0; i < candles.length; i++) {
      const candle = candles[i]!;
      const fastVal = fastSeries[i] ?? null;
      const slowVal = slowSeries[i] ?? null;
      const trendVal = trendSeries ? (trendSeries[i] ?? null) : null;

      if (fastVal !== null) {
        fastPoints.push({ time: candle.time, value: fastVal });
      }
      if (slowVal !== null) {
        slowPoints.push({ time: candle.time, value: slowVal });
      }
      if (trendVal !== null) {
        trendPoints.push({ time: candle.time, value: trendVal });
      }

      if (i === 0 || fastVal === null || slowVal === null) continue;
      const prevFast = fastSeries[i - 1] ?? null;
      const prevSlow = slowSeries[i - 1] ?? null;
      if (prevFast === null || prevSlow === null) continue;

      const bullishCross = prevFast <= prevSlow && fastVal > slowVal;
      const bearishCross = prevFast >= prevSlow && fastVal < slowVal;
      const allowLongTrend = !params.useTrendFilter || (trendVal !== null && candle.close > trendVal);
      const allowShortTrend = !params.useTrendFilter || (trendVal !== null && candle.close < trendVal);

      if (bullishCross) {
        if ((params.direction === 'both' || params.direction === 'long-only') && allowLongTrend) {
          intents.push({
            id: `${this.meta.id}:${candle.time}:ENTER_LONG`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'ENTER_LONG',
            side: 'LONG',
            reason: `EMA(${params.fastPeriod}) пересекла EMA(${params.slowPeriod}) снизу вверх${
              params.useTrendFilter ? ' (выше EMA200)' : ''
            }`,
            metadata: {
              fastEma: Number(fastVal.toFixed(6)),
              slowEma: Number(slowVal.toFixed(6)),
            },
          });
        } else if (params.direction === 'short-only' || params.direction === 'both') {
          // Even when EMA(200) trend filter blocks counter-trend ENTER_LONG, an open SHORT must still exit cleanly!
          intents.push({
            id: `${this.meta.id}:${candle.time}:EXIT_SHORT`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'EXIT_SHORT',
            side: 'SHORT',
            reason: `Выход из Short: EMA(${params.fastPeriod}) пересекла EMA(${params.slowPeriod}) вверх`,
            metadata: {
              fastEma: Number(fastVal.toFixed(6)),
              slowEma: Number(slowVal.toFixed(6)),
            },
          });
        }
      } else if (bearishCross) {
        if ((params.direction === 'both' || params.direction === 'short-only') && allowShortTrend) {
          intents.push({
            id: `${this.meta.id}:${candle.time}:ENTER_SHORT`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'ENTER_SHORT',
            side: 'SHORT',
            reason: `EMA(${params.fastPeriod}) пересекла EMA(${params.slowPeriod}) сверху вниз${
              params.useTrendFilter ? ' (ниже EMA200)' : ''
            }`,
            metadata: {
              fastEma: Number(fastVal.toFixed(6)),
              slowEma: Number(slowVal.toFixed(6)),
            },
          });
        } else if (params.direction === 'long-only' || params.direction === 'both') {
          // Even when EMA(200) trend filter blocks counter-trend ENTER_SHORT, an open LONG must still exit cleanly!
          intents.push({
            id: `${this.meta.id}:${candle.time}:EXIT_LONG`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'EXIT_LONG',
            side: 'LONG',
            reason: `Выход из Long: EMA(${params.fastPeriod}) пересекла EMA(${params.slowPeriod}) вниз`,
            metadata: {
              fastEma: Number(fastVal.toFixed(6)),
              slowEma: Number(slowVal.toFixed(6)),
            },
          });
        }
      }
    }

    const overlays = [
      {
        id: 'ema-fast',
        label: `EMA(${params.fastPeriod})`,
        color: '#38bdf8',
        lineWidth: 2 as const,
        points: fastPoints,
      },
      {
        id: 'ema-slow',
        label: `EMA(${params.slowPeriod})`,
        color: '#f59e0b',
        lineWidth: 2 as const,
        points: slowPoints,
      },
    ];

    if (params.useTrendFilter && trendPoints.length > 0) {
      overlays.push({
        id: 'ema-trend-200',
        label: 'EMA(200) Trend',
        color: '#a78bfa',
        lineWidth: 2 as const,
        points: trendPoints,
      });
    }

    return { intents, overlays };
  }
}
