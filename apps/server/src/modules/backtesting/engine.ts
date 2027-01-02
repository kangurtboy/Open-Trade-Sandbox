import {
  TIMEFRAME_MS,
  normalizeCandlesWithStats,
  type BacktestExecutionConfig,
  type BacktestMetrics,
  type BacktestResponse,
  type BacktestTrade,
  type Candle,
  type DataGap,
  type EquityPoint,
  type ExchangeFeeSchedule,
  type FundingRatePoint,
  type MarketId,
  type RiskRejection,
  type StrategyIntent,
  type Timeframe,
  type WalkForwardSummary,
} from '@ots/shared';
import type { StrategyImplementation } from '../strategy-catalog/types.js';

export interface RunBacktestInput {
  strategy: StrategyImplementation;
  params: Record<string, number | string | boolean>;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candles: readonly Candle[];
  fundingHistory: readonly FundingRatePoint[];
  fundingSource: string;
  fees: ExchangeFeeSchedule;
  symbolRules: {
    tickSize: number;
    stepSize: number;
    minQty: number;
    minNotional?: number;
  };
  execution: BacktestExecutionConfig;
  skipWalkForward?: boolean;
}

interface OpenPosition {
  side: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  quantity: number;
  notional: number;
  entryFee: number;
  fundingPaid: number;
  entryReason: string;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  trailingHighWaterMark: number;
}

function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(tickSize) || tickSize <= 0) return price;
  return Math.round(price / tickSize) * tickSize;
}

function floorToStep(qty: number, stepSize: number): number {
  if (!Number.isFinite(stepSize) || stepSize <= 0) return qty;
  const steps = Math.floor((qty + 1e-12) / stepSize);
  return Number((steps * stepSize).toFixed(10));
}

function computeCausalAtr(candles: readonly Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period || period < 1) return result;
  const tr: number[] = new Array(candles.length).fill(0);
  tr[0] = candles[0]!.high - candles[0]!.low;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]!;
    const prevClose = candles[i - 1]!.close;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i]!;
  let atr = sum / period;
  result[period] = atr;
  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + tr[i]!) / period;
    result[i] = atr;
  }
  return result;
}

function detectDataGaps(candles: readonly Candle[], timeframe: Timeframe): DataGap[] {
  const expectedStepSec = TIMEFRAME_MS[timeframe] / 1000;
  const gaps: DataGap[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1]!.time;
    const curr = candles[i]!.time;
    const diff = curr - prev;
    if (diff > expectedStepSec * 1.5) {
      gaps.push({
        fromTime: prev,
        toTime: curr,
        missingCandles: Math.max(1, Math.round(diff / expectedStepSec) - 1),
      });
    }
  }
  return gaps;
}

