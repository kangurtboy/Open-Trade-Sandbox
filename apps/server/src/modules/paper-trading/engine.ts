import {
  normalizeCandles,
  type BacktestExecutionConfig,
  type Candle,
  type FundingRatePoint,
  type MarketId,
  type PaperAccountSummary,
  type PaperExchangeSnapshot,
  type PaperLedgerEntry,
  type PaperLedgerEntryType,
  type PaperOrder,
  type PaperOrderSide,
  type PaperPosition,
  type PaperSession,
  type PaperStateResponse,
  type PaperStopBehavior,
  type PaperTickResponse,
  type PaperTrade,
  type RiskRejection,
  type StrategyIntent,
  type StrategyOverlaySeries,
  type StrategyPriceLine,
  type Timeframe,
} from '@ots/shared';
import type { StrategyImplementation } from '../strategy-catalog/types.js';
import { applySlippageToPrice, evaluateEntryRisk, floorToStep, roundToTick } from './risk.js';

export interface StartPaperSessionInput {
  strategy: StrategyImplementation;
  params: Record<string, number | string | boolean>;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  execution: BacktestExecutionConfig;
  stopBehavior: PaperStopBehavior;
  exchangeSnapshot: PaperExchangeSnapshot;
  resetAccount?: boolean;
  now?: Date;
}

export interface ProcessTickInput {
  strategy: StrategyImplementation;
  candles: readonly Candle[];
  fundingHistory: readonly FundingRatePoint[];
  exchangeSnapshot?: PaperExchangeSnapshot;
  now?: Date;
}

const DEFAULT_INITIAL_CAPITAL = 100;
const PARTIAL_FILL_NOTIONAL_THRESHOLD_USDT = 25_000;

function round6(value: number): number {
  return Number(value.toFixed(6));
}

function round4(value: number): number {
  return Number(value.toFixed(4));
}

export interface PersistedPaperEngineState {
  initialCapital: number;
  cashBalance: number;
  peakEquity: number;
  totalFees: number;
  totalFunding: number;
  realizedPnl: number;
  session: PaperSession | null;
  positions: PaperPosition[];
  orders: PaperOrder[];
  trades: PaperTrade[];
  ledger: PaperLedgerEntry[];
  riskRejections: RiskRejection[];
  ledgerSeq: number;
  orderSeq: number;
  tradeSeq: number;
  sessionSeq: number;
  lastUpdatedAt: string;
}

export class PaperTradingEngine {
  private initialCapital: number;
  private cashBalance: number;
  private peakEquity: number;
  private totalFees = 0;
  private totalFunding = 0;
  private realizedPnl = 0;

  private session: PaperSession | null = null;
  private positions = new Map<string, PaperPosition>();
  private orders: PaperOrder[] = [];
  private trades: PaperTrade[] = [];
  private ledger: PaperLedgerEntry[] = [];
  private riskRejections: RiskRejection[] = [];

  private ledgerSeq = 0;
  private orderSeq = 0;
  private tradeSeq = 0;
  private sessionSeq = 0;
  private lastUpdatedAt: string;

  private lastIntents: StrategyIntent[] = [];
  private lastOverlays: StrategyOverlaySeries[] = [];
  private lastPriceLines: StrategyPriceLine[] = [];

  constructor(initialCapital = DEFAULT_INITIAL_CAPITAL, now = new Date()) {
    this.initialCapital = initialCapital;
    this.cashBalance = initialCapital;
    this.peakEquity = initialCapital;
    this.lastUpdatedAt = now.toISOString();

    this.appendLedger({
      type: 'INITIAL_DEPOSIT',
      amount: initialCapital,
      note: `Инициализация виртуального DEMO-счёта ($${initialCapital.toFixed(2)} USDT)`,
      time: this.lastUpdatedAt,
    });
  }

  private appendLedger(params: {
    type: PaperLedgerEntryType;
    amount: number;
    note: string;
    time: string;
    symbol?: string;
    orderId?: string;
  }): PaperLedgerEntry {
    this.ledgerSeq += 1;
    const entry: PaperLedgerEntry = {
      id: `demo-ldg-${this.ledgerSeq}`,
      seq: this.ledgerSeq,
      mode: 'DEMO',
      time: params.time,
      type: params.type,
      amount: round6(params.amount),
      balanceAfter: round6(this.cashBalance),
      symbol: params.symbol,
      orderId: params.orderId,
      note: params.note,
    };
    this.ledger.push(entry);
    return entry;
  }

  private getTotalUnrealizedPnl(): number {
    let total = 0;
    for (const pos of this.positions.values()) {
      total += pos.unrealizedPnl;
    }
    return total;
  }

  private getTotalMarginUsed(): number {
    let total = 0;
    for (const pos of this.positions.values()) {
      total += pos.marginUsed;
    }
    return total;
  }

  private getCurrentEquity(): number {
    return this.cashBalance + this.getTotalUnrealizedPnl();
  }

  private updatePeakEquity(): number {
    const equity = this.getCurrentEquity();
    if (equity > this.peakEquity) {
      this.peakEquity = equity;
    }
    return equity;
  }

  private getCurrentDrawdownPct(): number {
    const equity = this.getCurrentEquity();
    if (this.peakEquity <= 0) return 0;
    return Math.max(0, ((this.peakEquity - equity) / this.peakEquity) * 100);
  }

