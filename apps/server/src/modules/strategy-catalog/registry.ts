import type { StrategyDefinitionMeta, StrategyValidationResult } from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import { EmaCrossoverStrategy } from './emaCrossoverStrategy.js';
import { GridTradingStrategy } from './gridTradingStrategy.js';
import { MacdSignalStrategy } from './macdSignalStrategy.js';
import { RsiMeanReversionStrategy } from './rsiMeanReversionStrategy.js';
import type { StrategyImplementation } from './types.js';

export class StrategyRegistry {
  private readonly strategies = new Map<string, StrategyImplementation>();
  private readonly builtInIds = new Set<string>();

  constructor(
    initial: StrategyImplementation[] = [
      new EmaCrossoverStrategy(),
      new RsiMeanReversionStrategy(),
      new MacdSignalStrategy(),
      new GridTradingStrategy(),
    ],
  ) {
    for (const strategy of initial) {
      this.strategies.set(strategy.meta.id, strategy);
      this.builtInIds.add(strategy.meta.id);
    }
  }

  registerCustom(strategy: StrategyImplementation): void {
    if (this.builtInIds.has(strategy.meta.id)) {
      throw new AppError('BAD_REQUEST', `Cannot overwrite built-in strategy "${strategy.meta.id}"`);
    }
    this.strategies.set(strategy.meta.id, strategy);
  }

  unregisterCustom(strategyId: string): boolean {
    if (this.builtInIds.has(strategyId)) {
      throw new AppError('BAD_REQUEST', `Cannot delete built-in strategy "${strategyId}"`);
    }
    return this.strategies.delete(strategyId);
  }

  listMeta(): StrategyDefinitionMeta[] {
    return Array.from(this.strategies.values()).map((s) => s.meta);
  }

  get(strategyId: string): StrategyImplementation {
    const found = this.strategies.get(strategyId);
    if (!found) {
      throw new AppError('BAD_REQUEST', `Unknown strategy "${strategyId}"`);
    }
    return found;
  }

  validate(strategyId: string, params: Record<string, unknown>): StrategyValidationResult {
    return this.get(strategyId).validateParams(params);
  }
}
