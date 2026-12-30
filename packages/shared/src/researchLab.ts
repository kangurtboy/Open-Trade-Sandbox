import type {
  BacktestExecutionConfig,
  BacktestMetrics,
  BacktestSnapshot,
  BacktestTrade,
  DataGap,
  EquityPoint,
  RiskRejection,
  WalkForwardSummary,
} from './backtest.js';
import type { CandleSanitizationStats, MarketId, Timeframe } from './market.js';

export type ResearchErrorCategory = 'DATA' | 'STRATEGY' | 'EXECUTION' | 'RESEARCH' | 'AI';

export interface ResearchErrorRecord {
  code: string;
  category: ResearchErrorCategory;
  message: string;
  timestamp: string;
  campaignId?: string;
  experimentId?: string;
  recoveryHint?: string;
  context?: Record<string, unknown>;
}

export type ResearchCampaignStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'completed_with_errors'
  | 'partially_completed'
  | 'failed'
  | 'cancelled';

export type ResearchExperimentStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped_duplicate'
  | 'cancelled';

export interface ResearchCampaignConfig {
  name: string;
  description?: string;
  strategyId: string;
  market: MarketId;
  symbols: string[];
  timeframes: Timeframe[];
  candleLimit: number;
  parameterGrid: Record<string, (number | string | boolean)[]>;
  execution: BacktestExecutionConfig;
  maxRetries?: number;
}

export interface ResearchCampaignValidationResponse {
  valid: boolean;
  totalCombinations: number;
  errors: ResearchErrorRecord[];
  warnings: string[];
}

export interface ResearchExperimentSummary {
  id: string; // e.g. EXP-0001
  dedupeKey: string;
  status: ResearchExperimentStatus;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  strategyVersion: string;
  engineVersion: string;
  datasetHash?: string;
  candlesCount?: number;
  fromTime?: number | null;
  toTime?: number | null;
  metrics?: BacktestMetrics;
  walkForward?: WalkForwardSummary;
  sampleSizeWarning?: string;
  dataQuality?: CandleSanitizationStats;
  error?: ResearchErrorRecord;
  attempts: number;
  durationMs?: number;
  completedAt?: string;
}

export interface ResearchExperimentDetail extends ResearchExperimentSummary {
  snapshot?: BacktestSnapshot;
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  dataGaps: DataGap[];
  riskRejections: RiskRejection[];
  assumptions: string[];
}

export interface ResearchCampaignSummary {
  id: string;
  name: string;
  description?: string;
  strategyId: string;
  market: MarketId;
  symbolsCount: number;
  timeframesCount: number;
  status: ResearchCampaignStatus;
  totalExperiments: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  pendingCount: number;
  progressPct: number;
  bestNetPnlPct: number | null;
  medianNetPnlPct: number | null;
  hasAiReport: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ResearchCampaignManifest {
  id: string;
  name: string;
  description?: string;
  status: ResearchCampaignStatus;
  config: ResearchCampaignConfig;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  totalExperiments: number;
  completedCount: number;
  failedCount: number;
  skippedCount: number;
  pendingCount: number;
  progressPct: number;
  experiments: ResearchExperimentSummary[];
  errors: ResearchErrorRecord[];
  warnings: string[];
  hasAiReport: boolean;
}

export type EvidenceConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';

export type ResearchRiskFlagCode =
  | 'INCONSISTENT_PERFORMANCE'
  | 'HIGH_DRAWDOWN'
  | 'FEE_SENSITIVITY'
  | 'EXCESSIVE_TRADING'
  | 'OUTLIER_DEPENDENCY'
  | 'POTENTIAL_OVERFITTING'
  | 'INSUFFICIENT_SAMPLE_SIZE'
  | 'ASSET_SPECIFIC'
  | 'TIMEFRAME_SPECIFIC'
  | 'FAILED_EXPERIMENTS_PRESENT';

export interface ResearchCitedClaim {
  statement: string;
  experimentIds: string[];
}

export interface ResearchBreakdownRow {
  key: string;
  experimentsCount: number;
  profitableCount: number;
  medianNetPnlPct: number;
  medianDrawdownPct: number;
  medianTrades: number;
  bestExperimentId: string;
  worstExperimentId: string;
}

export interface ResearchRiskFlag {
  code: ResearchRiskFlagCode;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  experimentIds: string[];
}

export interface ResearchCampaignAiReport {
  campaignId: string;
  generatedAt: string;
  providerName: string;
  disclaimer: string;
  confidence: {
    level: EvidenceConfidenceLevel;
    score: number; // 0..100
    criteria: string[];
  };
  datasetSummary: {
    totalExperiments: number;
    completedExperiments: number;
    failedExperiments: number;
    profitableExperiments: number;
    losingExperiments: number;
    medianNetPnlPct: number;
    bestExperimentId: string | null;
    worstExperimentId: string | null;
  };
  bySymbol: ResearchBreakdownRow[];
  byTimeframe: ResearchBreakdownRow[];
  riskFlags: ResearchRiskFlag[];
  observedFacts: ResearchCitedClaim[];
  statisticalFindings: ResearchCitedClaim[];
  possibleExplanations: ResearchCitedClaim[];
  hypotheses: string[];
  recommendations: string[];
}

export interface ResearchDashboardResponse {
  stats: {
    totalCampaigns: number;
    activeCampaigns: number;
    completedCampaigns: number;
    failedCampaigns: number;
    totalExperimentsRun: number;
    pendingAiAnalysis: number;
  };
  campaigns: ResearchCampaignSummary[];
}