  private getEffectiveTakerFeeBps(session: PaperSession): number {
    return session.execution.takerFeeBpsOverride ?? session.exchangeSnapshot.fees.takerFeeBps;
  }

  private getEffectiveMakerFeeBps(session: PaperSession): number {
    return session.execution.makerFeeBpsOverride ?? session.exchangeSnapshot.fees.makerFeeBps;
  }

  private buildAssumptions(): string[] {
    const base = [
      'Режим DEMO / PAPER: все средства, позиции, ордера и проводки являются виртуальными и не отправляются на реальную биржу.',
      'Стратегии используют тот же детерминированный контракт и проверки Risk Manager, что и в бэктестинге.',
      'Исполнение сигналов происходит только после закрытия свечи (без look-ahead bias) по актуальной рыночной цене с учётом проскальзывания и шага цены/лота.',
      'Реальная торговля может отличаться из-за задержек сети, глубины стакана, очереди лимитных заявок, частичных заполнений, VIP-комиссий и механики ликвидации биржи.',
    ];

    if (this.session) {
      const takerPct = (this.getEffectiveTakerFeeBps(this.session) / 100).toFixed(3);
      const makerPct = (this.getEffectiveMakerFeeBps(this.session) / 100).toFixed(3);
      base.push(
        `Снимок комиссий (${this.session.symbol}): Maker ${makerPct}% / Taker ${takerPct}% (${this.session.exchangeSnapshot.fees.source}).`,
      );
    }

    return base;
  }

  public getAccountSummary(): PaperAccountSummary {
    const unrealizedPnl = this.getTotalUnrealizedPnl();
    const marginUsed = this.getTotalMarginUsed();
    const equity = this.cashBalance + unrealizedPnl;
    const availableBalance = Math.max(0, this.cashBalance - marginUsed);
    const drawdownPct = this.getCurrentDrawdownPct();
    const winningTrades = this.trades.filter((t) => t.netPnl > 0).length;
    const losingTrades = this.trades.filter((t) => t.netPnl <= 0).length;
    const winRatePct =
      this.trades.length > 0 ? Number(((winningTrades / this.trades.length) * 100).toFixed(2)) : 0;

    return {
      mode: 'DEMO',
      initialCapital: round4(this.initialCapital),
      cashBalance: round4(this.cashBalance),
      marginUsed: round4(marginUsed),
      availableBalance: round4(availableBalance),
      unrealizedPnl: round4(unrealizedPnl),
      equity: round4(equity),
      peakEquity: round4(this.peakEquity),
      drawdownPct: Number(drawdownPct.toFixed(2)),
      realizedPnl: round4(this.realizedPnl),
      totalFees: round4(this.totalFees),
      totalFunding: round4(this.totalFunding),
      totalTrades: this.trades.length,
      winningTrades,
      losingTrades,
      winRatePct,
    };
  }

  public getState(): PaperStateResponse {
    return {
      mode: 'DEMO',
      account: this.getAccountSummary(),
      session: this.session ? { ...this.session } : null,
      positions: Array.from(this.positions.values()).map((p) => ({ ...p })),
      orders: [...this.orders].reverse(),
      trades: [...this.trades].reverse(),
      ledger: [...this.ledger].reverse(),
      riskRejections: [...this.riskRejections].reverse(),
      assumptions: this.buildAssumptions(),
      updatedAt: this.lastUpdatedAt,
    };
  }

  public getSession(): PaperSession | null {
    return this.session;
  }

  public exportState(): PersistedPaperEngineState {
    return {
      initialCapital: this.initialCapital,
      cashBalance: this.cashBalance,
      peakEquity: this.peakEquity,
      totalFees: this.totalFees,
      totalFunding: this.totalFunding,
      realizedPnl: this.realizedPnl,
      session: this.session ? { ...this.session } : null,
      positions: Array.from(this.positions.values()).map((p) => ({ ...p })),
      orders: this.orders.slice(-500),
      trades: this.trades.slice(-500),
      ledger: this.ledger.slice(-1000),
      riskRejections: this.riskRejections.slice(-200),
      ledgerSeq: this.ledgerSeq,
      orderSeq: this.orderSeq,
      tradeSeq: this.tradeSeq,
      sessionSeq: this.sessionSeq,
      lastUpdatedAt: this.lastUpdatedAt,
    };
  }

  public importState(saved: PersistedPaperEngineState): void {
    this.initialCapital = saved.initialCapital;
    this.cashBalance = saved.cashBalance;
    this.peakEquity = saved.peakEquity;
    this.totalFees = saved.totalFees;
    this.totalFunding = saved.totalFunding;
    this.realizedPnl = saved.realizedPnl;
    this.session = saved.session ? { ...saved.session } : null;
    this.positions = new Map((saved.positions ?? []).map((p) => [p.symbol, { ...p }]));
    this.orders = [...(saved.orders ?? [])];
    this.trades = [...(saved.trades ?? [])];
    this.ledger = [...(saved.ledger ?? [])];
    this.riskRejections = [...(saved.riskRejections ?? [])];
    this.ledgerSeq = saved.ledgerSeq ?? this.ledger.length;
    this.orderSeq = saved.orderSeq ?? this.orders.length;
    this.tradeSeq = saved.tradeSeq ?? this.trades.length;
    this.sessionSeq = saved.sessionSeq ?? (this.session ? 1 : 0);
    this.lastUpdatedAt = saved.lastUpdatedAt ?? new Date().toISOString();
  }

