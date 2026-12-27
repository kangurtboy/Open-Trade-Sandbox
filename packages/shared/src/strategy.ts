import type { MarketId, Timeframe } from './market.js';

export type StrategyDirection = 'both' | 'long-only' | 'short-only';

export type StrategyLifecycleState =
  | 'draft'
  | 'validated'
  | 'running'
  | 'paused'
  | 'stopping'
  | 'stopped'
  | 'error';

export type StrategyRiskLevel = 'low' | 'medium' | 'high';

export type StrategyParamType = 'number' | 'select' | 'boolean';

export interface StrategyParamSchema {
  key: string;
  label: string;
  description: string;
  type: StrategyParamType;
  defaultValue: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
}

export interface StrategyPreset {
  id: string;
  name: string;
  description: string;
  params: Record<string, number | string | boolean>;
}

export interface StrategyDefinitionMeta {
  id: string;
  version: string;
  name: string;
  category: 'trend' | 'mean-reversion' | 'momentum' | 'grid';
  summary: string;
  logicDescription: string;
  riskProfile: {
    level: StrategyRiskLevel;
    notes: string[];
  };
  supportedMarketTypes: readonly ('futures')[];
  supportedTimeframes: readonly Timeframe[];
  minWarmupCandles: number;
  paramsSchema: readonly StrategyParamSchema[];
  presets: readonly StrategyPreset[];
}

export type StrategyIntentSide = 'LONG' | 'SHORT';
export type StrategyIntentAction = 'ENTER_LONG' | 'ENTER_SHORT' | 'EXIT_LONG' | 'EXIT_SHORT';

/**
 * Deterministic trading intent emitted by a strategy on a closed candle.
 * Strategies never call exchange APIs directly.
 */
export interface StrategyIntent {
  id: string;
  strategyId: string;
  strategyVersion: string;
  candleTime: number; // Unix seconds (UTC)
  price: number;
  action: StrategyIntentAction;
  side: StrategyIntentSide;
  reason: string;
  metadata?: Record<string, number | string>;
}

export interface StrategyOverlayPoint {
  time: number; // Unix seconds (UTC)
  value: number;
}

export interface StrategyOverlaySeries {
  id: string;
  label: string;
  color: string;
  lineWidth?: 1 | 2 | 3;
  points: StrategyOverlayPoint[];
}

export interface StrategyPriceLine {
  id: string;
  price: number;
  color: string;
  label: string;
}

export interface StrategyValidationError {
  field: string;
  message: string;
}

export interface StrategyValidationResult {
  valid: boolean;
  errors: StrategyValidationError[];
  normalizedParams?: Record<string, number | string | boolean>;
}

export interface StrategiesListResponse {
  strategies: StrategyDefinitionMeta[];
}

export interface StrategyEvaluateRequest {
  strategyId: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
  params: Record<string, number | string | boolean>;
}

export interface StrategyEvaluateResponse {
  strategyId: string;
  strategyVersion: string;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  params: Record<string, number | string | boolean>;
  candlesEvaluated: number;
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
  priceLines: StrategyPriceLine[];
  evaluatedAt: string;
}
