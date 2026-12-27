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

/**
 * Strictly causal Wilder's RSI.
 * Value at index `i` depends solely on `candles[0..i]`. Zero look-ahead bias.
 */
function computeCausalRsi(candles: readonly Candle[], period: number): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (period < 2 || candles.length <= period) return result;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    if (diff > 0) gainSum += diff;
    else if (diff < 0) lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;

  const toRsi = (g: number, l: number): number => {
    if (g === 0 && l === 0) return 50;
    if (l === 0) return 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  result[period] = toRsi(avgGain, avgLoss);

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i]!.close - candles[i - 1]!.close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = toRsi(avgGain, avgLoss);
  }

  return result;
}

export class RsiMeanReversionStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'rsi-mean-reversion',
    version: '1.0.0',
    name: 'RSI Mean-Reversion',
    category: 'mean-reversion',
    summary: 'Контртрендовая стратегия возврата к среднему на выходе RSI из зон перепроданности и перекупленности.',
    logicDescription:
      'Генерирует намерение на Long при выходе RSI снизу вверх из зоны перепроданности и на Short при выходе сверху вниз из зоны перекупленности. Расчёт строго каузальный по закрытию свечи.',
    riskProfile: {
      level: 'medium',
      notes: [
        'На сильных безоткатных трендах RSI может долго оставаться в экстремальной зоне.',
        'Рекомендуется использовать совместно со стоп-лоссами на этапе бэктеста и демо-счёта.',
        'Сигналы на истории не гарантируют аналогичного результата на реальном рынке.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 20,
    paramsSchema: [
      {
        key: 'period',
        label: 'Период RSI',
        description: 'Количество свечей для расчёта индекса относительной силы (Wilder).',
        type: 'number',
        defaultValue: 14,
        min: 2,
        max: 100,
        step: 1,
      },
      {
        key: 'oversold',
        label: 'Перепроданность',
        description: 'Нижний порог RSI для сигнала Long.',
        type: 'number',
        defaultValue: 30,
        min: 5,
        max: 45,
        step: 1,
      },
      {
        key: 'overbought',
        label: 'Перекупленность',
        description: 'Верхний порог RSI для сигнала Short.',
        type: 'number',
        defaultValue: 70,
        min: 55,
        max: 95,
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
        id: 'classic-14',
        name: 'Классика 14 (30/70)',
        description: 'Стандартные настройки Уайлдера.',
        params: { period: 14, oversold: 30, overbought: 70, direction: 'both' },
      },
      {
        id: 'fast-7',
        name: 'Быстрый 7 (25/75)',
        description: 'Более частые сигналы для краткосрочной торговли.',
        params: { period: 7, oversold: 25, overbought: 75, direction: 'both' },
      },
      {
        id: 'smooth-21',
        name: 'Плавный 21 (35/65)',
        description: 'Меньше шума на старших таймфреймах.',
        params: { period: 21, oversold: 35, overbought: 65, direction: 'both' },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];
    const period = Number(raw.period ?? 14);
    const oversold = Number(raw.oversold ?? 30);
    const overbought = Number(raw.overbought ?? 70);
    const direction = String(raw.direction ?? 'both');

    if (!Number.isInteger(period) || period < 2 || period > 100) {
      errors.push({ field: 'period', message: 'Период RSI должен быть целым числом от 2 до 100.' });
    }
    if (!Number.isFinite(oversold) || oversold < 5 || oversold > 45) {
      errors.push({ field: 'oversold', message: 'Перепроданность должна быть от 5 до 45.' });
    }
    if (!Number.isFinite(overbought) || overbought < 55 || overbought > 95) {
      errors.push({ field: 'overbought', message: 'Перекупленность должна быть от 55 до 95.' });
    }
    if (Number.isFinite(oversold) && Number.isFinite(overbought) && oversold >= overbought) {
      errors.push({
        field: 'oversold',
        message: 'Порог перепроданности должен быть ниже перекупленности.',
      });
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
        period,
        oversold,
        overbought,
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

    const period = Number(validation.normalizedParams.period);
    const oversold = Number(validation.normalizedParams.oversold);
    const overbought = Number(validation.normalizedParams.overbought);
    const direction = validation.normalizedParams.direction as StrategyDirection;

    const candles = normalizeCandles(rawCandles);
    if (candles.length === 0) return { intents: [], overlays: [], priceLines: [] };

    const rsiValues = computeCausalRsi(candles, period);
    const intents: StrategyIntent[] = [];
    let position: 'FLAT' | 'LONG' | 'SHORT' = 'FLAT';

    for (let i = 1; i < candles.length; i++) {
      const prev = rsiValues[i - 1] ?? null;
      const curr = rsiValues[i] ?? null;
      if (prev === null || curr === null) continue;

      const candle = candles[i]!;
      const exitOversold = prev <= oversold && curr > oversold;
      const exitOverbought = prev >= overbought && curr < overbought;

      if (exitOversold) {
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
              reason: `RSI(${period}) вышел из перепроданности (${curr.toFixed(1)} > ${oversold})`,
              metadata: { rsi: Number(curr.toFixed(2)) },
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
            reason: `Выход из Short: RSI(${period}) вышел из перепроданности (${curr.toFixed(1)})`,
            metadata: { rsi: Number(curr.toFixed(2)) },
          });
        }
      } else if (exitOverbought) {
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
              reason: `RSI(${period}) вышел из перекупленности (${curr.toFixed(1)} < ${overbought})`,
              metadata: { rsi: Number(curr.toFixed(2)) },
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
            reason: `Выход из Long: RSI(${period}) вышел из перекупленности (${curr.toFixed(1)})`,
            metadata: { rsi: Number(curr.toFixed(2)) },
          });
        }
      }
    }

    return { intents, overlays: [], priceLines: [] };
  }
}