  public resetAccount(initialCapital = DEFAULT_INITIAL_CAPITAL, now = new Date()): PaperStateResponse {
    const iso = now.toISOString();
    const delta = initialCapital - this.cashBalance;
    this.initialCapital = initialCapital;
    this.cashBalance = initialCapital;
    this.peakEquity = initialCapital;
    this.totalFees = 0;
    this.totalFunding = 0;
    this.realizedPnl = 0;
    this.positions.clear();
    this.orders = [];
    this.trades = [];
    this.riskRejections = [];
    this.lastIntents = [];
    this.lastOverlays = [];
    this.lastPriceLines = [];

    if (this.session && (this.session.status === 'running' || this.session.status === 'paused')) {
      this.session = {
        ...this.session,
        status: 'stopped',
        stoppedAt: iso,
      };
    }

    // Preserve append-only ledger integrity by appending a RESET entry rather than erasing history
    this.appendLedger({
      type: 'RESET',
      amount: delta,
      note: `Сброс DEMO-счёта к балансу $${initialCapital.toFixed(2)} USDT`,
      time: iso,
    });

    this.lastUpdatedAt = iso;
    return this.getState();
  }

  public startSession(input: StartPaperSessionInput): PaperStateResponse {
    const now = input.now ?? new Date();
    const iso = now.toISOString();

    if (input.resetAccount) {
      this.resetAccount(input.execution.initialCapital, now);
    }

    this.sessionSeq += 1;
    this.session = {
      id: `demo-sess-${this.sessionSeq}`,
      mode: 'DEMO',
      status: 'running',
      strategyId: input.strategy.meta.id,
      strategyVersion: input.strategy.meta.version,
      strategyName: input.strategy.meta.name,
      market: input.market,
      symbol: input.symbol,
      timeframe: input.timeframe,
      params: { ...input.params },
      execution: {
        ...input.execution,
        riskLimits: { ...input.execution.riskLimits },
      },
      stopBehavior: input.stopBehavior,
      exchangeSnapshot: { ...input.exchangeSnapshot },
      lastProcessedCandleTime: null,
      lastFundingAppliedTime: null,
      lastTickAt: null,
      startedAt: iso,
    };

    this.lastUpdatedAt = iso;
    return this.getState();
  }

  public clearHistory(now = new Date()): PaperStateResponse {
    const iso = now.toISOString();
    this.orders = [];
    this.trades = [];
    this.ledger = [];
    this.riskRejections = [];
    if (this.session) {
      this.session = {
        ...this.session,
        lastError: undefined,
      };
    }
    this.lastUpdatedAt = iso;
    return this.getState();
  }

  public pauseSession(now = new Date()): PaperStateResponse {
    if (this.session && this.session.status === 'running') {
      this.session = {
        ...this.session,
        status: 'paused',
      };
      this.lastUpdatedAt = now.toISOString();
    }
    return this.getState();
  }

  public resumeSession(now = new Date()): PaperStateResponse {
    const iso = now.toISOString();
    if (this.session && this.session.status === 'paused') {
      // If resuming manually after an Equity Circuit Breaker pause, re-anchor peakEquity
      // to current equity so the session does not immediately re-pause on the very next tick.
      if (this.getCurrentDrawdownPct() >= this.session.execution.riskLimits.maxDrawdownPct) {
        const currentEquity = this.getCurrentEquity();
        this.peakEquity = currentEquity;
        this.appendLedger({
          type: 'RESET',
          amount: 0,
          note: `Ручное возобновление DEMO после Circuit Breaker — базовый пик эквити обновлён до $${currentEquity.toFixed(2)}`,
          time: iso,
        });
      }
      this.session = {
        ...this.session,
        status: 'running',
      };
      this.lastUpdatedAt = iso;
    }
    return this.getState();
  }

  public stopSession(
    stopBehavior?: PaperStopBehavior,
    markPriceOverride?: number,
    now = new Date(),
  ): PaperStateResponse {
    const iso = now.toISOString();
    if (!this.session) {
      return this.getState();
    }

    const behavior = stopBehavior ?? this.session.stopBehavior;
    if (behavior === 'CLOSE_POSITIONS') {
      const pos = this.positions.get(this.session.symbol);
      if (pos) {
        const closePrice = markPriceOverride ?? pos.markPrice;
        this.closePositionInternal(
          pos,
          closePrice,
          Math.floor(now.getTime() / 1000),
          iso,
          'Безопасная остановка DEMO-сессии (закрытие открытой позиции)',
        );
      }
    }

    this.session = {
      ...this.session,
      status: 'stopped',
      stopBehavior: behavior,
      stoppedAt: iso,
    };
    this.lastUpdatedAt = iso;
    return this.getState();
  }

