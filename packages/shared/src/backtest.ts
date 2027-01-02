import type { CandleSanitizationStats, MarketId, Timeframe } from './market.js';
import type { StrategyIntent, StrategyOverlaySeries, StrategyPriceLine } from './strategy.js';

export interface FundingRatePoint {
  time: number; // Unix seconds (UTC)
  rate: number; // Decimal rate, e.g. 0.0001 = 0.01%
}

export interface ExchangeFeeSchedule {
  makerFeeBps: number; // e.g. 2 = 0.02%
  takerFeeBps: number; // e.g. 5 = 0.05%
  source: string;
  isPublicBaseTier: boolean;
}

export interface MarketSpecsResponse {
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

export interface RiskLimits {
  maxLeverage: number;
  maxPositionSizePct: number;
  maxDrawdownPct: number;
}

export interface BacktestExecutionConfig {
  initialCapital: number; // USDT, default 100
  positionSizePct: number; // % of current equity allocated as margin, e.g. 50
  leverage: number; // 1..20
  slippageBps: number; // e.g. 2 = 0.02%
  executionDelayCandles?: number; // 0 = next-candle-open (default), 1..2 = simulated latency stress
  stopLossPct?: number; // Price move % from entry (e.g. 2 = -2% price move); 0/undefined = off
  takeProfitPct?: number; // Price move % from entry (e.g. 4 = +4% price move); 0/undefined = off
  trailingStopPct?: number; // Trailing stop distance % from peak price; 0/undefined = off
  trailingActivationPct?: number; // Profit % move from entry required before trailing stop arms; 0 = immediate/in-profit
  riskPerTradePct?: number; // Risk-based position sizing (% of equity risked to SL); 0/undefined = fixed positionSizePct
  atrSlMultiplier?: number; // Causal ATR(14) multiplier for dynamic Stop Loss; 0/undefined = fixed stopLossPct
  atrTpMultiplier?: number; // Causal ATR(14) multiplier for dynamic Take Profit; 0/undefined = fixed takeProfitPct
  cooldownBarsAfterSl?: number; // Number of bars to skip new entries after a Stop Loss exit
  holdUntilSlTp?: boolean; // When true (with active SL/TP/Trail), ignore opposite strategy signals and hold until SL/TP/Trail/Liquidation
  excludeFormingCandle?: boolean; // When true, drops the final still-forming candle before strategy evaluation
  makerFeeBpsOverride?: number;
  takerFeeBpsOverride?: number;
  useExchangeFunding: boolean;
  riskLimits: RiskLimits;
}

export interface BacktestRequest {
  strategyId: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number; // 50..1000 candles
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
}

export interface BacktestTrade {
  id: string;
  side: 'LONG' | 'SHORT';
  entryTime: number; // Unix seconds (UTC)
  exitTime: number; // Unix seconds (UTC)
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  notional: number;
  grossPnl: number;
  feesPaid: number;
  fundingPaid: number; // positive = cost paid, negative = rebate received
  netPnl: number;
  returnPct: number;
  entryReason: string;
  exitReason: string;
}

export interface EquityPoint {
  time: number; // Unix seconds (UTC)
  equity: number;
  drawdownPct: number;
}

export interface DataGap {
  fromTime: number;
  toTime: number;
  missingCandles: number;
}

export interface RiskRejection {
  time: number;
  action: string;
  reason: string;
}

export interface BacktestMetrics {
  initialCapital: number;
  finalEquity: number;
  grossPnl: number;
  grossProfit: number; // Sum of netPnl for winning trades (> 0)
  grossLoss: number; // Positive magnitude of netPnl for losing trades (< 0)
  netPnl: number;
  netPnlPct: number;
  totalFees: number;
  totalFunding: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  recoveryFactor: number | null; // netPnl / maxDrawdown
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakEvenTrades: number;
  winRatePct: number;
  profitFactor: number | null;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  liquidationsCount: number;
  buyAndHoldReturnPct: number;
}

export interface BacktestSnapshot {
  strategyId: string;
  strategyVersion: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  executionModelVersion: string;
  fillRule: 'next-candle-open';
  fees: ExchangeFeeSchedule;
  fundingSource: string;
  fundingEventsUsed: number;
  slippageBps: number;
  leverage: number;
  positionSizePct: number;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional?: number;
  candlesCount: number;
  fromTime: number | null;
  toTime: number | null;
  runAt: string;
}

export interface WalkForwardSummary {
  splitRatio: number; // e.g. 0.7 (70% In-Sample / 30% Out-of-Sample)
  inSampleCandles: number;
  outOfSampleCandles: number;
  inSampleNetPnlPct: number;
  outOfSampleNetPnlPct: number;
  inSampleTrades: number;
  outOfSampleTrades: number;
  inSampleWinRatePct: number;
  outOfSampleWinRatePct: number;
  inSampleProfitFactor: number | null;
  outOfSampleProfitFactor: number | null;
  verdict: 'ROBUST' | 'OVERFIT_RISK' | 'INSUFFICIENT_DATA';
}

export interface BacktestResponse {
  snapshot: BacktestSnapshot;
  metrics: BacktestMetrics;
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  dataGaps: DataGap[];
  riskRejections: RiskRejection[];
  assumptions: string[];
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
  priceLines: StrategyPriceLine[];
  walkForward?: WalkForwardSummary;
  sampleSizeWarning?: string;
  dataQuality?: CandleSanitizationStats;
}

export interface BacktestCompareEntry {
  strategyId: string;
  label?: string;
  params?: Record<string, number | string | boolean>;
}

export interface BacktestCompareRequest {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  execution: BacktestExecutionConfig;
  strategies?: BacktestCompareEntry[];
}

export interface BacktestCompareRow {
  strategyId: string;
  strategyName: string;
  strategyVersion: string;
  label: string;
  params: Record<string, number | string | boolean>;
  metrics: BacktestMetrics;
  riskRejectionsCount: number;
}

export interface BacktestCompareResponse {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candlesCount: number;
  fundingSource: string;
  results: BacktestCompareRow[];
  runAt: string;
}

export interface ParameterSweepRequest {
  strategyId: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  baseParams: Record<string, number | string | boolean>;
  paramKey: string;
  values: number[];
  execution: BacktestExecutionConfig;
}

export interface ParameterSweepRow {
  paramKey: string;
  paramValue: number;
  params: Record<string, number | string | boolean>;
  metrics: BacktestMetrics;
  riskRejectionsCount: number;
}

export interface ParameterSweepResponse {
  strategyId: string;
  strategyName: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candlesCount: number;
  paramKey: string;
  results: ParameterSweepRow[];
  runAt: string;
}

export type MarketRegime = 'BULL_TREND' | 'BEAR_TREND' | 'SIDEWAYS';

export interface MarketContextSummary {
  regime: MarketRegime;
  priceChangePct: number;
  avgAtrPct: number;
  highPrice: number;
  lowPrice: number;
  rangePct: number;
}

export interface ExitReasonBreakdown {
  stopLoss: number;
  takeProfit: number;
  trailingStop: number;
  signal: number;
  liquidation: number;
  circuitBreaker: number;
  endOfPeriod: number;
}

export type BatchBacktestMode = 'selected' | 'random';

export interface BatchBacktestRequest {
  mode: BatchBacktestMode;
  strategyId: string;
  market: MarketId;
  timeframe: Timeframe;
  limit: number;
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
  symbols?: string[];
  randomCount?: number; // 2..100
}

export type BatchCoinStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface BatchCoinResultSummary {
  symbol: string;
  status: BatchCoinStatus;
  fromTime: number | null;
  toTime: number | null;
  candlesCount: number;
  marketContext?: MarketContextSummary;
  metrics?: BacktestMetrics;
  exitBreakdown?: ExitReasonBreakdown;
  walkForward?: WalkForwardSummary;
  sampleSizeWarning?: string;
  error?: string;
  durationMs?: number;
}

export interface BatchRegimeStats {
  count: number;
  profitable: number;
  medianNetPnlPct: number;
}

export type BatchJobStatus =
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'failed'
  | 'cancelled';

export interface BatchBacktestJobState {
  id: string;
  status: BatchJobStatus;
  mode: BatchBacktestMode;
  strategyId: string;
  strategyName: string;
  market: MarketId;
  timeframe: Timeframe;
  candleLimit: number;
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
  totalSymbols: number;
  completedCount: number;
  failedCount: number;
  pendingCount: number;
  progressPct: number;
  profitableCoinsCount: number;
  losingCoinsCount: number;
  medianNetPnlPct: number | null;
  avgDrawdownPct: number | null;
  bestSymbol: string | null;
  worstSymbol: string | null;
  regimeSummary: Record<MarketRegime, BatchRegimeStats>;
  results: BatchCoinResultSummary[];
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  savedFilePath?: string;
}

export interface BatchBacktestAiExportCoin extends BatchCoinResultSummary {
  tradesCount: number;
  trades: BacktestTrade[];
  assumptions: string[];
}

export interface BatchBacktestAiExport {
  exportVersion: string;
  exportedAt: string;
  batchId: string;
  instructionsForAi: string;
  strategy: {
    id: string;
    name: string;
    params: Record<string, number | string | boolean>;
  };
  testSetup: {
    market: MarketId;
    timeframe: Timeframe;
    candleLimit: number;
    mode: BatchBacktestMode;
    execution: BacktestExecutionConfig;
  };
  aggregateSummary: {
    totalSymbols: number;
    completedCount: number;
    failedCount: number;
    profitableCoinsCount: number;
    losingCoinsCount: number;
    medianNetPnlPct: number | null;
    avgDrawdownPct: number | null;
    bestSymbol: string | null;
    worstSymbol: string | null;
    regimeSummary: Record<MarketRegime, BatchRegimeStats>;
  };
  coins: BatchBacktestAiExportCoin[];
}
