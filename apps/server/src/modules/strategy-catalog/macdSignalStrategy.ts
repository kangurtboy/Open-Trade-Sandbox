import {
  TIMEFRAMES,
  normalizeCandles,
  type Candle,
  type StrategyDefinitionMeta,
  type StrategyDirection,
  type StrategyIntent,
  type StrategyValidationError,
  type StrategyValidationResult,
} from '@ots/shared';
import type { StrategyEvaluationOutput, StrategyImplementation } from './types.js';

const VALID_DIRECTIONS: readonly StrategyDirection[] = ['both', 'long-only', 'short-only'];

function computeCausalEmaValues(values: readonly (number | null)[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(values.length).fill(null);
  if (period < 1) return result;

  let seedCount = 0;
  let seedSum = 0;
  let ema: number | null = null;
  const k = 2 / (period + 1);

  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? null;
    if (v === null) continue;

    if (ema === null) {
      seedSum += v;
      seedCount += 1;
      if (seedCount === period) {
        ema = seedSum / period;
        result[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      result[i] = ema;
    }
  }

  return result;
}

export class MacdSignalStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'macd-signal',
    version: '1.0.0',
    name: 'MACD Signal',
    category: 'momentum',
    summary: 'Импульсная стратегия на пересечении линии MACD и сигнальной линии.',
    logicDescription:
      'Вычисляет MACD как разницу быстрой и медленной EMA и сглаженную сигнальную линию. При пересечении MACD выше сигнальной формируется намерение Long, при обратном пересечении — Short.',
    riskProfile: {
      level: 'medium',
      notes: [
        'Является запаздывающим индикатором: на резких разворотах вход происходит после части движения.',
        'На узком боковике возможны частые пересечения около нуля.',
        'Сигналы на истории не гарантируют аналогичного результата в реальной торговле.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 35,
    paramsSchema: [
      {
        key: 'fastPeriod',
        label: 'Быстрая EMA',
        description: 'Период быстрой EMA для расчёта MACD.',
        type: 'number',
        defaultValue: 12,
        min: 2,
        max: 100,
        step: 1,
      },
      {
        key: 'slowPeriod',
        label: 'Медленная EMA',
        description: 'Период медленной EMA (строго больше быстрой).',
        type: 'number',
        defaultValue: 26,
        min: 5,
        max: 200,
        step: 1,
      },
      {
        key: 'signalPeriod',
        label: 'Сигнальная EMA',
        description: 'Период сглаживания сигнальной линии MACD.',
        type: 'number',
        defaultValue: 9,
        min: 2,
        max: 50,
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
    ],
    presets: [
      {
        id: 'standard-12-26-9',
        name: 'Стандарт 12/26/9',
        description: 'Классические параметры Джеральда Аппеля.',
        params: { fastPeriod: 12, slowPeriod: 26, signalPeriod: 9, direction: 'both' },
      },
      {
        id: 'fast-8-17-9',
        name: 'Быстрый 8/17/9',
        description: 'Ускоренная реакция для активного рынка.',
        params: { fastPeriod: 8, slowPeriod: 17, signalPeriod: 9, direction: 'both' },
      },
      {
        id: 'slow-19-39-9',
        name: 'Медленный 19/39/9',
        description: 'Фильтрация шума на трендовых участках.',
        params: { fastPeriod: 19, slowPeriod: 39, signalPeriod: 9, direction: 'both' },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];
    const fastPeriod = Number(raw.fastPeriod ?? 12);
    const slowPeriod = Number(raw.slowPeriod ?? 26);
    const signalPeriod = Number(raw.signalPeriod ?? 9);
    const direction = String(raw.direction ?? 'both');

    if (!Number.isInteger(fastPeriod) || fastPeriod < 2 || fastPeriod > 100) {
      errors.push({ field: 'fastPeriod', message: 'Быстрая EMA должна быть от 2 до 100.' });
    }
    if (!Number.isInteger(slowPeriod) || slowPeriod < 5 || slowPeriod > 200) {
      errors.push({ field: 'slowPeriod', message: 'Медленная EMA должна быть от 5 до 200.' });
    }
    if (Number.isFinite(fastPeriod) && Number.isFinite(slowPeriod) && fastPeriod >= slowPeriod) {
      errors.push({
        field: 'fastPeriod',
        message: 'Быстрая EMA должна быть строго меньше медленной EMA.',
      });
    }
    if (!Number.isInteger(signalPeriod) || signalPeriod < 2 || signalPeriod > 50) {
      errors.push({ field: 'signalPeriod', message: 'Сигнальная EMA должна быть от 2 до 50.' });
    }
    if (!VALID_DIRECTIONS.includes(direction as StrategyDirection)) {
      errors.push({
        field: 'direction',
        message: 'Направление должно быть both, long-only или short-only.',
      });
    }

    if (errors.length > 0) return { valid: false, errors };
    return {
      valid: true,
      errors: [],
      normalizedParams: {
        fastPeriod,
        slowPeriod,
        signalPeriod,
        direction: direction as StrategyDirection,
      },
    };
  }

  evaluate(
    rawCandles: readonly Candle[],
    rawParams: Record<string, number | string | boolean>,
  ): StrategyEvaluationOutput {
    const validation = this.validateParams(rawParams);
    if (!validation.valid || !validation.normalizedParams) {
      return { intents: [], overlays: [], priceLines: [] };
    }

    const fastPeriod = Number(validation.normalizedParams.fastPeriod);
    const slowPeriod = Number(validation.normalizedParams.slowPeriod);
    const signalPeriod = Number(validation.normalizedParams.signalPeriod);
    const direction = validation.normalizedParams.direction as StrategyDirection;

    const candles = normalizeCandles(rawCandles);
    if (candles.length === 0) return { intents: [], overlays: [], priceLines: [] };

    const closes = candles.map((c) => c.close);
    const fastEma = computeCausalEmaValues(closes, fastPeriod);
    const slowEma = computeCausalEmaValues(closes, slowPeriod);
    const macdLine = candles.map((_, i) => {
      const f = fastEma[i] ?? null;
      const s = slowEma[i] ?? null;
      return f !== null && s !== null ? f - s : null;
    });
    const signalLine = computeCausalEmaValues(macdLine, signalPeriod);

    const intents: StrategyIntent[] = [];
    let position: 'FLAT' | 'LONG' | 'SHORT' = 'FLAT';

    for (let i = 1; i < candles.length; i++) {
      const prevMacd = macdLine[i - 1] ?? null;
      const prevSig = signalLine[i - 1] ?? null;
      const currMacd = macdLine[i] ?? null;
      const currSig = signalLine[i] ?? null;
      if (prevMacd === null || prevSig === null || currMacd === null || currSig === null) {
        continue;
      }

      const candle = candles[i]!;
      const bullish = prevMacd <= prevSig && currMacd > currSig;
      const bearish = prevMacd >= prevSig && currMacd < currSig;

      if (bullish) {
        if (direction === 'both' || direction === 'long-only') {
          if (position !== 'LONG') {
            position = 'LONG';
            intents.push({
              id: `${this.meta.id}:${candle.time}:ENTER_LONG`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'ENTER_LONG',
              side: 'LONG',
              reason: `MACD пересекла сигнальную снизу вверх (${currMacd.toFixed(2)} > ${currSig.toFixed(2)})`,
              metadata: {
                macd: Number(currMacd.toFixed(4)),
                signal: Number(currSig.toFixed(4)),
              },
            });
          }
        } else if (direction === 'short-only' && position === 'SHORT') {
          position = 'FLAT';
          intents.push({
            id: `${this.meta.id}:${candle.time}:EXIT_SHORT`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'EXIT_SHORT',
            side: 'SHORT',
            reason: `Выход из Short: MACD пересекла сигнальную вверх`,
          });
        }
      } else if (bearish) {
        if (direction === 'both' || direction === 'short-only') {
          if (position !== 'SHORT') {
            position = 'SHORT';
            intents.push({
              id: `${this.meta.id}:${candle.time}:ENTER_SHORT`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'ENTER_SHORT',
              side: 'SHORT',
              reason: `MACD пересекла сигнальную сверху вниз (${currMacd.toFixed(2)} < ${currSig.toFixed(2)})`,
              metadata: {
                macd: Number(currMacd.toFixed(4)),
                signal: Number(currSig.toFixed(4)),
              },
            });
          }
        } else if (direction === 'long-only' && position === 'LONG') {
          position = 'FLAT';
          intents.push({
            id: `${this.meta.id}:${candle.time}:EXIT_LONG`,
            strategyId: this.meta.id,
            strategyVersion: this.meta.version,
            candleTime: candle.time,
            price: candle.close,
            action: 'EXIT_LONG',
            side: 'LONG',
            reason: `Выход из Long: MACD пересекла сигнальную вниз`,
          });
        }
      }
    }

    return { intents, overlays: [], priceLines: [] };
  }
}
