import {
  MARKET_IDS,
  TIMEFRAMES,
  type StrategiesListResponse,
  type StrategyEvaluateResponse,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from './registry.js';

const validateBodySchema = z.object({
  strategyId: z.string().min(1),
  params: z.record(z.unknown()).default({}),
});

const evaluateBodySchema = z.object({
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(20).max(1000).default(300),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
});

export function registerStrategyRoutes(
  app: FastifyInstance,
  registry: StrategyRegistry,
  marketDataService: MarketDataService,
): void {
  app.get('/api/v1/strategies', async (): Promise<StrategiesListResponse> => {
    return {
      strategies: registry.listMeta(),
    };
  });

  app.post('/api/v1/strategies/validate', async (request) => {
    const parsed = validateBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid validation payload', parsed.error.flatten());
    }

    return registry.validate(parsed.data.strategyId, parsed.data.params);
  });

  app.post('/api/v1/strategies/evaluate', async (request): Promise<StrategyEvaluateResponse> => {
    const parsed = evaluateBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid evaluate payload', parsed.error.flatten());
    }

    const strategy = registry.get(parsed.data.strategyId);
    const validation = strategy.validateParams(parsed.data.params);
    if (!validation.valid || !validation.normalizedParams) {
      throw new AppError('BAD_REQUEST', 'Invalid strategy parameters', {
        errors: validation.errors,
      });
    }

    const candlesRes = await marketDataService.getCandles({
      market: parsed.data.market,
      symbol: parsed.data.symbol,
      timeframe: parsed.data.timeframe,
      limit: parsed.data.limit,
    });

    const output = strategy.evaluate(candlesRes.candles, validation.normalizedParams);

    return {
      strategyId: strategy.meta.id,
      strategyVersion: strategy.meta.version,
      market: candlesRes.market,
      symbol: candlesRes.symbol,
      timeframe: candlesRes.timeframe,
      params: validation.normalizedParams,
      candlesEvaluated: candlesRes.candles.length,
      intents: output.intents,
      overlays: output.overlays,
      priceLines: output.priceLines ?? [],
      evaluatedAt: new Date().toISOString(),
    };
  });
}
