import type { AiAssistantResponse, AiProviderStatus } from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import type { AiResearchProvider } from './provider.js';

const explainSchema = z.object({
  strategyId: z.string().min(1),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  userQuestion: z.string().max(400).optional(),
});

const analyzeBacktestSchema = z.object({
  snapshot: z.object({
    strategyId: z.string(),
    strategyVersion: z.string(),
    market: z.enum(['binance-futures', 'bybit-futures']),
    symbol: z.string(),
    timeframe: z.enum(['1m', '5m', '15m', '1h', '4h', '1d']),
    params: z.record(z.union([z.number(), z.string(), z.boolean()])),
    executionModelVersion: z.string(),
    fillRule: z.literal('next-candle-open'),
    fees: z.object({
      makerFeeBps: z.number(),
      takerFeeBps: z.number(),
      source: z.string(),
      isPublicBaseTier: z.boolean(),
    }),
    fundingSource: z.string(),
    fundingEventsUsed: z.number(),
    slippageBps: z.number(),
    leverage: z.number(),
    positionSizePct: z.number(),
    tickSize: z.number(),
    stepSize: z.number(),
    minQty: z.number(),
    minNotional: z.number().optional(),
    candlesCount: z.number(),
    fromTime: z.number().nullable(),
    toTime: z.number().nullable(),
    runAt: z.string(),
  }),
  metrics: z.object({
    initialCapital: z.number(),
    finalEquity: z.number(),
    grossPnl: z.number(),
    grossProfit: z.number().default(0),
    grossLoss: z.number().default(0),
    netPnl: z.number(),
    netPnlPct: z.number(),
    totalFees: z.number(),
    totalFunding: z.number(),
    maxDrawdown: z.number(),
    maxDrawdownPct: z.number(),
    recoveryFactor: z.number().nullable().default(0),
    totalTrades: z.number(),
    winningTrades: z.number(),
    losingTrades: z.number(),
    breakEvenTrades: z.number().default(0),
    winRatePct: z.number(),
    profitFactor: z.number().nullable(),
    expectancy: z.number().default(0),
    avgWin: z.number().default(0),
    avgLoss: z.number().default(0),
    maxConsecutiveWins: z.number().default(0),
    maxConsecutiveLosses: z.number().default(0),
    sharpeRatio: z.number().nullable().default(null),
    sortinoRatio: z.number().nullable().default(null),
    liquidationsCount: z.number().default(0),
    buyAndHoldReturnPct: z.number().default(0),
  }),
  dataGapsCount: z.number().int().min(0).default(0),
  riskRejectionsCount: z.number().int().min(0).default(0),
  userQuestion: z.string().max(400).optional(),
});

const draftCodeSchema = z.object({
  prompt: z.string().trim().min(3).max(500),
  symbol: z.string().max(30).optional(),
  timeframe: z.string().max(10).optional(),
});

export function registerAiAssistantRoutes(
  app: FastifyInstance,
  registry: StrategyRegistry,
  aiProvider: AiResearchProvider,
): void {
  app.get('/api/v1/ai/status', async (): Promise<AiProviderStatus> => {
    return aiProvider.status;
  });

  app.post('/api/v1/ai/explain-strategy', async (request): Promise<AiAssistantResponse> => {
    const parsed = explainSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid explain-strategy payload', parsed.error.flatten());
    }
    const strategy = registry.get(parsed.data.strategyId);
    return aiProvider.explainStrategy(
      strategy.meta,
      parsed.data.params,
      parsed.data.userQuestion,
    );
  });

  app.post('/api/v1/ai/analyze-backtest', async (request): Promise<AiAssistantResponse> => {
    const parsed = analyzeBacktestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid analyze-backtest payload', parsed.error.flatten());
    }
    return aiProvider.analyzeBacktest(parsed.data);
  });

  app.post('/api/v1/ai/draft-code', async (request): Promise<AiAssistantResponse> => {
    const parsed = draftCodeSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid draft-code payload', parsed.error.flatten());
    }
    return aiProvider.draftStrategyCode(parsed.data);
  });
}