  public closePositionManual(
    symbol: string,
    markPrice?: number,
    now = new Date(),
  ): PaperStateResponse {
    const pos = this.positions.get(symbol);
    if (!pos) return this.getState();

    const iso = now.toISOString();
    const exitPrice = markPrice ?? pos.markPrice;
    this.closePositionInternal(
      pos,
      exitPrice,
      Math.floor(now.getTime() / 1000),
      iso,
      'Ручное закрытие DEMO-позиции пользователем',
    );
    this.lastUpdatedAt = iso;
    return this.getState();
  }

  public recordTransientError(message: string, now = new Date()): PaperStateResponse {
    if (this.session) {
      this.session = {
        ...this.session,
        lastError: message,
      };
    }
    this.lastUpdatedAt = now.toISOString();
    return this.getState();
  }

  public recordSessionError(message: string, now = new Date()): PaperStateResponse {
    if (this.session) {
      this.session = {
        ...this.session,
        status: 'error',
        lastError: message,
      };
    }
    this.lastUpdatedAt = now.toISOString();
    return this.getState();
  }

  private simulateOrderExecution(params: {
    session: PaperSession;
    side: PaperOrderSide;
    quantity: number;
    rawPrice: number;
    reason: string;
    isoTime: string;
    fillMode?: 'MARKET_TAKER' | 'LIMIT_MAKER' | 'LIQUIDATION';
  }): { order: PaperOrder; fillPrice: number; feePaid: number } {
    const { session, side, quantity, rawPrice, reason, isoTime, fillMode = 'MARKET_TAKER' } = params;
    const fillPrice =
      fillMode === 'MARKET_TAKER'
        ? applySlippageToPrice(
            rawPrice,
            side,
            session.execution.slippageBps,
            session.exchangeSnapshot.tickSize,
          )
        : roundToTick(rawPrice, session.exchangeSnapshot.tickSize);
    const notional = quantity * fillPrice;
    const feeBps =
      fillMode === 'LIMIT_MAKER'
        ? this.getEffectiveMakerFeeBps(session)
        : this.getEffectiveTakerFeeBps(session);
    const feePaid = round6(notional * (feeBps / 10_000));

    this.orderSeq += 1;
    const statusHistory: PaperOrder['statusHistory'] = [
      { status: 'SUBMITTED', time: isoTime, note: 'Ордер сформирован стратегией (DEMO)' },
      { status: 'ACCEPTED', time: isoTime, note: 'Принят симулятором исполнения' },
    ];

    // Simulate realistic partial fill step for large notional orders
    if (notional >= PARTIAL_FILL_NOTIONAL_THRESHOLD_USDT) {
      const partialQty = floorToStep(quantity * 0.6, session.exchangeSnapshot.stepSize);
      if (partialQty > 0 && partialQty < quantity) {
        statusHistory.push({
          status: 'PARTIALLY_FILLED',
          time: isoTime,
          note: `Частичное исполнение ${partialQty} из ${quantity} по ${fillPrice}`,
        });
      }
    }

    statusHistory.push({
      status: 'FILLED',
      time: isoTime,
      note: `Полностью исполнен по ${fillPrice} (комиссия $${feePaid.toFixed(4)})`,
    });

    const order: PaperOrder = {
      id: `demo-ord-${this.orderSeq}`,
      mode: 'DEMO',
      sessionId: session.id,
      market: session.market,
      symbol: session.symbol,
      side,
      type: fillMode === 'LIMIT_MAKER' ? 'LIMIT' : 'MARKET',
      status: 'FILLED',
      requestedQty: quantity,
      filledQty: quantity,
      remainingQty: 0,
      avgFillPrice: fillPrice,
      ...(fillMode === 'LIMIT_MAKER' ? { limitPrice: fillPrice } : {}),
      feePaid,
      slippageBps: fillMode === 'MARKET_TAKER' ? session.execution.slippageBps : 0,
      reason,
      createdAt: isoTime,
      updatedAt: isoTime,
      statusHistory,
    };

    this.orders.push(order);
    return { order, fillPrice, feePaid };
  }

  private recordRejectedOrder(params: {
    session: PaperSession;
    side: PaperOrderSide;
    reason: string;
    isoTime: string;
  }): PaperOrder {
    const { session, side, reason, isoTime } = params;
    this.orderSeq += 1;
    const order: PaperOrder = {
      id: `demo-ord-${this.orderSeq}`,
      mode: 'DEMO',
      sessionId: session.id,
      market: session.market,
      symbol: session.symbol,
      side,
      type: 'MARKET',
      status: 'REJECTED',
      requestedQty: 0,
      filledQty: 0,
      remainingQty: 0,
      avgFillPrice: null,
      feePaid: 0,
      slippageBps: session.execution.slippageBps,
      reason,
      createdAt: isoTime,
      updatedAt: isoTime,
      statusHistory: [
        { status: 'SUBMITTED', time: isoTime, note: 'Ордер сформирован стратегией (DEMO)' },
        { status: 'REJECTED', time: isoTime, note: reason },
      ],
    };
    this.orders.push(order);
    return order;
  }

