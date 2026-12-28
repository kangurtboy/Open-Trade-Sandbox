import {
  MARKET_IDS,
  TIMEFRAMES,
  type Candle,
  type CustomStrategyRecord,
  type StrategyDefinitionMeta,
  type StrategyLabListResponse,
  type StrategyLabSaveResponse,
  type StrategyLabTestResponse,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import { JsonFileStore } from '../../shared/stateStore.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import type { StrategyImplementation } from '../strategy-catalog/types.js';
import {
  evaluateCustomStrategyInSandbox,
  validateCustomStrategyCodeStatic,
} from './sandbox.js';
import { STRATEGY_LAB_TEMPLATES } from './templates.js';

const testRequestSchema = z.object({
  code: z.string().min(1).max(16_000),
  market: z.enum(MARKET_IDS),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
  timeframe: z.enum(TIMEFRAMES),
  limit: z.coerce.number().int().min(50).max(500).default(200),
});

const saveRequestSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^custom-[a-z0-9-]+$/)
    .optional(),
  name: z.string().trim().min(2).max(60),
  summary: z.string().trim().min(2).max(240),
  code: z.string().min(1).max(16_000),
});

function createCustomStrategyImpl(record: CustomStrategyRecord): StrategyImplementation {
  const meta: StrategyDefinitionMeta = {
    id: record.id,
    version: record.version,
    name: record.name,
    category: 'trend',
    summary: record.summary,
    logicDescription:
      'Пользовательская стратегия из Strategy Lab. Исполняется строго по закрытым свечам в изолированной песочнице без доступа к сети и будущим данным.',
    riskProfile: {
      level: 'medium',
      notes: [
        'Пользовательский алгоритм: перед запуском в DEMO обязательно проверьте результаты в бэктесте.',
        'Все сигналы проходят через канонический Risk Manager.',
      ],
    },
    supportedMarketTypes: ['futures'],
    supportedTimeframes: [...TIMEFRAMES],
    minWarmupCandles: 20,
    paramsSchema: [],
    presets: [],
  };

  return {
    meta,
    validateParams: () => ({ valid: true, errors: [], normalizedParams: {} }),
    evaluate: (candles: readonly Candle[]) => {
      const res = evaluateCustomStrategyInSandbox({
        strategyId: record.id,
        strategyVersion: record.version,
        code: record.code,
        candles,
      });
      if (!res.valid) {
        throw new AppError(
          'BAD_REQUEST',
          `Ошибка исполнения пользовательской стратегии "${record.name}": ${res.errors.join('; ')}`,
        );
      }
      return {
        intents: res.intents,
        overlays: res.overlays,
        priceLines: [],
      };
    },
  };
}

export function registerStrategyLabRoutes(
  app: FastifyInstance,
  registry: StrategyRegistry,
  marketDataService: MarketDataService,
  dataDir?: string | null,
): void {
  const store = new JsonFileStore<{ strategies: CustomStrategyRecord[]; seq: number }>(
    dataDir,
    'strategy-lab.json',
  );
  const customStore = new Map<string, CustomStrategyRecord>();
  let seq = 0;

  // Hydrate persisted custom strategies on server boot
  const saved = store.load();
  if (saved && Array.isArray(saved.strategies)) {
    seq = typeof saved.seq === 'number' ? saved.seq : saved.strategies.length;
    for (const rec of saved.strategies) {
      customStore.set(rec.id, rec);
      try {
        registry.registerCustom(createCustomStrategyImpl(rec));
      } catch {
        // Skip invalid/conflicting entry
      }
    }
  }

  const persist = () => {
    store.save({ strategies: Array.from(customStore.values()), seq });
  };

  app.get('/api/v1/strategy-lab/list', async (): Promise<StrategyLabListResponse> => {
    return {
      templates: [...STRATEGY_LAB_TEMPLATES],
      customStrategies: Array.from(customStore.values()),
    };
  });

  app.post('/api/v1/strategy-lab/test', async (request): Promise<StrategyLabTestResponse> => {
    const parsed = testRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid Strategy Lab test payload', parsed.error.flatten());
    }

    const { code, market, symbol, timeframe, limit } = parsed.data;
    const staticCheck = validateCustomStrategyCodeStatic(code);
    if (!staticCheck.valid) {
      return {
        valid: false,
        errors: staticCheck.errors,
        executionMs: 0,
        candlesEvaluated: 0,
        deterministicVerified: false,
        intents: [],
        overlays: [],
      };
    }

    const candlesRes = await marketDataService.getCandles({ market, symbol, timeframe, limit });

    // Run twice to verify 100% determinism
    const run1 = evaluateCustomStrategyInSandbox({
      strategyId: 'lab-preview',
      strategyVersion: '0.1.0',
      code,
      candles: candlesRes.candles,
    });

    if (!run1.valid) {
      return {
        ...run1,
        deterministicVerified: false,
      };
    }

    const run2 = evaluateCustomStrategyInSandbox({
      strategyId: 'lab-preview',
      strategyVersion: '0.1.0',
      code,
      candles: candlesRes.candles,
    });

    const deterministicVerified =
      run2.valid && JSON.stringify(run1.intents) === JSON.stringify(run2.intents);

    return {
      ...run1,
      deterministicVerified,
    };
  });

  app.post('/api/v1/strategy-lab/save', async (request): Promise<StrategyLabSaveResponse> => {
    const parsed = saveRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid custom strategy payload', parsed.error.flatten());
    }

    const { id, name, summary, code } = parsed.data;
    const staticCheck = validateCustomStrategyCodeStatic(code);
    if (!staticCheck.valid) {
      throw new AppError('BAD_REQUEST', staticCheck.errors.join('; '));
    }

    const now = new Date().toISOString();
    const existing = id ? customStore.get(id) : undefined;
    const strategyId =
      existing?.id ??
      id ??
      `custom-${++seq}-${name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24) || 'algo'}`;

    const record: CustomStrategyRecord = {
      id: strategyId,
      name,
      summary,
      code,
      version: existing ? `${existing.version.split('.')[0]}.${Number(existing.version.split('.')[1] ?? 0) + 1}.0` : '1.0.0',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    customStore.set(record.id, record);
    registry.registerCustom(createCustomStrategyImpl(record));
    persist();

    return { strategy: record };
  });

  app.delete('/api/v1/strategy-lab/custom/:id', async (request): Promise<{ deleted: boolean }> => {
    const { id } = request.params as { id: string };
    const existed = customStore.delete(id);
    registry.unregisterCustom(id);
    persist();
    return { deleted: existed };
  });
}