export function runBacktest(input: RunBacktestInput): BacktestResponse {
  const { candles: normalizedAll, stats: dataQuality } = normalizeCandlesWithStats(input.candles);
  const candles =
    input.execution.excludeFormingCandle && normalizedAll.length >= 2
      ? normalizedAll.slice(0, -1)
      : normalizedAll;
  const dataGaps = detectDataGaps(candles, input.timeframe);
  const atrSeries =
    (input.execution.atrSlMultiplier ?? 0) > 0 || (input.execution.atrTpMultiplier ?? 0) > 0
      ? computeCausalAtr(candles, 14)
      : null;
  const strategyOutput = input.strategy.evaluate(candles, input.params);

  const effectiveTakerFeeBps = input.execution.takerFeeBpsOverride ?? input.fees.takerFeeBps;
  const effectiveMakerFeeBps = input.execution.makerFeeBpsOverride ?? input.fees.makerFeeBps;
  const feeScheduleUsed: ExchangeFeeSchedule = {
    makerFeeBps: effectiveMakerFeeBps,
    takerFeeBps: effectiveTakerFeeBps,
    source:
      input.execution.takerFeeBpsOverride !== undefined ||
      input.execution.makerFeeBpsOverride !== undefined
        ? 'Пользовательская переопределённая сетка комиссий'
        : input.fees.source,
    isPublicBaseTier:
      input.execution.takerFeeBpsOverride === undefined &&
      input.execution.makerFeeBpsOverride === undefined &&
      input.fees.isPublicBaseTier,
  };

  // Map intents by candle open time so signal on candle[i] close executes strictly on candle[i+1] open
  const intentsByTime = new Map<number, StrategyIntent>();
  for (const intent of strategyOutput.intents) {
    intentsByTime.set(intent.candleTime, intent);
  }

  const sortedFunding = input.execution.useExchangeFunding
    ? [...input.fundingHistory].sort((a, b) => a.time - b.time)
    : [];

  let cash = input.execution.initialCapital;
  let peakEquity = cash;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  let totalFees = 0;
  let totalFunding = 0;
  const posState: { current: OpenPosition | null } = { current: null };
  let fundingCursor = 0;
  let fundingEventsUsed = 0;

  const trades: BacktestTrade[] = [];
  const equityCurve: EquityPoint[] = [];
  const riskRejections: RiskRejection[] = [];

  const applySlippage = (rawPrice: number, side: 'BUY' | 'SELL'): number => {
    const slip = input.execution.slippageBps / 10_000;
    const adjusted = side === 'BUY' ? rawPrice * (1 + slip) : rawPrice * (1 - slip);
    return roundToTick(adjusted, input.symbolRules.tickSize);
  };

  const closeOpenPosition = (
    exitTime: number,
    rawExitPrice: number,
    exitReason: string,
    fillMode: 'MARKET_TAKER' | 'LIMIT_MAKER' | 'LIQUIDATION' = 'MARKET_TAKER',
  ) => {
    const openPos = posState.current;
    if (!openPos) return;
    const closeSide = openPos.side === 'LONG' ? 'SELL' : 'BUY';
    // Take Profit fills as a Limit Maker order (no adverse slippage + maker fee).
    // Liquidation fills at liqPrice without stacking extra slippage and clamps loss to isolated margin.
    const exitPrice =
      fillMode === 'MARKET_TAKER'
        ? applySlippage(rawExitPrice, closeSide)
        : roundToTick(rawExitPrice, input.symbolRules.tickSize);
    const exitNotional = openPos.quantity * exitPrice;
    const feeBps = fillMode === 'LIMIT_MAKER' ? effectiveMakerFeeBps : effectiveTakerFeeBps;
    const exitFee = exitNotional * (feeBps / 10_000);

    let grossPnl =
      openPos.side === 'LONG'
        ? (exitPrice - openPos.entryPrice) * openPos.quantity
        : (openPos.entryPrice - exitPrice) * openPos.quantity;

    const marginUsed = openPos.notional / Math.max(input.execution.leverage, 1);
    if (fillMode === 'LIQUIDATION') {
      // Isolated margin cap: a liquidated position cannot drain free cash beyond its allocated margin
      const maxRemainingLoss = Math.max(0, marginUsed - openPos.entryFee);
      if (grossPnl - exitFee < -maxRemainingLoss) {
        grossPnl = -maxRemainingLoss + exitFee;
      }
    }

    cash += grossPnl - exitFee;
    if (fillMode === 'LIQUIDATION' && cash < 0) cash = 0;
    totalFees += exitFee;

    const feesPaid = openPos.entryFee + exitFee;
    const netPnl = grossPnl - feesPaid - openPos.fundingPaid;
    const returnPct = marginUsed > 0 ? (netPnl / marginUsed) * 100 : 0;

    trades.push({
      id: `trade-${trades.length + 1}`,
      side: openPos.side,
      entryTime: openPos.entryTime,
      exitTime,
      entryPrice: openPos.entryPrice,
      exitPrice,
      quantity: openPos.quantity,
      notional: openPos.notional,
      grossPnl: Number(grossPnl.toFixed(6)),
      feesPaid: Number(feesPaid.toFixed(6)),
      fundingPaid: Number(openPos.fundingPaid.toFixed(6)),
      netPnl: Number(netPnl.toFixed(6)),
      returnPct: Number(returnPct.toFixed(2)),
      entryReason: openPos.entryReason,
      exitReason,
    });

    posState.current = null;
  };

  const tryOpenPosition = (
    side: 'LONG' | 'SHORT',
    entryTime: number,
    rawEntryPrice: number,
    reason: string,
    currentDrawdownPct: number,
    causalAtr: number | null,
  ) => {
    // Risk Manager checks (cannot be bypassed by any strategy)
    if (input.execution.leverage > input.execution.riskLimits.maxLeverage) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: `Плечо ${input.execution.leverage}x превышает лимит риска ${input.execution.riskLimits.maxLeverage}x`,
      });
      return;
    }

    if (input.execution.positionSizePct > input.execution.riskLimits.maxPositionSizePct) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: `Размер позиции ${input.execution.positionSizePct}% превышает лимит риска ${input.execution.riskLimits.maxPositionSizePct}%`,
      });
      return;
    }

    if (currentDrawdownPct >= input.execution.riskLimits.maxDrawdownPct) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: `Достигнут лимит максимальной просадки (${currentDrawdownPct.toFixed(1)}% >= ${input.execution.riskLimits.maxDrawdownPct}%)`,
      });
      return;
    }

    if (cash <= 0) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: 'Недостаточно средств на счёте (депозит исчерпан)',
      });
      return;
    }

    const entryFillPrice = applySlippage(rawEntryPrice, side === 'LONG' ? 'BUY' : 'SELL');
    if (entryFillPrice <= 0) return;

    const atrSlMult = input.execution.atrSlMultiplier ?? 0;
    const atrTpMult = input.execution.atrTpMultiplier ?? 0;
    const slPct = input.execution.stopLossPct ?? 0;
    const tpPct = input.execution.takeProfitPct ?? 0;

    const stopLossPrice =
      atrSlMult > 0 && causalAtr !== null && causalAtr > 0
        ? roundToTick(
            side === 'LONG'
              ? entryFillPrice - causalAtr * atrSlMult
              : entryFillPrice + causalAtr * atrSlMult,
            input.symbolRules.tickSize,
          )
        : slPct > 0
          ? roundToTick(
              side === 'LONG'
                ? entryFillPrice * (1 - slPct / 100)
                : entryFillPrice * (1 + slPct / 100),
              input.symbolRules.tickSize,
            )
          : null;

    const takeProfitPrice =
      atrTpMult > 0 && causalAtr !== null && causalAtr > 0
        ? roundToTick(
            side === 'LONG'
              ? entryFillPrice + causalAtr * atrTpMult
              : entryFillPrice - causalAtr * atrTpMult,
            input.symbolRules.tickSize,
          )
        : tpPct > 0
          ? roundToTick(
              side === 'LONG'
                ? entryFillPrice * (1 + tpPct / 100)
                : entryFillPrice * (1 - tpPct / 100),
              input.symbolRules.tickSize,
            )
          : null;

    const maxMargin = cash * (input.execution.positionSizePct / 100);
    const maxNotional = maxMargin * input.execution.leverage;
    let targetNotional = maxNotional;

    // Volatility-normalized Risk-% sizing: qty = (cash * riskPerTradePct%) / |entry - SL|, capped by maxNotional
    const riskPct = input.execution.riskPerTradePct ?? 0;
    if (riskPct > 0 && stopLossPrice !== null) {
      const stopDist = Math.abs(entryFillPrice - stopLossPrice);
      if (stopDist > 0) {
        const riskBudgetUsdt = cash * (riskPct / 100);
        const riskSizedNotional = (riskBudgetUsdt / stopDist) * entryFillPrice;
        targetNotional = Math.min(maxNotional, riskSizedNotional);
      }
    }

    const rawQty = targetNotional / entryFillPrice;
    const quantity = floorToStep(rawQty, input.symbolRules.stepSize);

    if (quantity < input.symbolRules.minQty) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: `Расчётный объём ${quantity} меньше минимального лота биржи (${input.symbolRules.minQty}) — увеличьте депозит, долю позиции или плечо`,
      });
      return;
    }

    const notional = quantity * entryFillPrice;
    const minNotional = input.symbolRules.minNotional ?? 0;
    if (minNotional > 0 && notional < minNotional) {
      riskRejections.push({
        time: entryTime,
        action: `ENTER_${side}`,
        reason: `Объём ордера $${notional.toFixed(2)} меньше minNotional биржи ($${minNotional})`,
      });
      return;
    }

    const entryFee = notional * (effectiveTakerFeeBps / 10_000);
    cash -= entryFee;
    totalFees += entryFee;

    posState.current = {
      side,
      entryTime,
      entryPrice: entryFillPrice,
      quantity,
      notional,
      entryFee,
      fundingPaid: 0,
      entryReason: reason,
      stopLossPrice,
      takeProfitPrice,
      trailingHighWaterMark: entryFillPrice,
    };
  };

  const executionDelayCandles = Math.max(
    0,
    Math.min(5, Math.floor(input.execution.executionDelayCandles ?? 0)),
  );
  const maintenanceMarginRate = 0.005; // 0.5% isolated futures maintenance margin
  const cooldownBarsAfterSl = Math.max(0, Math.floor(input.execution.cooldownBarsAfterSl ?? 0));
  const hasProtectiveExits =
    (input.execution.stopLossPct ?? 0) > 0 ||
    (input.execution.takeProfitPct ?? 0) > 0 ||
    (input.execution.atrSlMultiplier ?? 0) > 0 ||
    (input.execution.atrTpMultiplier ?? 0) > 0 ||
    (input.execution.trailingStopPct ?? 0) > 0;
  const holdUntilSlTp = Boolean(input.execution.holdUntilSlTp) && hasProtectiveExits;
  let cooldownUntilIndex = -1;
  let liquidationsCount = 0;

  let pendingQueue: { intent: StrategyIntent; executeAtIndex: number }[] = [];

  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i]!;
    // Causal ATR strictly from closed prior candle (i - 1) so entry at candle[i].open has zero look-ahead
    const causalAtr = atrSeries && i > 0 ? (atrSeries[i - 1] ?? null) : null;

    // 1. Execute intents scheduled for this candle open (strictly no look-ahead, with optional latency delay!)
    const ready = pendingQueue.filter((item) => item.executeAtIndex <= i);
    pendingQueue = pendingQueue.filter((item) => item.executeAtIndex > i);

    for (const { intent: pendingIntent } of ready) {
      const posBefore = posState.current;
      const currentEquityBeforeExec = posBefore
        ? cash +
          (posBefore.side === 'LONG'
            ? (candle.open - posBefore.entryPrice) * posBefore.quantity
            : (posBefore.entryPrice - candle.open) * posBefore.quantity)
        : cash;
      const currDdPct =
        peakEquity > 0 ? Math.max(0, ((peakEquity - currentEquityBeforeExec) / peakEquity) * 100) : 0;

      if (holdUntilSlTp && posState.current) {
        // Position is already open and user enabled "Hold until SL/TP" — ignore opposite/exit strategy signals
        continue;
      }

      if (pendingIntent.action === 'ENTER_LONG') {
        if (posState.current?.side === 'SHORT') {
          closeOpenPosition(candle.time, candle.open, `Реверс в Long: ${pendingIntent.reason}`);
        }
        if (!posState.current) {
          if (i < cooldownUntilIndex) {
            riskRejections.push({
              time: candle.time,
              action: 'ENTER_LONG',
              reason: `Cooldown после Stop Loss (${cooldownUntilIndex - i} свеч. осталось)`,
            });
          } else {
            tryOpenPosition('LONG', candle.time, candle.open, pendingIntent.reason, currDdPct, causalAtr);
          }
        }
      } else if (pendingIntent.action === 'ENTER_SHORT') {
        if (posState.current?.side === 'LONG') {
          closeOpenPosition(candle.time, candle.open, `Реверс в Short: ${pendingIntent.reason}`);
        }
        if (!posState.current) {
          if (i < cooldownUntilIndex) {
            riskRejections.push({
              time: candle.time,
              action: 'ENTER_SHORT',
              reason: `Cooldown после Stop Loss (${cooldownUntilIndex - i} свеч. осталось)`,
            });
          } else {
            tryOpenPosition('SHORT', candle.time, candle.open, pendingIntent.reason, currDdPct, causalAtr);
          }
        }
      } else if (pendingIntent.action === 'EXIT_LONG' && posState.current?.side === 'LONG') {
        closeOpenPosition(candle.time, candle.open, pendingIntent.reason);
      } else if (pendingIntent.action === 'EXIT_SHORT' && posState.current?.side === 'SHORT') {
        closeOpenPosition(candle.time, candle.open, pendingIntent.reason);
      }
    }

    // 1b. Intrabar isolated-margin liquidation check (wicks can liquidate leveraged positions before close!)
    if (posState.current && input.execution.leverage > 1) {
      const lp = posState.current;
      const liqDistance = Math.max(0.005, 1 / input.execution.leverage - maintenanceMarginRate);
      if (lp.side === 'LONG') {
        const liqPrice = lp.entryPrice * (1 - liqDistance);
        if (candle.low <= liqPrice) {
          liquidationsCount += 1;
          closeOpenPosition(
            candle.time,
            Math.max(liqPrice, candle.low),
            `Ликвидация LONG (внутрисвечная тень <= ${liqPrice.toFixed(2)}, ${input.execution.leverage}x)`,
            'LIQUIDATION',
          );
        }
      } else {
        const liqPrice = lp.entryPrice * (1 + liqDistance);
        if (candle.high >= liqPrice) {
          liquidationsCount += 1;
          closeOpenPosition(
            candle.time,
            Math.min(liqPrice, candle.high),
            `Ликвидация SHORT (внутрисвечная тень >= ${liqPrice.toFixed(2)}, ${input.execution.leverage}x)`,
            'LIQUIDATION',
          );
        }
      }
    }

    // 1c. Conservative intrabar Stop Loss / Trailing Stop -> Take Profit check (SL always wins ties!)
    if (posState.current) {
      const p = posState.current;
      const trailPct = input.execution.trailingStopPct ?? 0;
      const activationPct = input.execution.trailingActivationPct ?? 0;
      const peakGainPct =
        p.entryPrice > 0
          ? p.side === 'LONG'
            ? ((p.trailingHighWaterMark - p.entryPrice) / p.entryPrice) * 100
            : ((p.entryPrice - p.trailingHighWaterMark) / p.entryPrice) * 100
          : 0;
      // Do not allow Trailing Stop to override a wider fixed SL before price moves into profit
      // (or before reaching trailingActivationPct when specified).
      const trailingArmed =
        trailPct > 0 &&
        (activationPct > 0 ? peakGainPct >= activationPct : p.stopLossPrice === null || peakGainPct > 0);
      const trailingSlPrice = trailingArmed
        ? roundToTick(
            p.side === 'LONG'
              ? p.trailingHighWaterMark * (1 - trailPct / 100)
              : p.trailingHighWaterMark * (1 + trailPct / 100),
            input.symbolRules.tickSize,
          )
        : null;

      let effectiveSl: number | null = p.stopLossPrice;
      let isTrailingActive = false;
      if (trailingSlPrice !== null) {
        if (
          effectiveSl === null ||
          (p.side === 'LONG' && trailingSlPrice > effectiveSl) ||
          (p.side === 'SHORT' && trailingSlPrice < effectiveSl)
        ) {
          effectiveSl = trailingSlPrice;
          isTrailingActive = true;
        }
      }

      if (p.side === 'LONG') {
        if (effectiveSl !== null && candle.low <= effectiveSl) {
          closeOpenPosition(
            candle.time,
            Math.min(candle.open, effectiveSl),
            isTrailingActive
              ? `Trailing Stop LONG (${effectiveSl.toFixed(2)})`
              : `Stop Loss LONG (${effectiveSl.toFixed(2)})`,
            'MARKET_TAKER',
          );
          if (cooldownBarsAfterSl > 0) cooldownUntilIndex = i + cooldownBarsAfterSl + 1;
        } else if (p.takeProfitPrice !== null && candle.high >= p.takeProfitPrice) {
          closeOpenPosition(
            candle.time,
            Math.max(candle.open, p.takeProfitPrice),
            `Take Profit LONG (${p.takeProfitPrice.toFixed(2)})`,
            'LIMIT_MAKER',
          );
        } else if (candle.high > p.trailingHighWaterMark) {
          p.trailingHighWaterMark = candle.high;
        }
      } else {
        if (effectiveSl !== null && candle.high >= effectiveSl) {
          closeOpenPosition(
            candle.time,
            Math.max(candle.open, effectiveSl),
            isTrailingActive
              ? `Trailing Stop SHORT (${effectiveSl.toFixed(2)})`
              : `Stop Loss SHORT (${effectiveSl.toFixed(2)})`,
            'MARKET_TAKER',
          );
          if (cooldownBarsAfterSl > 0) cooldownUntilIndex = i + cooldownBarsAfterSl + 1;
        } else if (p.takeProfitPrice !== null && candle.low <= p.takeProfitPrice) {
          closeOpenPosition(
            candle.time,
            Math.min(candle.open, p.takeProfitPrice),
            `Take Profit SHORT (${p.takeProfitPrice.toFixed(2)})`,
            'LIMIT_MAKER',
          );
        } else if (candle.low < p.trailingHighWaterMark) {
          p.trailingHighWaterMark = candle.low;
        }
      }
    }

    // 2. Apply real exchange historical funding events occurring up to candle close
    const candleEndSec = candle.time + TIMEFRAME_MS[input.timeframe] / 1000;
    while (fundingCursor < sortedFunding.length && sortedFunding[fundingCursor]!.time <= candleEndSec) {
      const fp = sortedFunding[fundingCursor]!;
      fundingCursor += 1;
      const activePos = posState.current;
      if (fp.time >= candle.time && activePos) {
        const positionNotional = activePos.quantity * candle.close;
        // Positive funding rate: Long pays Short; negative rate: Short pays Long
        const fundingCost =
          positionNotional * fp.rate * (activePos.side === 'LONG' ? 1 : -1);
        cash -= fundingCost;
        activePos.fundingPaid += fundingCost;
        totalFunding += fundingCost;
        fundingEventsUsed += 1;
      }
    }

    // 3. Mark-to-market equity & drawdown
    const mtmPos = posState.current;
    const unrealizedPnl = mtmPos
      ? mtmPos.side === 'LONG'
        ? (candle.close - mtmPos.entryPrice) * mtmPos.quantity
        : (mtmPos.entryPrice - candle.close) * mtmPos.quantity
      : 0;
    const equity = cash + unrealizedPnl;
    if (equity > peakEquity) peakEquity = equity;
    const dd = Math.max(0, peakEquity - equity);
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    // 3b. Equity Circuit Breaker: force-flatten open position if maxDrawdownPct is breached
    if (posState.current && ddPct >= input.execution.riskLimits.maxDrawdownPct) {
      closeOpenPosition(
        candle.time,
        candle.close,
        `Equity Circuit Breaker (просадка ${ddPct.toFixed(1)}% >= ${input.execution.riskLimits.maxDrawdownPct}%)`,
      );
    }

    equityCurve.push({
      time: candle.time,
      equity: Number(equity.toFixed(4)),
      drawdownPct: Number(ddPct.toFixed(2)),
    });

    // 4. Queue any strategy intent emitted on this candle's close for candle[i + 1 + executionDelayCandles] open
    const signalOnClose = intentsByTime.get(candle.time);
    if (signalOnClose) {
      pendingQueue.push({
        intent: signalOnClose,
        executeAtIndex: i + 1 + executionDelayCandles,
      });
    }
  }

  // Close remaining open position at the final candle close so metrics reflect realized PnL
  if (posState.current && candles.length > 0) {
    const lastCandle = candles[candles.length - 1]!;
    closeOpenPosition(
      lastCandle.time,
      lastCandle.close,
      'Закрытие открытой позиции в конце периода бэктеста',
    );
    const lastEq = equityCurve[equityCurve.length - 1];
    if (lastEq) {
      lastEq.equity = Number(cash.toFixed(4));
    }
  }

  const finalEquity = Number(cash.toFixed(4));
  const netPnl = Number((finalEquity - input.execution.initialCapital).toFixed(4));
  const netPnlPct =
    input.execution.initialCapital > 0
      ? Number(((netPnl / input.execution.initialCapital) * 100).toFixed(2))
      : 0;
  const grossPnl = Number(trades.reduce((acc, t) => acc + t.grossPnl, 0).toFixed(4));
  const winningTrades = trades.filter((t) => t.netPnl > 0);
  const losingTrades = trades.filter((t) => t.netPnl < 0);
  const breakEvenTrades = trades.length - winningTrades.length - losingTrades.length;
  const winRatePct =
    trades.length > 0 ? Number(((winningTrades.length / trades.length) * 100).toFixed(2)) : 0;

  const grossProfit = Number(winningTrades.reduce((acc, t) => acc + t.netPnl, 0).toFixed(4));
  const grossLoss = Number(
    Math.abs(losingTrades.reduce((acc, t) => acc + t.netPnl, 0)).toFixed(4),
  );
  const profitFactor =
    grossLoss > 0
      ? Number((grossProfit / grossLoss).toFixed(2))
      : grossProfit > 0
        ? null
        : 0;

  const expectancy =
    trades.length > 0
      ? Number((trades.reduce((acc, t) => acc + t.netPnl, 0) / trades.length).toFixed(4))
      : 0;
  const avgWin =
    winningTrades.length > 0 ? Number((grossProfit / winningTrades.length).toFixed(4)) : 0;
  const avgLoss =
    losingTrades.length > 0 ? Number((-grossLoss / losingTrades.length).toFixed(4)) : 0;

  const recoveryFactor =
    maxDrawdown > 1e-10
      ? Number((netPnl / maxDrawdown).toFixed(2))
      : netPnl > 0
        ? null
        : 0;

  let maxConsecutiveWins = 0;
  let currentWinStreak = 0;
  let maxConsecutiveLosses = 0;
  let currentLossStreak = 0;
  for (const t of trades) {
    if (t.netPnl > 0) {
      currentWinStreak += 1;
      currentLossStreak = 0;
      if (currentWinStreak > maxConsecutiveWins) {
        maxConsecutiveWins = currentWinStreak;
      }
    } else if (t.netPnl < 0) {
      currentLossStreak += 1;
      currentWinStreak = 0;
      if (currentLossStreak > maxConsecutiveLosses) {
        maxConsecutiveLosses = currentLossStreak;
      }
    } else {
      currentWinStreak = 0;
      currentLossStreak = 0;
    }
  }

  // Per-bar Sharpe & Sortino ratios annualized to 365 days (crypto 24/7, Rf = 0).
  // Guarded by trades.length >= 5 per TRADING_METRICS.md to avoid misleading ratios on tiny samples.
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (equityCurve.length >= 3 && trades.length >= 5) {
    const returns: number[] = [];
    for (let i = 1; i < equityCurve.length; i++) {
      const prev = equityCurve[i - 1]!.equity;
      const curr = equityCurve[i]!.equity;
      if (prev > 0) returns.push((curr - prev) / prev);
    }
    if (returns.length >= 2) {
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance =
        returns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) / returns.length;
      const std = Math.sqrt(variance);
      const barsPerYear = (365 * 24 * 3600 * 1000) / TIMEFRAME_MS[input.timeframe];
      if (std > 1e-10) {
        sharpeRatio = Number(((mean / std) * Math.sqrt(barsPerYear)).toFixed(2));
      }
      const downsideVariance =
        returns.reduce((acc, r) => {
          const d = Math.min(0, r);
          return acc + d * d;
        }, 0) / returns.length;
      const downsideStd = Math.sqrt(downsideVariance);
      if (downsideStd > 1e-10) {
        sortinoRatio = Number(((mean / downsideStd) * Math.sqrt(barsPerYear)).toFixed(2));
      }
    }
  }

  const buyAndHoldReturnPct =
    candles.length >= 2 && candles[0]!.open > 0
      ? Number(
          (((candles[candles.length - 1]!.close - candles[0]!.open) / candles[0]!.open) * 100).toFixed(
            2,
          ),
        )
      : 0;

  const metrics: BacktestMetrics = {
    initialCapital: input.execution.initialCapital,
    finalEquity,
    grossPnl,
    grossProfit,
    grossLoss,
    netPnl,
    netPnlPct,
    totalFees: Number(totalFees.toFixed(4)),
    totalFunding: Number(totalFunding.toFixed(4)),
    maxDrawdown: Number(maxDrawdown.toFixed(4)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    recoveryFactor,
    totalTrades: trades.length,
    winningTrades: winningTrades.length,
    losingTrades: losingTrades.length,
    breakEvenTrades,
    winRatePct,
    profitFactor,
    expectancy,
    avgWin,
    avgLoss,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    sharpeRatio,
    sortinoRatio,
    liquidationsCount,
    buyAndHoldReturnPct,
  };

  const assumptions: string[] = [
    executionDelayCandles > 0
      ? `Стресс-режим задержки: исполнение сигналов с задержкой +${executionDelayCandles} свеч(и) после закрытия сигнальной свечи.`
      : 'Исполнение сигналов строго по открытию следующей свечи (next-candle-open) — исключён look-ahead bias.',
    ...(input.execution.excludeFormingCandle
      ? ['Последняя незакрытая (формирующаяся) свеча исключена из расчёта стратегии.']
      : []),
    `Аппроксимация внутрисвечной ликвидации: упрощённая изолированная маржа (единый MMR ${(maintenanceMarginRate * 100).toFixed(1)}%, без ступенчатых биржевых брекетов MMR и страхового фонда); ликвидаций за период: ${liquidationsCount}.`,
    `Комиссии: Taker ${(effectiveTakerFeeBps / 100).toFixed(3)}% (рынок/SL) / Maker ${(effectiveMakerFeeBps / 100).toFixed(3)}% (лимитный TP) (${feeScheduleUsed.source}).`,
    `Фандинг: ${input.fundingSource} (применено событий: ${fundingEventsUsed}).`,
    `Проскальзывание: ${(input.execution.slippageBps / 100).toFixed(3)}% в неблагоприятную сторону с округлением по tickSize (${input.symbolRules.tickSize}) и stepSize (${input.symbolRules.stepSize}).`,
    'Симуляция на исторических свечах не учитывает глубину стакана, очередь заявок, частичные исполнения и сетевую задержку реальной биржи.',
  ];

  // Built-in Walk-Forward Validation (70% In-Sample / 30% Out-of-Sample) for overfitting detection
  let walkForward: WalkForwardSummary | undefined;
  if (!input.skipWalkForward && candles.length >= 100) {
    const splitRatio = 0.7;
    const splitIdx = Math.floor(candles.length * splitRatio);
    const isCandles = candles.slice(0, splitIdx);
    const oosCandles = candles.slice(splitIdx);
    if (isCandles.length >= 40 && oosCandles.length >= 25) {
      const isRun = runBacktest({ ...input, candles: isCandles, skipWalkForward: true });
      const oosRun = runBacktest({ ...input, candles: oosCandles, skipWalkForward: true });
      let verdict: WalkForwardSummary['verdict'] = 'OVERFIT_RISK';
      if (metrics.totalTrades < 30 || oosRun.metrics.totalTrades < 5) {
        verdict = 'INSUFFICIENT_DATA';
      } else if (
        oosRun.metrics.netPnlPct > 0 &&
        (isRun.metrics.netPnlPct <= 0 || oosRun.metrics.netPnlPct >= isRun.metrics.netPnlPct * 0.35)
      ) {
        verdict = 'ROBUST';
      }
      walkForward = {
        splitRatio,
        inSampleCandles: isCandles.length,
        outOfSampleCandles: oosCandles.length,
        inSampleNetPnlPct: isRun.metrics.netPnlPct,
        outOfSampleNetPnlPct: oosRun.metrics.netPnlPct,
        inSampleTrades: isRun.metrics.totalTrades,
        outOfSampleTrades: oosRun.metrics.totalTrades,
        inSampleWinRatePct: isRun.metrics.winRatePct,
        outOfSampleWinRatePct: oosRun.metrics.winRatePct,
        inSampleProfitFactor: isRun.metrics.profitFactor,
        outOfSampleProfitFactor: oosRun.metrics.profitFactor,
        verdict,
      };
    }
  }

  const sampleSizeWarning =
    metrics.totalTrades < 30
      ? `Выборка слишком мала (${metrics.totalTrades} сделок < 30): статистическая погрешность высока. Увеличьте глубину истории до 2000–5000 свечей.`
      : undefined;

  return {
    snapshot: {
      strategyId: input.strategy.meta.id,
      strategyVersion: input.strategy.meta.version,
      market: input.market,
      symbol: input.symbol,
      timeframe: input.timeframe,
      params: input.params,
      executionModelVersion: '1.0.0',
      fillRule: 'next-candle-open',
      fees: feeScheduleUsed,
      fundingSource: input.fundingSource,
      fundingEventsUsed,
      slippageBps: input.execution.slippageBps,
      leverage: input.execution.leverage,
      positionSizePct: input.execution.positionSizePct,
      tickSize: input.symbolRules.tickSize,
      stepSize: input.symbolRules.stepSize,
      minQty: input.symbolRules.minQty,
      ...(input.symbolRules.minNotional !== undefined
        ? { minNotional: input.symbolRules.minNotional }
        : {}),
      candlesCount: candles.length,
      fromTime: candles[0]?.time ?? null,
      toTime: candles[candles.length - 1]?.time ?? null,
      runAt: new Date().toISOString(),
    },
    metrics,
    trades,
    equityCurve,
    dataGaps,
    riskRejections,
    assumptions,
    intents: strategyOutput.intents,
    overlays: strategyOutput.overlays,
    priceLines: strategyOutput.priceLines ?? [],
    ...(walkForward ? { walkForward } : {}),
    ...(sampleSizeWarning ? { sampleSizeWarning } : {}),
    dataQuality,
  };
}
