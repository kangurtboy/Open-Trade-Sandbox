import type { BacktestExecutionConfig } from '@ots/shared';

export interface SymbolPrecisionRules {
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional?: number;
}

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(tickSize) || tickSize <= 0) return price;
  const decimals = Math.max(0, Math.min(10, Math.ceil(-Math.log10(tickSize))));
  return Number((Math.round(price / tickSize) * tickSize).toFixed(decimals));
}

export function floorToStep(qty: number, stepSize: number): number {
  if (!Number.isFinite(stepSize) || stepSize <= 0) return qty;
  const steps = Math.floor((qty + 1e-12) / stepSize);
  return Number((steps * stepSize).toFixed(10));
}

export function applySlippageToPrice(
  rawPrice: number,
  side: 'BUY' | 'SELL',
  slippageBps: number,
  tickSize: number,
): number {
  const slip = slippageBps / 10_000;
  const adjusted = side === 'BUY' ? rawPrice * (1 + slip) : rawPrice * (1 - slip);
  return roundToTick(adjusted, tickSize);
}

export interface EntryRiskCheckInput {
  execution: BacktestExecutionConfig;
  availableCash: number;
  currentDrawdownPct: number;
  fillPrice: number;
  symbolRules: SymbolPrecisionRules;
}

export type EntryRiskCheckResult =
  | {
      allowed: true;
      quantity: number;
      notional: number;
      marginUsed: number;
    }
  | {
      allowed: false;
      reason: string;
    };

/**
 * Canonical Risk Manager check shared between backtesting and paper trading.
 * Cannot be bypassed by any strategy.
 */
export function evaluateEntryRisk(input: EntryRiskCheckInput): EntryRiskCheckResult {
  const { execution, availableCash, currentDrawdownPct, fillPrice, symbolRules } = input;

  if (execution.leverage > execution.riskLimits.maxLeverage) {
    return {
      allowed: false,
      reason: `Плечо ${execution.leverage}x превышает лимит риска ${execution.riskLimits.maxLeverage}x`,
    };
  }

  if (execution.positionSizePct > execution.riskLimits.maxPositionSizePct) {
    return {
      allowed: false,
      reason: `Размер позиции ${execution.positionSizePct}% превышает лимит риска ${execution.riskLimits.maxPositionSizePct}%`,
    };
  }

  if (currentDrawdownPct >= execution.riskLimits.maxDrawdownPct) {
    return {
      allowed: false,
      reason: `Достигнут лимит максимальной просадки (${currentDrawdownPct.toFixed(1)}% >= ${execution.riskLimits.maxDrawdownPct}%)`,
    };
  }

  if (availableCash <= 0) {
    return {
      allowed: false,
      reason: 'Недостаточно средств на DEMO-счёте (свободный баланс исчерпан)',
    };
  }

  if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
    return {
      allowed: false,
      reason: 'Некорректная рыночная цена исполнения',
    };
  }

  const marginUsed = availableCash * (execution.positionSizePct / 100);
  const targetNotional = marginUsed * execution.leverage;
  const rawQty = targetNotional / fillPrice;
  const quantity = floorToStep(rawQty, symbolRules.stepSize);

  if (quantity < symbolRules.minQty) {
    return {
      allowed: false,
      reason: `Расчётный объём ${quantity} меньше минимального лота биржи (${symbolRules.minQty}) — увеличьте депозит, долю позиции или плечо`,
    };
  }

  const notional = quantity * fillPrice;
  const minNotional = symbolRules.minNotional ?? 0;
  if (minNotional > 0 && notional < minNotional) {
    return {
      allowed: false,
      reason: `Объём ордера $${notional.toFixed(2)} меньше minNotional биржи ($${minNotional})`,
    };
  }

  return {
    allowed: true,
    quantity,
    notional,
    marginUsed: Number((notional / Math.max(execution.leverage, 1)).toFixed(6)),
  };
}
