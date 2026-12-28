import {
  MARKET_IDS,
  TIMEFRAMES,
  type AutonomousRunnerJob,
  type RunnerStatusResponse,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { AutonomousRunnerService } from './service.js';

const startJobSchema = z.object({
  mode: z.enum(['DEMO', 'LIVE']).default('DEMO'),
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/),
  timeframe: z.enum(TIMEFRAMES),
  params: z.record(z.union([z.number(), z.string(), z.boolean()])).default({}),
  execution: z.object({
    initialCapital: z.coerce.number().positive().default(100),
    positionSizePct: z.coerce.number().min(1).max(100).default(50),
    leverage: z.coerce.number().min(1).max(50).default(5),
    slippageBps: z.coerce.number().min(0).max(200).default(2),
    useExchangeFunding: z.boolean().default(true),
    riskLimits: z
      .object({
        maxLeverage: z.coerce.number().min(1).max(50).default(20),
        maxPositionSizePct: z.coerce.number().min(1).max(100).default(100),
        maxDrawdownPct: z.coerce.number().min(5).max(100).default(50),
      })
      .default({ maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 }),
  }),
  connectionId: z.string().optional(),
});

export function registerRunnerRoutes(
  app: FastifyInstance,
  runnerService: AutonomousRunnerService,
): void {
  app.get('/api/v1/runner/status', async (): Promise<RunnerStatusResponse> => {
    return runnerService.getStatus();
  });

  app.post('/api/v1/runner/jobs/start', async (request): Promise<{ job: AutonomousRunnerJob }> => {
    const parsed = startJobSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid autonomous runner job payload', parsed.error.flatten());
    }
    return { job: runnerService.startJob(parsed.data) };
  });

  app.post('/api/v1/runner/jobs/:id/stop', async (request): Promise<{ job: AutonomousRunnerJob }> => {
    const { id } = request.params as { id: string };
    return { job: runnerService.stopJob(id) };
  });

  app.post('/api/v1/runner/reconcile', async (): Promise<RunnerStatusResponse> => {
    return runnerService.reconcile();
  });
}
