import {
  TIMEFRAMES,
  normalizeCandles,
  type Candle,
  type StrategyDefinitionMeta,
  type StrategyDirection,
  type StrategyIntent,
  type StrategyPriceLine,
  type StrategyValidationError,
  type StrategyValidationResult,
} from '@ots/shared';
import type { StrategyEvaluationOutput, StrategyImplementation } from './types.js';

const VALID_DIRECTIONS: readonly StrategyDirection[] = ['both', 'long-only', 'short-only'];

export class GridTradingStrategy implements StrategyImplementation {
  readonly meta: StrategyDefinitionMeta = {
    id: 'grid-trading',
    version: '1.0.0',
    name: 'Grid Strategy',
    category: 'grid',
    summary: 'Сеточный алгоритм: строит ценовую сетку и генерирует сигналы при пересечении уровней.',
    logicDescription:
      'Строит равномерную сетку уровней вокруг базовой цены старта (±диапазон % — строго каузально от первой свечи, без заглядывания в будущее). При пересечении уровня вниз формирует намерение Long, при пересечении вверх — Short.',
    riskProfile: {
      level: 'high',
      notes: [
        'При сильном однонаправленном выходе цены за пределы сетки возможна значительная просадка.',
        'На фьючерсах необходимо строго контролировать плечо и общий объём сетки.',
        'Визуализация уровней в Фазе 2 является симуляцией сигналов без реального выставления ордеров.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: TIMEFRAMES,
    minWarmupCandles: 5,
    paramsSchema: [
      {
        key: 'gridLevels',
        label: 'Уровней сетки',
        description: 'Количество горизонтальных уровней в диапазоне сетки.',
        type: 'number',
        defaultValue: 6,
        min: 3,
        max: 20,
        step: 1,
      },
      {
        key: 'rangePercent',
        label: 'Диапазон ±%',
        description: 'Ширина ценового канала вверх и вниз от стартовой цены (%).',
        type: 'number',
        defaultValue: 4,
        min: 0.5,
        max: 30,
        step: 0.5,
      },
      {
        key: 'anchorPrice',
        label: 'Якорь сетки (0 = авто)',
        description:
          'Фиксированная центральная цена сетки. 0 — использовать цену старта (в DEMO фиксируется автоматически при запуске).',
        type: 'number',
        defaultValue: 0,
        min: 0,
        max: 10_000_000,
        step: 0.1,
      },
      {
        key: 'direction',
        label: 'Направление',
        description: 'Разрешённые направления сделок сетки.',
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
        id: 'tight-2pct',
        name: 'Узкая ±2% (6)',
        description: 'Для спокойного флэта на малых таймфреймах.',
        params: { gridLevels: 6, rangePercent: 2, direction: 'both' },
      },
      {
        id: 'balanced-4pct',
        name: 'Базовая ±4% (6)',
        description: 'Универсальный коридор для основных пар.',
        params: { gridLevels: 6, rangePercent: 4, direction: 'both' },
      },
      {
        id: 'wide-8pct',
        name: 'Широкая ±8% (10)',
        description: 'Широкий диапазон для волатильных альткоинов.',
        params: { gridLevels: 10, rangePercent: 8, direction: 'both' },
      },
    ],
  };

  validateParams(raw: Record<string, unknown>): StrategyValidationResult {
    const errors: StrategyValidationError[] = [];
    const gridLevels = Number(raw.gridLevels ?? 6);
    const rangePercent = Number(raw.rangePercent ?? 4);
    const anchorPrice = Number(raw.anchorPrice ?? 0);
    const direction = String(raw.direction ?? 'both');

    if (!Number.isInteger(gridLevels) || gridLevels < 3 || gridLevels > 20) {
      errors.push({
        field: 'gridLevels',
        message: 'Количество уровней сетки должно быть целым числом от 3 до 20.',
      });
    }
    if (!Number.isFinite(rangePercent) || rangePercent < 0.5 || rangePercent > 30) {
      errors.push({
        field: 'rangePercent',
        message: 'Диапазон ±% должен быть от 0.5 до 30.',
      });
    }
    if (!Number.isFinite(anchorPrice) || anchorPrice < 0) {
      errors.push({
        field: 'anchorPrice',
        message: 'Якорь сетки должен быть >= 0 (0 — авто).',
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
        gridLevels,
        rangePercent,
        anchorPrice,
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

    const gridLevels = Number(validation.normalizedParams.gridLevels);
    const rangePercent = Number(validation.normalizedParams.rangePercent);
    const anchorParam = Number(validation.normalizedParams.anchorPrice ?? 0);
    const direction = validation.normalizedParams.direction as StrategyDirection;

    const candles = normalizeCandles(rawCandles);
    if (candles.length < 2) return { intents: [], overlays: [], priceLines: [] };

    // Strictly causal anchor: explicit pinned anchorPrice (for live/DEMO) or first candle close (backtest).
    const anchor = anchorParam > 0 ? anchorParam : candles[0]!.close;
    const lower = anchor * (1 - rangePercent / 100);
    const upper = anchor * (1 + rangePercent / 100);
    const step = (upper - lower) / (gridLevels - 1);

    const levels: number[] = [];
    for (let k = 0; k < gridLevels; k++) {
      levels.push(lower + k * step);
    }

    const priceLines: StrategyPriceLine[] = levels.map((price, idx) => ({
      id: `grid-lvl-${idx + 1}`,
      price,
      color: price < anchor ? '#26a69a' : price > anchor ? '#ef5350' : '#94a3b8',
      label: `G${idx + 1}`,
    }));

    const intents: StrategyIntent[] = [];
    let lastLevelIndex = -1;

    for (let i = 1; i < candles.length; i++) {
      const prevClose = candles[i - 1]!.close;
      const currClose = candles[i]!.close;
      const candle = candles[i]!;

      // Check crossed grid level (prefer the level closest to currClose)
      let crossedDownIdx = -1;
      let crossedUpIdx = -1;

      for (let k = 0; k < levels.length; k++) {
        const lvl = levels[k]!;
        if (prevClose >= lvl && currClose < lvl) {
          crossedDownIdx = k;
        } else if (prevClose <= lvl && currClose > lvl) {
          crossedUpIdx = k;
        }
      }

      if (crossedDownIdx !== -1 && crossedDownIdx !== lastLevelIndex) {
        const lvl = levels[crossedDownIdx]!;
        const isLowerZone = lvl <= anchor;
        lastLevelIndex = crossedDownIdx;

        if (isLowerZone) {
          // Lower half of grid: buy dips into Long (never short at the bottom of the grid!)
          if (direction === 'both' || direction === 'long-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:ENTER_LONG:${crossedDownIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'ENTER_LONG',
              side: 'LONG',
              reason: `Сетка G${crossedDownIdx + 1} (${lvl.toFixed(2)}): покупка на снижении в нижней зоне`,
              metadata: { gridLevel: crossedDownIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          } else if (direction === 'short-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:EXIT_SHORT:${crossedDownIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'EXIT_SHORT',
              side: 'SHORT',
              reason: `Сетка G${crossedDownIdx + 1} (${lvl.toFixed(2)}): фиксация Short в нижней зоне`,
              metadata: { gridLevel: crossedDownIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          }
        } else {
          // Upper half of grid: downward pullback takes profit on Short without chasing Long at the top!
          if (direction === 'both' || direction === 'short-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:EXIT_SHORT:${crossedDownIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'EXIT_SHORT',
              side: 'SHORT',
              reason: `Сетка G${crossedDownIdx + 1} (${lvl.toFixed(2)}): фиксация Short на откате`,
              metadata: { gridLevel: crossedDownIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          }
        }
      } else if (crossedUpIdx !== -1 && crossedUpIdx !== lastLevelIndex) {
        const lvl = levels[crossedUpIdx]!;
        const isUpperZone = lvl >= anchor;
        lastLevelIndex = crossedUpIdx;

        if (isUpperZone) {
          // Upper half of grid: sell rallies into Short (or take profit on Long in long-only mode)
          if (direction === 'both' || direction === 'short-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:ENTER_SHORT:${crossedUpIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'ENTER_SHORT',
              side: 'SHORT',
              reason: `Сетка G${crossedUpIdx + 1} (${lvl.toFixed(2)}): продажа на росте в верхней зоне`,
              metadata: { gridLevel: crossedUpIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          } else if (direction === 'long-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:EXIT_LONG:${crossedUpIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'EXIT_LONG',
              side: 'LONG',
              reason: `Сетка G${crossedUpIdx + 1} (${lvl.toFixed(2)}): фиксация Long в верхней зоне`,
              metadata: { gridLevel: crossedUpIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          }
        } else {
          // Lower half of grid: upward bounce takes profit on Long instead of opening a suicidal Short at the bottom!
          if (direction === 'both' || direction === 'long-only') {
            intents.push({
              id: `${this.meta.id}:${candle.time}:EXIT_LONG:${crossedUpIdx}`,
              strategyId: this.meta.id,
              strategyVersion: this.meta.version,
              candleTime: candle.time,
              price: candle.close,
              action: 'EXIT_LONG',
              side: 'LONG',
              reason: `Сетка G${crossedUpIdx + 1} (${lvl.toFixed(2)}): фиксация Long на отскоке`,
              metadata: { gridLevel: crossedUpIdx + 1, levelPrice: Number(lvl.toFixed(6)) },
            });
          }
        }
      }
    }

    return { intents, overlays: [], priceLines };
  }
}
