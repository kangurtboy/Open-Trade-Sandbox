import { MARKET_IDS, TIMEFRAMES, type ResearchCampaignConfig } from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { ResearchLabService } from './service.js';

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

const campaignConfigSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  strategyId: z.string().min(1),
  market: z.enum(MARKET_IDS),
  symbols: z
    .array(
      z
        .string()
        .trim()
        .min(3)
        .max(30)
        .regex(/^[A-Za-z0-9_-]+$/),
    )
    .min(1)
    .max(20),
  timeframes: z.array(z.enum(TIMEFRAMES)).min(1).max(6),
  candleLimit: z.coerce.number().int().min(50).max(5000).default(500),
  parameterGrid: z
    .record(z.array(z.union([z.number(), z.string(), z.boolean()])).max(30))
    .default({}),
  execution: executionSchema,
  maxRetries: z.coerce.number().int().min(0).max(3).default(1),
});

const createCampaignBodySchema = campaignConfigSchema.extend({
  autoStart: z.boolean().default(true),
});

export function registerResearchLabRoutes(
  app: FastifyInstance,
  researchService: ResearchLabService,
): void {
  app.get('/api/v1/research/dashboard', async () => {
    return researchService.getDashboard();
  });

  app.post('/api/v1/research/campaigns/validate', async (request) => {
    const parsed = campaignConfigSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid campaign configuration', parsed.error.flatten());
    }
    return researchService.validateCampaignConfig(parsed.data as ResearchCampaignConfig);
  });

  app.post('/api/v1/research/campaigns', async (request) => {
    const parsed = createCampaignBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid create-campaign payload', parsed.error.flatten());
    }
    const { autoStart, ...config } = parsed.data;
    const manifest = researchService.createCampaign(config as ResearchCampaignConfig);
    if (autoStart) {
      return researchService.startOrResumeCampaign(manifest.id);
    }
    return manifest;
  });

  app.get('/api/v1/research/campaigns/:id', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.getCampaign(id);
  });

  app.post('/api/v1/research/campaigns/:id/start', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.startOrResumeCampaign(id);
  });

  app.post('/api/v1/research/campaigns/:id/cancel', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.cancelCampaign(id);
  });

  app.delete('/api/v1/research/campaigns/:id', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.deleteCampaign(id);
  });

  app.get('/api/v1/research/campaigns/:id/experiments/:expId', async (request) => {
    const { id, expId } = request.params as { id: string; expId: string };
    return researchService.getExperimentDetail(id, expId);
  });

  app.post('/api/v1/research/campaigns/:id/analyze', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.analyzeCampaign(id);
  });

  app.get('/api/v1/research/campaigns/:id/ai-report', async (request) => {
    const { id } = request.params as { id: string };
    return researchService.getCampaignAiReport(id);
  });
}
