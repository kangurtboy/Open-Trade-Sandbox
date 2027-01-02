import type { BacktestExecutionConfig } from '@ots/shared';

function formatDirection(dir: unknown): string | null {
  if (dir === 'long-only') return 'Long';
  if (dir === 'short-only') return 'Short';
  return null; // 'both' is default, omit to keep summary clean
}

/**
 * Formats strategy parameters into a crisp, human-readable 1-line tag,
 * e.g. "9/21 · ADX≥25" or "RSI(14) 30/70" or "BB(20, 2σ)".
 */
export function formatStrategyParamsCompact(
  strategyId: string,
  params: Record<string, number | string | boolean>,
): string {
  const parts: string[] = [];

  if (strategyId === 'ema-crossover') {
    if (params.fastPeriod !== undefined && params.slowPeriod !== undefined) {
      parts.push(`${params.fastPeriod}/${params.slowPeriod}`);
    }
    const dir = formatDirection(params.direction);
    if (dir) parts.push(dir);
    if (params.useTrendFilter === true) parts.push('EMA200');
    if (typeof params.minAdx === 'number' && params.minAdx > 0) {
      parts.push(`ADX≥${params.minAdx}`);
    }
    return parts.join(' · ');
  }

  if (strategyId === 'bollinger-volume-breakout') {
    const period = params.period ?? 20;
    const std = params.stdDev ?? 2;
    parts.push(`BB(${period},${std}σ)`);
    if (typeof params.volumeMultiplier === 'number' && params.volumeMultiplier > 0) {
      parts.push(`Vol≥${params.volumeMultiplier}×`);
    }
    if (typeof params.minAdx === 'number' && params.minAdx > 0) {
      parts.push(`ADX≥${params.minAdx}`);
    }
    if (params.useTrendFilter === true) parts.push('EMA200');
    const dir = formatDirection(params.direction);
    if (dir) parts.push(dir);
    return parts.join(' · ');
  }

  if (strategyId === 'ema-trend-pullback') {
    parts.push(
      `${params.pullbackPeriod ?? 20}/${params.fastTrendPeriod ?? 50}/${params.slowTrendPeriod ?? 200}`,
    );
    if (params.rsiPullback !== undefined) parts.push(`RSI ${params.rsiPullback}`);
    if (typeof params.minAdx === 'number' && params.minAdx > 0) {
      parts.push(`ADX≥${params.minAdx}`);
    }
    const dir = formatDirection(params.direction);
    if (dir) parts.push(dir);
    return parts.join(' · ');
  }

  // Fallback for custom Strategy Lab scripts
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'boolean') {
      if (v) parts.push(k);
    } else if (v !== '' && v !== 0) {
      parts.push(`${k}:${v}`);
    }
  }
  return parts.slice(0, 4).join(' · ');
}

/**
 * Formats execution/risk highlights (leverage, SL/TP or ATR SL/TP, Trail, Risk%, Cooldown)
 * into a concise 1-line summary for report headers.
 */
export function formatExecutionCompact(execution: BacktestExecutionConfig): string {
  const parts: string[] = [`${execution.leverage}x`];

  const atrSl = execution.atrSlMultiplier ?? 0;
  const atrTp = execution.atrTpMultiplier ?? 0;
  const slPct = execution.stopLossPct ?? 0;
  const tpPct = execution.takeProfitPct ?? 0;

  if (atrSl > 0 || atrTp > 0) {
    const slTag = atrSl > 0 ? `SL ${atrSl}ATR` : slPct > 0 ? `SL ${slPct}%` : null;
    const tpTag = atrTp > 0 ? `TP ${atrTp}ATR` : tpPct > 0 ? `TP ${tpPct}%` : null;
    parts.push([slTag, tpTag].filter(Boolean).join('/'));
  } else if (slPct > 0 || tpPct > 0) {
    const slTag = slPct > 0 ? `SL ${slPct}%` : null;
    const tpTag = tpPct > 0 ? `TP ${tpPct}%` : null;
    parts.push([slTag, tpTag].filter(Boolean).join('/'));
  }

  if ((execution.trailingStopPct ?? 0) > 0) {
    parts.push(`Trail ${execution.trailingStopPct}%`);
  }
  if ((execution.riskPerTradePct ?? 0) > 0) {
    parts.push(`Risk ${execution.riskPerTradePct}%`);
  }
  if ((execution.cooldownBarsAfterSl ?? 0) > 0) {
    parts.push(`CD ${execution.cooldownBarsAfterSl}`);
  }

  return parts.join(' · ');
}