  private openPosition(
    session: PaperSession,
    side: 'LONG' | 'SHORT',
    rawPrice: number,
    candleTime: number,
    isoTime: string,
    reason: string,
    openedCandleTime?: number,
  ): boolean {
    const orderSide: PaperOrderSide = side === 'LONG' ? 'BUY' : 'SELL';
    const previewPrice = applySlippageToPrice(
      rawPrice,
      orderSide,
      session.execution.slippageBps,
      session.exchangeSnapshot.tickSize,
    );

    const availableCash = Math.max(0, this.cashBalance - this.getTotalMarginUsed());
    const riskCheck = evaluateEntryRisk({
      execution: session.execution,
      availableCash,
      currentDrawdownPct: this.getCurrentDrawdownPct(),
      fillPrice: previewPrice,
      symbolRules: {
        tickSize: session.exchangeSnapshot.tickSize,
        stepSize: session.exchangeSnapshot.stepSize,
        minQty: session.exchangeSnapshot.minQty,
        minNotional: session.exchangeSnapshot.minNotional,
      },
    });

    if (!riskCheck.allowed) {
      this.riskRejections.push({
        time: candleTime,
        action: `ENTER_${side}`,
        reason: riskCheck.reason,
      });
      this.recordRejectedOrder({
        session,
        side: orderSide,
        reason: riskCheck.reason,
        isoTime,
      });
      return false;
    }

    const { order, fillPrice, feePaid } = this.simulateOrderExecution({
      session,
      side: orderSide,
      quantity: riskCheck.quantity,
      rawPrice,
      reason,
      isoTime,
    });

    this.cashBalance = round6(this.cashBalance - feePaid);
    this.totalFees = round6(this.totalFees + feePaid);
    this.appendLedger({
      type: 'FEE',
      amount: -feePaid,
      symbol: session.symbol,
      orderId: order.id,
      note: `Комиссия за открытие ${side} ${session.symbol} (${riskCheck.quantity} @ ${fillPrice})`,
      time: isoTime,
    });

    const tickSize = session.exchangeSnapshot.tickSize;
    const slPct = session.execution.stopLossPct ?? 0;
    const tpPct = session.execution.takeProfitPct ?? 0;
    const mmr = 0.005;
    const stopLossPrice =
      slPct > 0
        ? roundToTick(
            side === 'LONG' ? fillPrice * (1 - slPct / 100) : fillPrice * (1 + slPct / 100),
            tickSize,
          )
        : null;
    const takeProfitPrice =
      tpPct > 0
        ? roundToTick(
            side === 'LONG' ? fillPrice * (1 + tpPct / 100) : fillPrice * (1 - tpPct / 100),
            tickSize,
          )
        : null;
    const liquidationPrice =
      session.execution.leverage > 1
        ? roundToTick(
            side === 'LONG'
              ? fillPrice * (1 - Math.max(0.005, 1 / session.execution.leverage - mmr))
              : fillPrice * (1 + Math.max(0.005, 1 / session.execution.leverage - mmr)),
            tickSize,
          )
        : null;

    const position: PaperPosition = {
      id: `demo-pos-${session.symbol}-${candleTime}`,
      mode: 'DEMO',
      market: session.market,
      symbol: session.symbol,
      side,
      quantity: riskCheck.quantity,
      entryPrice: fillPrice,
      markPrice: fillPrice,
      notional: round6(riskCheck.quantity * fillPrice),
      marginUsed: riskCheck.marginUsed,
      leverage: session.execution.leverage,
      unrealizedPnl: 0,
      entryFee: feePaid,
      fundingPaid: 0,
      entryReason: reason,
      stopLossPrice,
      takeProfitPrice,
      liquidationPrice,
      trailingHighWaterMark: fillPrice,
      openedAt: candleTime,
      ...(openedCandleTime !== undefined ? { openedCandleTime } : {}),
      updatedAt: isoTime,
    };

    this.positions.set(session.symbol, position);
    this.updatePeakEquity();
    return true;
  }

  private closePositionInternal(
    pos: PaperPosition,
    rawExitPrice: number,
    exitTimeSec: number,
    isoTime: string,
    exitReason: string,
    fillMode: 'MARKET_TAKER' | 'LIMIT_MAKER' | 'LIQUIDATION' = 'MARKET_TAKER',
  ): void {
    const closeSide: PaperOrderSide = pos.side === 'LONG' ? 'SELL' : 'BUY';

    let exitPrice = rawExitPrice;
    let exitFee = 0;
    let orderId: string | undefined;

    if (this.session) {
      const exec = this.simulateOrderExecution({
        session: this.session,
        side: closeSide,
        quantity: pos.quantity,
        rawPrice: rawExitPrice,
        reason: exitReason,
        isoTime,
        fillMode,
      });
      exitPrice = exec.fillPrice;
      exitFee = exec.feePaid;
      orderId = exec.order.id;
    } else {
      exitFee = round6(pos.quantity * exitPrice * (5 / 10_000));
    }

    let grossPnl =
      pos.side === 'LONG'
        ? (exitPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - exitPrice) * pos.quantity;

    if (fillMode === 'LIQUIDATION') {
      // Isolated margin cap: liquidation loss cannot drain free balance beyond position's isolated margin
      const maxRemainingLoss = Math.max(0, pos.marginUsed - pos.entryFee);
      if (grossPnl - exitFee < -maxRemainingLoss) {
        grossPnl = round6(-maxRemainingLoss + exitFee);
      }
    }

    this.cashBalance = round6(this.cashBalance + grossPnl);
    this.realizedPnl = round6(this.realizedPnl + grossPnl);
    this.appendLedger({
      type: 'REALIZED_PNL',
      amount: grossPnl,
      symbol: pos.symbol,
      orderId,
      note: `Реализованный PnL при закрытии ${pos.side} ${pos.symbol} @ ${exitPrice}`,
      time: isoTime,
    });

    if (exitFee > 0) {
      this.cashBalance = round6(this.cashBalance - exitFee);
      this.totalFees = round6(this.totalFees + exitFee);
      this.appendLedger({
        type: 'FEE',
        amount: -exitFee,
        symbol: pos.symbol,
        orderId,
        note: `Комиссия за закрытие ${pos.side} ${pos.symbol}`,
        time: isoTime,
      });
    }

    const totalFeesPaid = pos.entryFee + exitFee;
    const netPnl = grossPnl - totalFeesPaid - pos.fundingPaid;
    const returnPct = pos.marginUsed > 0 ? (netPnl / pos.marginUsed) * 100 : 0;

    this.tradeSeq += 1;
    this.trades.push({
      id: `demo-trd-${this.tradeSeq}`,
      mode: 'DEMO',
      side: pos.side,
      entryTime: pos.openedAt,
      exitTime: exitTimeSec,
      entryPrice: pos.entryPrice,
      exitPrice,
      quantity: pos.quantity,
      notional: pos.notional,
      grossPnl: round6(grossPnl),
      feesPaid: round6(totalFeesPaid),
      fundingPaid: round6(pos.fundingPaid),
      netPnl: round6(netPnl),
      returnPct: Number(returnPct.toFixed(2)),
      entryReason: pos.entryReason,
      exitReason,
    });

    this.positions.delete(pos.symbol);
    this.updatePeakEquity();
  }

