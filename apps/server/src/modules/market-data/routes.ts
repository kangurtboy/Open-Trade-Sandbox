import {
  MARKET_IDS,
  TIMEFRAMES,
  type HealthResponse,
  type MarketId,
  type SymbolInfo,
  type Timeframe,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from './service.js';

const marketSchema = z.enum(MARKET_IDS);
const timeframeSchema = z.enum(TIMEFRAMES);

const symbolsQuerySchema = z.object({
  market: z.string().default('binance-futures'),
  search: z.string().trim().max(40).optional(),
  refresh: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const candlesQuerySchema = z.object({
  market: z.string().default('binance-futures'),
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
  timeframe: z.string().default('1h'),
  limit: z.coerce.number().int().min(1).max(1000).default(300),
  startTime: z.coerce.number().int().positive().optional(),
  endTime: z.coerce.number().int().positive().optional(),
  cacheOnly: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const candleItemSchema = z.object({
  time: z.number().int().positive(),
  open: z.number().positive(),
  high: z.number().positive(),
  low: z.number().positive(),
  close: z.number().positive(),
  volume: z.number().nonnegative(),
});

const ingestCandlesSchema = z.object({
  market: marketSchema,
  symbol: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/),
  timeframe: timeframeSchema,
  candles: z.array(candleItemSchema).min(1).max(1000),
  source: z.string().trim().max(80).optional(),
});

const symbolItemSchema = z.object({
  market: marketSchema,
  symbol: z.string().trim().min(2).max(40),
  baseAsset: z.string().trim().min(1).max(30),
  quoteAsset: z.string().trim().min(1).max(20),
  status: z.enum(['TRADING', 'INACTIVE']),
  pricePrecision: z.number().int().min(0).max(12),
  quantityPrecision: z.number().int().min(0).max(12),
  tickSize: z.number().positive(),
  stepSize: z.number().positive(),
  minQty: z.number().positive(),
  minNotional: z.number().positive().optional(),
  lastPrice: z.number().nonnegative().optional(),
  priceChangePercent24h: z.number().optional(),
  volume24h: z.number().nonnegative().optional(),
});

const ingestSymbolsSchema = z.object({
  market: marketSchema,
  symbols: z.array(symbolItemSchema).min(1).max(2500),
});

function parseMarket(raw: string): MarketId {
  const result = marketSchema.safeParse(raw);
  if (!result.success) {
    throw new AppError(
      'UNSUPPORTED_MARKET',
      `Unsupported market "${raw}". Supported markets: ${MARKET_IDS.join(', ')}`,
    );
  }
  return result.data;
}

function parseTimeframe(raw: string): Timeframe {
  const result = timeframeSchema.safeParse(raw);
  if (!result.success) {
    throw new AppError(
      'BAD_REQUEST',
      `Unsupported timeframe "${raw}". Supported timeframes: ${TIMEFRAMES.join(', ')}`,
    );
  }
  return result.data;
}

export function registerMarketDataRoutes(
  app: FastifyInstance,
  service: MarketDataService,
): void {
  app.get('/api/v1/health', async (): Promise<HealthResponse> => {
    return {
      status: 'ok',
      service: 'open-trade-sandbox-api',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      markets: service.getSupportedMarketIds(),
    };
  });

  app.get('/api/v1/markets', async () => {
    return service.listMarkets();
  });

  app.get('/api/v1/symbols', async (request) => {
    const parsed = symbolsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid query parameters for /symbols', parsed.error.flatten());
    }

    const market = parseMarket(parsed.data.market);
    const response = await service.getSymbols(market, { forceRefresh: parsed.data.refresh });

    if (parsed.data.search) {
      const q = parsed.data.search.toUpperCase();
      return {
        ...response,
        symbols: response.symbols.filter(
          (s) =>
            s.symbol.includes(q) ||
            s.baseAsset.toUpperCase().includes(q) ||
            s.quoteAsset.toUpperCase().includes(q),
        ),
      };
    }

    return response;
  });

  app.post('/api/v1/symbols/ingest', async (request) => {
    const parsed = ingestSymbolsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid symbols ingest payload', parsed.error.flatten());
    }
    return service.ingestSymbols(parsed.data.market, parsed.data.symbols as SymbolInfo[]);
  });

  app.get('/api/v1/candles', async (request) => {
    const parsed = candlesQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid query parameters for /candles', parsed.error.flatten());
    }

    const market = parseMarket(parsed.data.market);
    const timeframe = parseTimeframe(parsed.data.timeframe);

    if (
      parsed.data.startTime !== undefined &&
      parsed.data.endTime !== undefined &&
      parsed.data.startTime >= parsed.data.endTime
    ) {
      throw new AppError('BAD_REQUEST', 'startTime must be less than endTime');
    }

    return service.getCandles({
      market,
      symbol: parsed.data.symbol,
      timeframe,
      limit: parsed.data.limit,
      startTimeMs: parsed.data.startTime,
      endTimeMs: parsed.data.endTime,
      cacheOnly: parsed.data.cacheOnly,
    });
  });

  app.post('/api/v1/candles/ingest', async (request) => {
    const parsed = ingestCandlesSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid candles ingest payload', parsed.error.flatten());
    }
    return service.ingestCandles(parsed.data);
  });

  app.get('/api/v1/market-specs', async (request) => {
    const schema = z.object({
      market: z.string().default('binance-futures'),
      symbol: z
        .string()
        .trim()
        .min(3)
        .max(30)
        .regex(/^[A-Za-z0-9_-]+$/, 'Invalid symbol format'),
    });
    const parsed = schema.safeParse(request.query);
    if (!parsed.success) {
      throw new AppError(
        'BAD_REQUEST',
        'Invalid query parameters for /market-specs',
        parsed.error.flatten(),
      );
    }

    const market = parseMarket(parsed.data.market);
    return service.getMarketSpecs(market, parsed.data.symbol);
  });
}
