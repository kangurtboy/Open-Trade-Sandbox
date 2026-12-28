import type { CustomStrategyTemplate } from '@ots/shared';

export const STRATEGY_LAB_TEMPLATES: readonly CustomStrategyTemplate[] = [
  {
    id: 'tpl-ema-vol',
    name: 'EMA + Volume Breakout (Custom)',
    summary: 'Пересечение EMA(9/21) с фильтром повышенного объёма выше SMA объёма.',
    code: `// Контракт Strategy Lab: реализуйте функцию onCandle(ctx)
// Доступно в ctx (строго без look-ahead):
//   ctx.candle      -> { time, open, high, low, close, volume }
//   ctx.index       -> номер текущей закрытой свечи
//   ctx.position    -> 'FLAT' | 'LONG' | 'SHORT'
//   ctx.sma(period) -> SMA по close до текущей свечи
//   ctx.ema(period) -> EMA по close до текущей свечи
//   ctx.rsi(period) -> RSI(period) до текущей свечи
//   ctx.avgVolume(period) -> средний объём за period свечей
//   ctx.emit('ENTER_LONG' | 'ENTER_SHORT' | 'EXIT_LONG' | 'EXIT_SHORT', reason)
//   ctx.plot(id, value, color)

function onCandle(ctx) {
  const fast = ctx.ema(9);
  const slow = ctx.ema(21);
  if (fast === null || slow === null) return;

  ctx.plot('EMA 9', fast, '#38bdf8');
  ctx.plot('EMA 21', slow, '#f59e0b');

  const avgVol = ctx.avgVolume(20);
  const hasVolume = avgVol !== null && ctx.candle.volume >= avgVol * 1.1;

  if (fast > slow && hasVolume && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'EMA 9 > EMA 21 с подтверждением объёма');
  } else if (fast < slow && hasVolume && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'EMA 9 < EMA 21 с подтверждением объёма');
  }
}
`,
  },
  {
    id: 'tpl-zscore',
    name: 'Mean Reversion Z-Score (Custom)',
    summary: 'Возврат к средней SMA(20) при отклонении цены более чем на 2 стандартных отклонения.',
    code: `// Стратегия возврата к среднему по Z-Score
function onCandle(ctx) {
  const mean = ctx.sma(20);
  const std = ctx.stdDev(20);
  if (mean === null || std === null || std === 0) return;

  ctx.plot('SMA 20', mean, '#a78bfa');
  const z = (ctx.candle.close - mean) / std;

  if (z <= -2.0 && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'Z-Score ' + z.toFixed(2) + ' <= -2.0 (перепроданность)');
  } else if (z >= 2.0 && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'Z-Score ' + z.toFixed(2) + ' >= +2.0 (перекупленность)');
  } else if (ctx.position === 'LONG' && z >= 0) {
    ctx.emit('EXIT_LONG', 'Возврат цены к средней SMA 20');
  } else if (ctx.position === 'SHORT' && z <= 0) {
    ctx.emit('EXIT_SHORT', 'Возврат цены к средней SMA 20');
  }
}
`,
  },
  {
    id: 'tpl-starter',
    name: 'Базовый шаблон (Starter)',
    summary: 'Минимальный каркас для быстрого старта собственной стратегии.',
    code: `function onCandle(ctx) {
  const rsi = ctx.rsi(14);
  if (rsi === null) return;

  if (rsi < 30 && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'RSI ' + rsi.toFixed(1) + ' < 30');
  } else if (rsi > 70 && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'RSI ' + rsi.toFixed(1) + ' > 70');
  }
}
`,
  },
];
