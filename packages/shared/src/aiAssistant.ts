import type { BacktestMetrics, BacktestSnapshot } from './backtest.js';

export interface AiProviderStatus {
  providerId: string;
  providerName: string;
  mode: 'local-deterministic' | 'llm-remote';
  model?: string;
  available: boolean;
}

export interface AiParamSuggestion {
  strategyId: string;
  params: Record<string, number | string | boolean>;
  rationale: string;
}

export interface AiCodeDraftSuggestion {
  name: string;
  summary: string;
  code: string;
  rationale: string;
  sandboxSafe: boolean;
}

export interface AiAssistantResponse {
  provider: AiProviderStatus;
  summary: string;
  findings: string[];
  uncertainties: string[];
  suggestedParams?: AiParamSuggestion;
  suggestedCode?: AiCodeDraftSuggestion;
  requiresHumanConfirmation: true;
  disclaimer: string;
  generatedAt: string;
}

export interface AiExplainStrategyRequest {
  strategyId: string;
  params: Record<string, number | string | boolean>;
  userQuestion?: string;
}

export interface AiAnalyzeBacktestRequest {
  snapshot: BacktestSnapshot;
  metrics: BacktestMetrics;
  dataGapsCount: number;
  riskRejectionsCount: number;
  userQuestion?: string;
}

export interface AiDraftCodeRequest {
  prompt: string;
  symbol?: string;
  timeframe?: string;
}
