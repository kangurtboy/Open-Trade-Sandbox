import type {
  Candle,
  StrategyDefinitionMeta,
  StrategyIntent,
  StrategyOverlaySeries,
  StrategyPriceLine,
  StrategyValidationResult,
} from '@ots/shared';

export interface StrategyEvaluationOutput {
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
  priceLines?: StrategyPriceLine[];
}

export interface StrategyImplementation {
  readonly meta: StrategyDefinitionMeta;
  validateParams(raw: Record<string, unknown>): StrategyValidationResult;
  evaluate(
    candles: readonly Candle[],
    params: Record<string, number | string | boolean>,
  ): StrategyEvaluationOutput;
}
