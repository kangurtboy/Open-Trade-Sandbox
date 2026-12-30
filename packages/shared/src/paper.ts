import type { MarketId, Timeframe } from './market.js';
import type {
  BacktestExecutionConfig,
  BacktestTrade,
  ExchangeFeeSchedule,
  FundingRatePoint,
  RiskRejection,
} from './backtest.js';
import type { StrategyIntent, StrategyOverlaySeries, StrategyPriceLine } from './strategy.js';

export type PaperAccountMode = 'DEMO';

export type PaperSessionStatus = 'idle' | 'running' | 'paused' | 'stopped' | 'error';

export type PaperStopBehavior = 'CLOSE_POSITIONS' | 'KEEP_POSITIONS';

export type PaperOrderSide = 'BUY' | 'SELL';
export type PaperOrderType = 'MARKET' | 'LIMIT';
export type PaperOrderStatus =
  | 'SUBMITTED'
  | 'ACCEPTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELLED'
  | 'REJECTED';

export interface PaperOrderStatusEvent {
  status: PaperOrderStatus;
  time: string; // ISO UTC
  note?: string;
}

export interface PaperOrder {
  id: string;
  mode: PaperAccountMode;
  sessionId: string;
  market: MarketId;
  symbol: string;
  side: PaperOrderSide;
  type: PaperOrderType;
  status: PaperOrderStatus;
  requestedQty: number;
  filledQty: number;
  remainingQty: number;
  avgFillPrice: number | null;
  limitPrice?: number;
  feePaid: number;
  slippageBps: number;
  reason: string;
  createdAt: string;
  updatedAt: string;
  statusHistory: PaperOrderStatusEvent[];
}

export interface PaperPosition {
  id: string;
  mode: PaperAccountMode;
  market: MarketId;
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  markPrice: number;
  notional: number;
  marginUsed: number;
  leverage: number;
  unrealizedPnl: number;
  entryFee: number;
  fundingPaid: number;
  entryReason: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  liquidationPrice?: number | null;
  trailingHighWaterMark?: number | null;
  openedAt: number; // Unix seconds (UTC)
  openedCandleTime?: number; // Candle open Unix seconds (UTC) when opened
  updatedAt: string; // ISO UTC
}

export type PaperLedgerEntryType =
  | 'INITIAL_DEPOSIT'
  | 'FEE'
  | 'REALIZED_PNL'
  | 'FUNDING'
  | 'RESET';

export interface PaperLedgerEntry {
  id: string;
  seq: number;
  mode: PaperAccountMode;
  time: string; // ISO UTC
  type: PaperLedgerEntryType;
  amount: number; // Signed delta applied to cashBalance
  balanceAfter: number;
  symbol?: string;
  orderId?: string;
  note: string;
}

export interface PaperTrade extends BacktestTrade {
  mode: PaperAccountMode;
}

export interface PaperExchangeSnapshot {
  market: MarketId;
  symbol: string;
  fees: ExchangeFeeSchedule;
  latestFundingRate: FundingRatePoint | null;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional?: number;
  fetchedAt: string;
}

export interface PaperSession {
  id: string;
  mode: PaperAccountMode;
  status: PaperSessionStatus;
  strategyId: string;
  strategyVersion: string;
  strategyName: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
  stopBehavior: PaperStopBehavior;
  exchangeSnapshot: PaperExchangeSnapshot;
  lastProcessedCandleTime: number | null;
  lastFundingAppliedTime: number | null;
  lastTickAt: string | null;
  startedAt: string;
  stoppedAt?: string;
  lastError?: string;
}

export interface PaperAccountSummary {
  mode: PaperAccountMode;
  initialCapital: number;
  cashBalance: number;
  marginUsed: number;
  availableBalance: number;
  unrealizedPnl: number;
  equity: number;
  peakEquity: number;
  drawdownPct: number;
  realizedPnl: number;
  totalFees: number;
  totalFunding: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
}

export interface PaperStateResponse {
  mode: PaperAccountMode;
  account: PaperAccountSummary;
  session: PaperSession | null;
  positions: PaperPosition[];
  orders: PaperOrder[];
  trades: PaperTrade[];
  ledger: PaperLedgerEntry[];
  riskRejections: RiskRejection[];
  assumptions: string[];
  updatedAt: string;
}

export interface PaperTickResponse extends PaperStateResponse {
  eventsProcessed: number;
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
  priceLines: StrategyPriceLine[];
}

export interface PaperReconciliationResponse {
  sessionId: string;
  symbol: string;
  timeframe: Timeframe;
  fromTime: number | null;
  toTime: number | null;
  candlesCount: number;
  paperTradesCount: number;
  backtestTradesCount: number;
  paperRealizedNetPnl: number;
  backtestNetPnl: number;
  pnlDriftUsdt: number;
  note: string;
}

export interface PaperStartSessionRequest {
  strategyId: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
  stopBehavior?: PaperStopBehavior;
  resetAccount?: boolean;
}

export interface PaperStopSessionRequest {
  stopBehavior?: PaperStopBehavior;
}

export interface PaperClosePositionRequest {
  symbol: string;
}

export interface PaperResetAccountRequest {
  initialCapital?: number;
}
