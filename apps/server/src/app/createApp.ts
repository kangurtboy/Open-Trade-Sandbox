import dns from 'node:dns';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import cors from '@fastify/cors';
import type { MarketId } from '@ots/shared';
import Fastify, { type FastifyInstance } from 'fastify';

// Prefer IPv4 on Windows/ISP networks where IPv6 routes to exchanges hang until timeout
dns.setDefaultResultOrder('ipv4first');
import { loadConfig, type ServerConfig } from '../config/env.js';
import { createAiResearchProvider } from '../modules/ai-assistant/provider.js';
import { registerAiAssistantRoutes } from '../modules/ai-assistant/routes.js';
import { BatchBacktestService } from '../modules/backtesting/batchService.js';
import { registerBacktestRoutes } from '../modules/backtesting/routes.js';
import { registerDiagnosticsRoutes } from '../modules/diagnostics/routes.js';
import { registerSecurityRoutes } from '../modules/exchange-accounts/routes.js';
import { SecurityAndAccountsService } from '../modules/exchange-accounts/service.js';
import { registerRunnerRoutes } from '../modules/live-execution/routes.js';
import { AutonomousRunnerService } from '../modules/live-execution/service.js';
import { registerMarketDataRoutes } from '../modules/market-data/routes.js';
import { MarketDataService } from '../modules/market-data/service.js';
import { registerPaperTradingRoutes } from '../modules/paper-trading/routes.js';
import { PaperTradingService } from '../modules/paper-trading/service.js';
import { registerResearchLabRoutes } from '../modules/research-lab/routes.js';
import { ResearchLabService } from '../modules/research-lab/service.js';
import { StrategyRegistry } from '../modules/strategy-catalog/registry.js';
import { registerStrategyRoutes } from '../modules/strategy-catalog/routes.js';
import { registerStrategyLabRoutes } from '../modules/strategy-lab/routes.js';
import { createDefaultProviders } from '../providers/market-data/registry.js';
import type { MarketDataProvider } from '../providers/market-data/types.js';
import { DiagnosticLogger } from '../shared/diagnosticLogger.js';
import { AppError } from '../shared/errors.js';

export interface CreateAppOptions {
  config?: ServerConfig;
  providers?: Map<MarketId, MarketDataProvider>;
  fetchImpl?: typeof fetch;
  logger?: boolean;
  dataDir?: string | null;
  liveTradingEnabled?: boolean;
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

  const defaultDataDir = existsSync(resolve(process.cwd(), '../../apps/server'))
    ? resolve(process.cwd(), '../../data')
    : resolve(process.cwd(), 'data');

  const resolvedDataDir =
    options.dataDir !== undefined
      ? options.dataDir
      : process.env.VITEST || process.env.NODE_ENV === 'test'
        ? null
        : (process.env.OTS_DATA_DIR ?? defaultDataDir);

  const diagLogger = new DiagnosticLogger(resolvedDataDir);
  const providers = options.providers ?? createDefaultProviders(config, options.fetchImpl);
  const marketDataService = new MarketDataService(
    providers,
    config.symbolsCacheTtlMs,
    resolvedDataDir,
    diagLogger,
  );
  const strategyRegistry = new StrategyRegistry();
  const paperTradingService = new PaperTradingService(
    strategyRegistry,
    marketDataService,
    100,
    resolvedDataDir,
  );
  const securityService = new SecurityAndAccountsService(
    process.env.OTS_VAULT_MASTER_KEY,
    options.fetchImpl,
    resolvedDataDir,
  );
  const runnerService = new AutonomousRunnerService(
    strategyRegistry,
    marketDataService,
    securityService,
    {
      liveTradingEnabled: options.liveTradingEnabled,
      dataDir: resolvedDataDir,
      paperTradingService,
    },
  );
  paperTradingService.setKillSwitchCheck(() => securityService.isKillSwitchEngaged());
  securityService.setKillSwitchHandler(async () => {
    runnerService.haltAllByKillSwitch();
    await paperTradingService.stopSession('CLOSE_POSITIONS');
  });
  const aiResearchProvider = createAiResearchProvider();
  const batchBacktestService = new BatchBacktestService(
    strategyRegistry,
    marketDataService,
    resolvedDataDir,
  );
  const researchLabService = new ResearchLabService(
    strategyRegistry,
    marketDataService,
    resolvedDataDir,
  );

  app.addHook('onClose', async () => {
    paperTradingService.dispose();
    runnerService.dispose();
  });

  registerMarketDataRoutes(app, marketDataService);
  registerStrategyRoutes(app, strategyRegistry, marketDataService);
  registerStrategyLabRoutes(app, strategyRegistry, marketDataService, resolvedDataDir);
  registerBacktestRoutes(app, strategyRegistry, marketDataService, batchBacktestService);
  registerPaperTradingRoutes(app, paperTradingService);
  registerAiAssistantRoutes(app, strategyRegistry, aiResearchProvider);
  registerSecurityRoutes(app, securityService);
  registerRunnerRoutes(app, runnerService);
  registerResearchLabRoutes(app, researchLabService);
  registerDiagnosticsRoutes(app, diagLogger);

  return app;
}
