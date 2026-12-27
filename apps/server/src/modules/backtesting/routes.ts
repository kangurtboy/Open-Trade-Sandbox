import {
  MARKET_IDS,
  TIMEFRAMES,
  type BacktestResponse,
  type FundingRatePoint,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import { runBacktest } from './engine.js';

const backtestRequestSchema = z.object({
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(1000).default(300),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  execution: z.object({
    initialCapital: z.coerce.number().positive().max(10_000_000).default(100),
    positionSizePct: z.coerce.number().min(1).max(100).default(50),
    leverage: z.coerce.number().min(1).max(50).default(5),
    slippageBps: z.coerce.number().min(0).max(200).default(2),
    makerFeeBpsOverride: z.coerce.number().min(0).max(100).optional(),
    takerFeeBpsOverride: z.coerce.number().min(0).max(100).optional(),
    useExchangeFunding: z.boolean().default(true),
    riskLimits: z
      .object({
        maxLeverage: z.coerce.number().min(1).max(50).default(20),
        maxPositionSizePct: z.coerce.number().min(1).max(100).default(100),
        maxDrawdownPct: z.coerce.number().min(5).max(100).default(50),
      })
      .default({ maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 }),
  }),
});

export function registerBacktestRoutes(
  app: FastifyInstance,
  registry: StrategyRegistry,
  marketDataService: MarketDataService,
): void {
  app.post('/api/v1/backtests/run', async (request): Promise<BacktestResponse> => {
    const parsed = backtestRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid backtest payload', parsed.error.flatten());
    }

    const { strategyId, market, symbol, timeframe, limit, params, execution } = parsed.data;
    const strategy = registry.get(strategyId);
    const validation = strategy.validateParams(params);
    if (!validation.valid || !validation.normalizedParams) {
      throw new AppError('BAD_REQUEST', 'Invalid strategy parameters', {
        errors: validation.errors,
      });
    }

    const [candlesRes, specs] = await Promise.all([
      marketDataService.getCandles({ market, symbol, timeframe, limit }),
      marketDataService.getMarketSpecs(market, symbol),
    ]);

    const firstTimeMs =
      candlesRes.candles.length > 0 ? candlesRes.candles[0]!.time * 1000 : undefined;
    const lastTimeMs =
      candlesRes.candles.length > 0
        ? candlesRes.candles[candlesRes.candles.length - 1]!.time * 1000
        : undefined;

    let fundingHistory: FundingRatePoint[] = [];
    let fundingSource = 'Отключён пользователем';

    if (execution.useExchangeFunding) {
      try {
        fundingHistory = await marketDataService.getFundingHistory({
          market,
          symbol: candlesRes.symbol,
          startTimeMs: firstTimeMs,
          endTimeMs: lastTimeMs,
          limit: 500,
        });
        fundingSource =
          fundingHistory.length > 0
            ? `Реальные исторические ставки биржи (${candlesRes.source}, ${candlesRes.symbol})`
            : `Биржа не вернула событий фандинга за выбранный период (${candlesRes.source})`;
      } catch {
        fundingHistory = [];
        fundingSource =
          'Не удалось загрузить историю фандинга с биржи (применено 0% как допущение)';
      }
    }

    return runBacktest({
      strategy,
      params: validation.normalizedParams,
      market: candlesRes.market,
      symbol: candlesRes.symbol,
      timeframe: candlesRes.timeframe,
      candles: candlesRes.candles,
      fundingHistory,
      fundingSource,
      fees: specs.fees,
      symbolRules: {
        tickSize: specs.tickSize,
        stepSize: specs.stepSize,
        minQty: specs.minQty,
        minNotional: specs.minNotional,
      },
      execution,
    });
  });
}
