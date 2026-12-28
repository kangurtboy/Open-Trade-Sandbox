import cors from '@fastify/cors';
import type { MarketId } from '@ots/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { loadConfig, type ServerConfig } from '../config/env.js';
import { createAiResearchProvider } from '../modules/ai-assistant/provider.js';
import { registerAiAssistantRoutes } from '../modules/ai-assistant/routes.js';
import { registerBacktestRoutes } from '../modules/backtesting/routes.js';
import { registerSecurityRoutes } from '../modules/exchange-accounts/routes.js';
import { SecurityAndAccountsService } from '../modules/exchange-accounts/service.js';
import { registerMarketDataRoutes } from '../modules/market-data/routes.js';
import { MarketDataService } from '../modules/market-data/service.js';
import { registerPaperTradingRoutes } from '../modules/paper-trading/routes.js';
import { PaperTradingService } from '../modules/paper-trading/service.js';
import { StrategyRegistry } from '../modules/strategy-catalog/registry.js';
import { registerStrategyRoutes } from '../modules/strategy-catalog/routes.js';
import { registerStrategyLabRoutes } from '../modules/strategy-lab/routes.js';
import { createDefaultProviders } from '../providers/market-data/registry.js';
import type { MarketDataProvider } from '../providers/market-data/types.js';
import { AppError } from '../shared/errors.js';

export interface CreateAppOptions {
  config?: ServerConfig;
  providers?: Map<MarketId, MarketDataProvider>;
  fetchImpl?: typeof fetch;
  logger?: boolean;
}

export async function createApp(options: CreateAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const app = Fastify({
    logger: options.logger ?? true,
  });

  await app.register(cors, {
    origin: config.corsOrigin,
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send(error.toResponse());
    }

    app.log.error(error);
    const internal = new AppError('INTERNAL_ERROR', 'Unexpected server error');
    return reply.status(internal.statusCode).send(internal.toResponse());
  });

  const providers = options.providers ?? createDefaultProviders(config, options.fetchImpl);
  const marketDataService = new MarketDataService(providers, config.symbolsCacheTtlMs);
  const strategyRegistry = new StrategyRegistry();
  const paperTradingService = new PaperTradingService(strategyRegistry, marketDataService);
  const securityService = new SecurityAndAccountsService(
    process.env.OTS_VAULT_MASTER_KEY,
    options.fetchImpl,
  );
  paperTradingService.setKillSwitchCheck(() => securityService.isKillSwitchEngaged());
  securityService.setKillSwitchHandler(async () => {
    await paperTradingService.stopSession('CLOSE_POSITIONS');
  });
  const aiResearchProvider = createAiResearchProvider();

  app.addHook('onClose', async () => {
    paperTradingService.dispose();
  });

  registerMarketDataRoutes(app, marketDataService);
  registerStrategyRoutes(app, strategyRegistry, marketDataService);
  registerStrategyLabRoutes(app, strategyRegistry, marketDataService);
  registerBacktestRoutes(app, strategyRegistry, marketDataService);
  registerPaperTradingRoutes(app, paperTradingService);
  registerAiAssistantRoutes(app, strategyRegistry, aiResearchProvider);
  registerSecurityRoutes(app, securityService);

  return app;
}