  private markPositionToMarket(symbol: string, markPrice: number, isoTime: string): void {
    const pos = this.positions.get(symbol);
    if (!pos || !Number.isFinite(markPrice) || markPrice <= 0) return;

    const unrealizedPnl =
      pos.side === 'LONG'
        ? (markPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - markPrice) * pos.quantity;

    pos.markPrice = markPrice;
    pos.unrealizedPnl = round6(unrealizedPnl);
    pos.updatedAt = isoTime;
    this.updatePeakEquity();
  }

  private applyLiveFunding(
    session: PaperSession,
    fundingHistory: readonly FundingRatePoint[],
    markPrice: number,
    isoTime: string,
  ): number {
    if (!session.execution.useExchangeFunding || fundingHistory.length === 0) return 0;
    const pos = this.positions.get(session.symbol);
    if (!pos) return 0;

    const sorted = [...fundingHistory].sort((a, b) => a.time - b.time);
    let applied = 0;
    let lastApplied = session.lastFundingAppliedTime ?? pos.openedAt;

    for (const fp of sorted) {
      if (fp.time <= lastApplied) continue;
      const positionNotional = pos.quantity * markPrice;
      const fundingCost = round6(positionNotional * fp.rate * (pos.side === 'LONG' ? 1 : -1));
      this.cashBalance = round6(this.cashBalance - fundingCost);
      pos.fundingPaid = round6(pos.fundingPaid + fundingCost);
      this.totalFunding = round6(this.totalFunding + fundingCost);

      this.appendLedger({
        type: 'FUNDING',
        amount: -fundingCost,
        symbol: pos.symbol,
        note: `Фандинг ${pos.symbol} (${(fp.rate * 100).toFixed(4)}%) для ${pos.side}`,
        time: isoTime,
      });

      lastApplied = fp.time;
      applied += 1;
    }

    if (applied > 0) {
      session.lastFundingAppliedTime = lastApplied;
      this.updatePeakEquity();
    }

    return applied;
  }

