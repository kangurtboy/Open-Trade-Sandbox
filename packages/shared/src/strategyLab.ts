import type { MarketId, Timeframe } from './market.js';
import type { StrategyIntent, StrategyOverlaySeries } from './strategy.js';

export interface CustomStrategyTemplate {
  id: string;
  name: string;
  summary: string;
  code: string;
}

export interface CustomStrategyRecord {
  id: string;
  name: string;
  summary: string;
  code: string;
  version: string;
  createdAt: string;
  updatedAt: string;
}

export interface StrategyLabTestRequest {
  code: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
}

export interface StrategyLabTestResponse {
  valid: boolean;
  errors: string[];
  executionMs: number;
  candlesEvaluated: number;
  deterministicVerified: boolean;
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
}

export interface StrategyLabSaveRequest {
  id?: string;
  name: string;
  summary: string;
  code: string;
}

export interface StrategyLabSaveResponse {
  strategy: CustomStrategyRecord;
}

export interface StrategyLabListResponse {
  templates: CustomStrategyTemplate[];
  customStrategies: CustomStrategyRecord[];
}
