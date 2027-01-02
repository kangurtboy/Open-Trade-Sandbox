import {
  MARKET_IDS,
  TIMEFRAMES,
  type PaperStateResponse,
  type PaperTickResponse,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { PaperTradingService } from './service.js';

const startSessionSchema = z.object({
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
  timeframe: z.enum(TIMEFRAMES),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  execution: z.object({
    initialCapital: z.coerce.number().positive().max(10_000_000).default(100),
    positionSizePct: z.coerce.number().min(1).max(100).default(50),
    leverage: z.coerce.number().min(1).max(50).default(5),
    slippageBps: z.coerce.number().min(0).max(200).default(2),
    stopLossPct: z.coerce.number().min(0).max(50).optional(),
    takeProfitPct: z.coerce.number().min(0).max(200).optional(),
    trailingStopPct: z.coerce.number().min(0).max(50).optional(),
    trailingActivationPct: z.coerce.number().min(0).max(200).optional(),
    holdUntilSlTp: z.boolean().optional(),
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
  stopBehavior: z.enum(['CLOSE_POSITIONS', 'KEEP_POSITIONS']).default('CLOSE_POSITIONS'),
  resetAccount: z.boolean().optional(),
});

const stopSessionSchema = z
  .object({
    stopBehavior: z.enum(['CLOSE_POSITIONS', 'KEEP_POSITIONS']).optional(),
  })
  .optional();

const closePositionSchema = z.object({
  symbol: z.string().trim().min(3).max(30),
});

const resetAccountSchema = z
  .object({
    initialCapital: z.coerce.number().positive().max(10_000_000).default(100),
  })
  .optional();

export function registerPaperTradingRoutes(
  app: FastifyInstance,
  paperService: PaperTradingService,
): void {
  app.get('/api/v1/paper/state', async (): Promise<PaperStateResponse> => {
    return paperService.getState();
  });

  app.post('/api/v1/paper/session/start', async (request): Promise<PaperTickResponse> => {
    const parsed = startSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid DEMO session payload', parsed.error.flatten());
    }
    return paperService.startSession(parsed.data);
  });

  app.post('/api/v1/paper/session/pause', async (): Promise<PaperStateResponse> => {
    return paperService.pauseSession();
  });

  app.post('/api/v1/paper/session/resume', async (): Promise<PaperStateResponse> => {
    return paperService.resumeSession();
  });

  app.post('/api/v1/paper/session/stop', async (request): Promise<PaperStateResponse> => {
    const parsed = stopSessionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid stop session payload', parsed.error.flatten());
    }
    return paperService.stopSession(parsed.data?.stopBehavior);
  });

  app.post('/api/v1/paper/session/tick', async (): Promise<PaperTickResponse> => {
    return paperService.tickNow();
  });

  app.post('/api/v1/paper/positions/close', async (request): Promise<PaperStateResponse> => {
    const parsed = closePositionSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid close position payload', parsed.error.flatten());
    }
    return paperService.closePosition(parsed.data.symbol);
  });

  app.post('/api/v1/paper/account/reset', async (request): Promise<PaperStateResponse> => {
    const parsed = resetAccountSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid reset account payload', parsed.error.flatten());
    }
    return paperService.resetAccount(parsed.data?.initialCapital ?? 100);
  });

  app.post('/api/v1/paper/history/clear', async (): Promise<PaperStateResponse> => {
    return paperService.clearHistory();
  });

  app.post('/api/v1/paper/reconcile', async () => {
    return paperService.reconcileWithBacktest();
  });
}