  /**
   * Process a live market data tick:
   * 1. Mark any open position to current market price.
   * 2. Evaluate the active strategy on closed candles (strictly excluding the forming candle).
   * 3. Execute any newly closed candle's intent at the current market price.
   * 4. Apply any new exchange funding events.
   */
  public processTick(input: ProcessTickInput): PaperTickResponse {
    const now = input.now ?? new Date();
    const iso = now.toISOString();
    const candles = normalizeCandles(input.candles);

    if (!this.session) {
      return {
        ...this.getState(),
        eventsProcessed: 0,
        intents: this.lastIntents,
        overlays: this.lastOverlays,
        priceLines: this.lastPriceLines,
      };
    }

    if (input.exchangeSnapshot) {
      this.session.exchangeSnapshot = { ...input.exchangeSnapshot };
    }

    if (candles.length < 2) {
      this.session.lastTickAt = iso;
      this.lastUpdatedAt = iso;
      return {
        ...this.getState(),
        eventsProcessed: 0,
        intents: [],
        overlays: [],
        priceLines: [],
      };
    }

    const latestCandle = candles[candles.length - 1]!;
    const markPrice = latestCandle.close;

    // Always mark to market when session exists (even when paused)
    this.markPositionToMarket(this.session.symbol, markPrice, iso);

    // Check live intrabar Liquidation -> Stop Loss / Trailing Stop -> Take Profit -> Equity Circuit Breaker
    let protectionEvents = 0;
    const openPos = this.positions.get(this.session.symbol);
    if (openPos && this.session.status === 'running') {
      const nowUnixSec = Math.floor(now.getTime() / 1000);
      const tickSize = this.session.exchangeSnapshot.tickSize;
      const trailPct = this.session.execution.trailingStopPct ?? 0;
      const activationPct = this.session.execution.trailingActivationPct ?? 0;
      const hwm = openPos.trailingHighWaterMark ?? openPos.entryPrice;
      const peakGainPct =
        openPos.entryPrice > 0
          ? openPos.side === 'LONG'
            ? ((hwm - openPos.entryPrice) / openPos.entryPrice) * 100
            : ((openPos.entryPrice - hwm) / openPos.entryPrice) * 100
          : 0;
      const trailingArmed =
        trailPct > 0 &&
        (activationPct > 0
          ? peakGainPct >= activationPct
          : !openPos.stopLossPrice || peakGainPct > 0);

      const trailingSl = trailingArmed
        ? roundToTick(
            openPos.side === 'LONG' ? hwm * (1 - trailPct / 100) : hwm * (1 + trailPct / 100),
            tickSize,
          )
        : null;

      let effectiveSl: number | null = openPos.stopLossPrice ?? null;
      let isTrailing = false;
      if (trailingSl !== null) {
        if (
          effectiveSl === null ||
          (openPos.side === 'LONG' && trailingSl > effectiveSl) ||
          (openPos.side === 'SHORT' && trailingSl < effectiveSl)
        ) {
          effectiveSl = trailingSl;
          isTrailing = true;
        }
      }

      const liqPrice = openPos.liquidationPrice ?? null;
      const tpPrice = openPos.takeProfitPrice ?? null;
      // On the forming candle where the position was just opened, candle.low / candle.high
      // contain price action from BEFORE our entry — only check live markPrice on the entry candle!
      const isEntryCandle =
        openPos.openedCandleTime !== undefined
          ? latestCandle.time <= openPos.openedCandleTime
          : openPos.openedAt >= latestCandle.time;
      const lowCheck = isEntryCandle ? markPrice : Math.min(markPrice, latestCandle.low);
      const highCheck = isEntryCandle ? markPrice : Math.max(markPrice, latestCandle.high);

      if (openPos.side === 'LONG') {
        if (liqPrice !== null && lowCheck <= liqPrice) {
          this.closePositionInternal(
            openPos,
            liqPrice,
            nowUnixSec,
            iso,
            `Ликвидация DEMO LONG (<= ${liqPrice.toFixed(2)})`,
            'LIQUIDATION',
          );
          protectionEvents += 1;
        } else if (effectiveSl !== null && lowCheck <= effectiveSl) {
          this.closePositionInternal(
            openPos,
            effectiveSl,
            nowUnixSec,
            iso,
            isTrailing
              ? `Trailing Stop DEMO LONG (${effectiveSl.toFixed(2)})`
              : `Stop Loss DEMO LONG (${effectiveSl.toFixed(2)})`,
            'MARKET_TAKER',
          );
          protectionEvents += 1;
        } else if (tpPrice !== null && highCheck >= tpPrice) {
          this.closePositionInternal(
            openPos,
            tpPrice,
            nowUnixSec,
            iso,
            `Take Profit DEMO LONG (${tpPrice.toFixed(2)})`,
            'LIMIT_MAKER',
          );
          protectionEvents += 1;
        } else if (highCheck > hwm) {
          openPos.trailingHighWaterMark = highCheck;
        }
      } else {
        if (liqPrice !== null && highCheck >= liqPrice) {
          this.closePositionInternal(
            openPos,
            liqPrice,
            nowUnixSec,
            iso,
            `Ликвидация DEMO SHORT (>= ${liqPrice.toFixed(2)})`,
            'LIQUIDATION',
          );
          protectionEvents += 1;
        } else if (effectiveSl !== null && highCheck >= effectiveSl) {
          this.closePositionInternal(
            openPos,
            effectiveSl,
            nowUnixSec,
            iso,
            isTrailing
              ? `Trailing Stop DEMO SHORT (${effectiveSl.toFixed(2)})`
              : `Stop Loss DEMO SHORT (${effectiveSl.toFixed(2)})`,
            'MARKET_TAKER',
          );
          protectionEvents += 1;
        } else if (tpPrice !== null && lowCheck <= tpPrice) {
          this.closePositionInternal(
            openPos,
            tpPrice,
            nowUnixSec,
            iso,
            `Take Profit DEMO SHORT (${tpPrice.toFixed(2)})`,
            'LIMIT_MAKER',
          );
          protectionEvents += 1;
        } else if (lowCheck < hwm) {
          openPos.trailingHighWaterMark = lowCheck;
        }
      }

      // Equity Circuit Breaker: force-flatten & pause session if maxDrawdownPct is breached
      const stillOpen = this.positions.get(this.session.symbol);
      const ddPct = this.getCurrentDrawdownPct();
      if (stillOpen && ddPct >= this.session.execution.riskLimits.maxDrawdownPct) {
        this.closePositionInternal(
          stillOpen,
          markPrice,
          nowUnixSec,
          iso,
          `Equity Circuit Breaker (просадка ${ddPct.toFixed(1)}% >= ${this.session.execution.riskLimits.maxDrawdownPct}%)`,
        );
        this.session.status = 'paused';
        protectionEvents += 1;
      }
    }

    // Evaluate strategy on closed candles only (candles[0..n-2]) to prevent look-ahead bias
    const closedCandles = candles.slice(0, -1);
    const strategyOutput = input.strategy.evaluate(closedCandles, this.session.params);
    this.lastIntents = strategyOutput.intents;
    this.lastOverlays = strategyOutput.overlays;
    this.lastPriceLines = strategyOutput.priceLines ?? [];

    let eventsProcessed = 0;

    if (this.session.status === 'running' && closedCandles.length > 0) {
      const latestClosedCandle = closedCandles[closedCandles.length - 1]!;
      const nowUnixSec = Math.floor(now.getTime() / 1000);

      // Clear any previous transient error upon successful tick
      if (this.session.lastError) {
        this.session.lastError = undefined;
      }

      // First tick strictly sets the watermark to the latest ALREADY-closed candle so we never
      // retroactively enter an aged signal from minutes/hours ago.
      if (this.session.lastProcessedCandleTime === null) {
        this.session.lastProcessedCandleTime = latestClosedCandle.time;
      } else {
        const newIntents = strategyOutput.intents.filter(
          (intent) => intent.candleTime > (this.session?.lastProcessedCandleTime ?? 0),
        );

        const execCfg = this.session.execution;
        const hasProtectiveExits =
          (execCfg.stopLossPct ?? 0) > 0 ||
          (execCfg.takeProfitPct ?? 0) > 0 ||
          (execCfg.atrSlMultiplier ?? 0) > 0 ||
          (execCfg.atrTpMultiplier ?? 0) > 0 ||
          (execCfg.trailingStopPct ?? 0) > 0;
        const holdUntilSlTp = Boolean(execCfg.holdUntilSlTp) && hasProtectiveExits;

        for (const intent of newIntents) {
          const existingPos = this.positions.get(this.session.symbol);
          if (holdUntilSlTp && existingPos) {
            continue;
          }
          // Execute live signals strictly at the current live market price (markPrice), never stale open
          const execPrice = markPrice;

          if (intent.action === 'ENTER_LONG') {
            if (existingPos?.side === 'SHORT') {
              this.closePositionInternal(
                existingPos,
                execPrice,
                nowUnixSec,
                iso,
                `Реверс в Long: ${intent.reason}`,
              );
            }
            if (!this.positions.has(this.session.symbol)) {
              this.openPosition(
                this.session,
                'LONG',
                execPrice,
                nowUnixSec,
                iso,
                intent.reason,
                latestCandle.time,
              );
            }
            eventsProcessed += 1;
          } else if (intent.action === 'ENTER_SHORT') {
            if (existingPos?.side === 'LONG') {
              this.closePositionInternal(
                existingPos,
                execPrice,
                nowUnixSec,
                iso,
                `Реверс в Short: ${intent.reason}`,
              );
            }
            if (!this.positions.has(this.session.symbol)) {
              this.openPosition(
                this.session,
                'SHORT',
                execPrice,
                nowUnixSec,
                iso,
                intent.reason,
                latestCandle.time,
              );
            }
            eventsProcessed += 1;
          } else if (intent.action === 'EXIT_LONG' && existingPos?.side === 'LONG') {
            this.closePositionInternal(
              existingPos,
              execPrice,
              nowUnixSec,
              iso,
              intent.reason,
            );
            eventsProcessed += 1;
          } else if (intent.action === 'EXIT_SHORT' && existingPos?.side === 'SHORT') {
            this.closePositionInternal(
              existingPos,
              execPrice,
              nowUnixSec,
              iso,
              intent.reason,
            );
            eventsProcessed += 1;
          }
        }

        this.session.lastProcessedCandleTime = latestClosedCandle.time;
      }

      // Apply any new exchange funding events
      eventsProcessed += this.applyLiveFunding(
        this.session,
        input.fundingHistory,
        markPrice,
        iso,
      );

      // Re-mark to market after executions
      this.markPositionToMarket(this.session.symbol, markPrice, iso);
    }

    this.session.lastTickAt = iso;
    this.lastUpdatedAt = iso;

    // Merge open DEMO position Entry / SL / TP / Liq lines for clear chart visualization
    const positionLines: StrategyPriceLine[] = [];
    const activePos = this.positions.get(this.session.symbol);
    if (activePos) {
      positionLines.push({
        id: 'demo-entry',
        price: activePos.entryPrice,
        color: '#38bdf8',
        label: `DEMO ${activePos.side}`,
      });
      if (activePos.stopLossPrice) {
        positionLines.push({
          id: 'demo-sl',
          price: activePos.stopLossPrice,
          color: '#ef5350',
          label: 'SL',
        });
      }
      if (activePos.takeProfitPrice) {
        positionLines.push({
          id: 'demo-tp',
          price: activePos.takeProfitPrice,
          color: '#26a69a',
          label: 'TP',
        });
      }
      if (activePos.liquidationPrice) {
        positionLines.push({
          id: 'demo-liq',
          price: activePos.liquidationPrice,
          color: '#f59e0b',
          label: 'LIQ',
        });
      }
    }

    return {
      ...this.getState(),
      eventsProcessed: eventsProcessed + protectionEvents,
      intents: this.lastIntents,
      overlays: this.lastOverlays,
      priceLines: [...this.lastPriceLines, ...positionLines],
    };
  }
}
