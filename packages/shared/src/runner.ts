import type { MarketId, Timeframe } from './market.js';
import type { BacktestExecutionConfig } from './backtest.js';

export type RunnerJobMode = 'DEMO' | 'LIVE';
export type RunnerJobStatus = 'running' | 'stopped' | 'halted_by_kill_switch' | 'error';

export interface AutonomousRunnerJob {
  id: string;
  mode: RunnerJobMode;
  status: RunnerJobStatus;
  strategyId: string;
  strategyName: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  connectionId?: string;
  startedAt: string;
  lastHeartbeatAt: string;
  ticksProcessed: number;
  ordersSubmitted: number;
  lastError?: string;
}

export interface IdempotentOrderRecord {
  clientOrderId: string;
  jobId: string;
  mode: RunnerJobMode;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  status: 'SIMULATED' | 'SUBMITTED' | 'REJECTED_GATE' | 'DUPLICATE_SKIPPED';
  time: string;
  note: string;
}

export interface RunnerStatusResponse {
  liveTradingEnabled: boolean;
  persistenceEnabled: boolean;
  killSwitchEngaged: boolean;
  jobs: AutonomousRunnerJob[];
  idempotencyLog: IdempotentOrderRecord[];
  lastReconciledAt: string | null;
}

export interface StartRunnerJobRequest {
  mode: RunnerJobMode;
  strategyId: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  execution: BacktestExecutionConfig;
  connectionId?: string;
}
