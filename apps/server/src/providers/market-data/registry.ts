import type { MarketId } from '@ots/shared';
import type { ServerConfig } from '../../config/env.js';
import { BinanceFuturesProvider } from './binanceFuturesProvider.js';
import { BybitFuturesProvider } from './bybitFuturesProvider.js';
import type { MarketDataProvider } from './types.js';

export function createDefaultProviders(
  config: ServerConfig,
  fetchImpl?: typeof fetch,
): Map<MarketId, MarketDataProvider> {
  const providers = new Map<MarketId, MarketDataProvider>();

  providers.set(
    'binance-futures',
    new BinanceFuturesProvider({
      baseUrl: config.binanceFuturesBaseUrl,
      timeoutMs: config.upstreamTimeoutMs,
      fetchImpl,
    }),
  );

  providers.set(
    'bybit-futures',
    new BybitFuturesProvider({
      baseUrl: config.bybitFuturesBaseUrl,
      timeoutMs: config.upstreamTimeoutMs,
      fetchImpl,
    }),
  );

  return providers;
}
