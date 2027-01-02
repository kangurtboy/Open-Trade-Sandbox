import {
  MARKET_IDS,
  TIMEFRAMES,
  type BacktestCompareResponse,
  type BacktestCompareRow,
  type BacktestResponse,
  type FundingRatePoint,
  type MarketId,
  type ParameterSweepResponse,
  type ParameterSweepRow,
  type Timeframe,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import type { BatchBacktestService } from './batchService.js';
import { runBacktest } from './engine.js';

const executionSchema = z.object({
  initialCapital: z.coerce.number().positive().max(10_000_000).default(100),
  positionSizePct: z.coerce.number().min(1).max(100).default(50),
  leverage: z.coerce.number().min(1).max(50).default(5),
  slippageBps: z.coerce.number().min(0).max(200).default(2),
  executionDelayCandles: z.coerce.number().int().min(0).max(5).default(0),
  stopLossPct: z.coerce.number().min(0).max(50).optional(),
  takeProfitPct: z.coerce.number().min(0).max(200).optional(),
  trailingStopPct: z.coerce.number().min(0).max(50).optional(),
  trailingActivationPct: z.coerce.number().min(0).max(200).optional(),
  riskPerTradePct: z.coerce.number().min(0).max(25).optional(),
  atrSlMultiplier: z.coerce.number().min(0).max(20).optional(),
  atrTpMultiplier: z.coerce.number().min(0).max(40).optional(),
  cooldownBarsAfterSl: z.coerce.number().int().min(0).max(100).optional(),
  holdUntilSlTp: z.boolean().optional(),
  excludeFormingCandle: z.boolean().default(true),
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
});

const symbolSchema = z
  .string()
  .trim()
  .min(3)
  .max(30)
  .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format');

const backtestRequestSchema = z.object({
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: symbolSchema,
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(5000).default(300),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  execution: executionSchema,
});

const compareRequestSchema = z.object({
  market: z.enum(MARKET_IDS),
  symbol: symbolSchema,
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(5000).default(300),
  execution: executionSchema,
  strategies: z
    .array(
      z.object({
        strategyId: z.string().min(1),
        label: z.string().max(80).optional(),
        params: z.record(z.union([z.number(), z.string(), z.boolean()])).optional(),
      }),
    )
    .max(12)
    .optional(),
});

const sweepRequestSchema = z.object({
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: symbolSchema,
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(5000).default(300),
  baseParams: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  paramKey: z.string().min(1),
  values: z.array(z.coerce.number().finite()).min(2).max(20),
  execution: executionSchema,
});

const batchRequestSchema = z.object({
  mode: z.enum(['selected', 'random']),
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(5000).default(300),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  execution: executionSchema,
  symbols: z.array(symbolSchema).max(100).optional(),
  randomCount: z.coerce.number().int().min(2).max(100).optional(),
});

async function loadBacktestDataset(
  marketDataService: MarketDataService,
  params: {
    market: MarketId;
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    useExchangeFunding: boolean;
  },
) {
  const [candlesRes, specs] = await Promise.all([
    marketDataService.getCandles({
      market: params.market,
      symbol: params.symbol,
      timeframe: params.timeframe,
      limit: params.limit,
    }),
    marketDataService.getMarketSpecs(params.market, params.symbol),
  ]);

  const firstTimeMs =
    candlesRes.candles.length > 0 ? candlesRes.candles[0]!.time * 1000 : undefined;
  const lastTimeMs =
    candlesRes.candles.length > 0
      ? candlesRes.candles[candlesRes.candles.length - 1]!.time * 1000
      : undefined;

  let fundingHistory: FundingRatePoint[] = [];
  let fundingSource = 'Отключён пользователем';

  if (params.useExchangeFunding) {
    try {
      fundingHistory = await marketDataService.getFundingHistory({
        market: params.market,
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

  return { candlesRes, specs, fundingHistory, fundingSource };
}

export function registerBacktestRoutes(
  app: FastifyInstance,
  registry: StrategyRegistry,
  marketDataService: MarketDataService,
  batchService?: BatchBacktestService,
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

    const { candlesRes, specs, fundingHistory, fundingSource } = await loadBacktestDataset(
      marketDataService,
      {
        market,
        symbol,
        timeframe,
        limit,
        useExchangeFunding: execution.useExchangeFunding,
      },
    );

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

  app.post('/api/v1/backtests/compare', async (request): Promise<BacktestCompareResponse> => {
    const parsed = compareRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid compare payload', parsed.error.flatten());
    }

    const { market, symbol, timeframe, limit, execution, strategies } = parsed.data;
    const { candlesRes, specs, fundingHistory, fundingSource } = await loadBacktestDataset(
      marketDataService,
      {
        market,
        symbol,
        timeframe,
        limit,
        useExchangeFunding: execution.useExchangeFunding,
      },
    );

    const targets =
      strategies && strategies.length > 0
        ? strategies
        : registry.listMeta().map((meta) => ({
            strategyId: meta.id,
            label: meta.name,
            params: Object.fromEntries(meta.paramsSchema.map((p) => [p.key, p.defaultValue])),
          }));

    const results: BacktestCompareRow[] = [];

    for (const target of targets) {
      const strategy = registry.get(target.strategyId);
      const defaults = Object.fromEntries(
        strategy.meta.paramsSchema.map((p) => [p.key, p.defaultValue]),
      );
      const merged = { ...defaults, ...(target.params ?? {}) };
      const validation = strategy.validateParams(merged);
      if (!validation.valid || !validation.normalizedParams) {
        continue;
      }

      const bt = runBacktest({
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

      results.push({
        strategyId: strategy.meta.id,
        strategyName: strategy.meta.name,
        strategyVersion: strategy.meta.version,
        label: target.label ?? strategy.meta.name,
        params: validation.normalizedParams,
        metrics: bt.metrics,
        riskRejectionsCount: bt.riskRejections.length,
      });
    }

    results.sort((a, b) => b.metrics.netPnl - a.metrics.netPnl);

    return {
      market: candlesRes.market,
      symbol: candlesRes.symbol,
      timeframe: candlesRes.timeframe,
      candlesCount: candlesRes.candles.length,
      fundingSource,
      results,
      runAt: new Date().toISOString(),
    };
  });

  app.post('/api/v1/backtests/sweep', async (request): Promise<ParameterSweepResponse> => {
    const parsed = sweepRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid sweep payload', parsed.error.flatten());
    }

    const { strategyId, market, symbol, timeframe, limit, baseParams, paramKey, values, execution } =
      parsed.data;
    const strategy = registry.get(strategyId);
    const paramSchema = strategy.meta.paramsSchema.find((p) => p.key === paramKey);
    if (!paramSchema || paramSchema.type !== 'number') {
      throw new AppError(
        'BAD_REQUEST',
        `Parameter "${paramKey}" is not a sweepable numeric parameter for ${strategy.meta.name}`,
      );
    }

    const { candlesRes, specs, fundingHistory, fundingSource } = await loadBacktestDataset(
      marketDataService,
      {
        market,
        symbol,
        timeframe,
        limit,
        useExchangeFunding: execution.useExchangeFunding,
      },
    );

    const defaults = Object.fromEntries(
      strategy.meta.paramsSchema.map((p) => [p.key, p.defaultValue]),
    );
    const uniqueValues = Array.from(new Set(values));
    const results: ParameterSweepRow[] = [];

    for (const val of uniqueValues) {
      const candidateParams = { ...defaults, ...baseParams, [paramKey]: val };
      const validation = strategy.validateParams(candidateParams);
      if (!validation.valid || !validation.normalizedParams) {
        continue;
      }

      const bt = runBacktest({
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

      results.push({
        paramKey,
        paramValue: val,
        params: validation.normalizedParams,
        metrics: bt.metrics,
        riskRejectionsCount: bt.riskRejections.length,
      });
    }

    results.sort((a, b) => b.metrics.netPnl - a.metrics.netPnl);

    return {
      strategyId: strategy.meta.id,
      strategyName: strategy.meta.name,
      market: candlesRes.market,
      symbol: candlesRes.symbol,
      timeframe: candlesRes.timeframe,
      candlesCount: candlesRes.candles.length,
      paramKey,
      results,
      runAt: new Date().toISOString(),
    };
  });

  if (batchService) {
    app.post('/api/v1/backtests/batch/start', async (request) => {
      const parsed = batchRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError('BAD_REQUEST', 'Некорректные параметры пакетного бэктеста', parsed.error.flatten());
      }
      return batchService.startBatch(parsed.data);
    });

    app.get<{ Params: { id: string } }>('/api/v1/backtests/batch/:id', async (request) => {
      return batchService.getJob(request.params.id);
    });

    app.post<{ Params: { id: string } }>('/api/v1/backtests/batch/:id/cancel', async (request) => {
      return batchService.cancelJob(request.params.id);
    });

    app.post<{ Params: { id: string } }>(
      '/api/v1/backtests/batch/:id/retry-failed',
      async (request) => {
        return batchService.retryFailed(request.params.id);
      },
    );

    app.get<{ Params: { id: string; symbol: string } }>(
      '/api/v1/backtests/batch/:id/coin/:symbol',
      async (request) => {
        return batchService.getCoinDetail(request.params.id, request.params.symbol);
      },
    );

    app.get<{ Params: { id: string } }>('/api/v1/backtests/batch/:id/ai-export', async (request) => {
      return batchService.buildAiExport(request.params.id);
    });
  }
}
