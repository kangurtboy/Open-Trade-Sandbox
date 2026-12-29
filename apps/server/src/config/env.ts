export interface ServerConfig {
  port: number;
  host: string;
  corsOrigin: string | boolean;
  upstreamTimeoutMs: number;
  symbolsCacheTtlMs: number;
  binanceFuturesBaseUrl: string;
  bybitFuturesBaseUrl: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    port: parsePositiveInt(env.PORT, 3001),
    host: env.HOST ?? '0.0.0.0',
    corsOrigin: env.CORS_ORIGIN ?? true,
    upstreamTimeoutMs: parsePositiveInt(env.UPSTREAM_TIMEOUT_MS, 15000),
    symbolsCacheTtlMs: parsePositiveInt(env.SYMBOLS_CACHE_TTL_MS, 5 * 60_000),
    binanceFuturesBaseUrl: env.BINANCE_FUTURES_BASE_URL ?? 'https://fapi.binance.com',
    bybitFuturesBaseUrl: env.BYBIT_FUTURES_BASE_URL ?? 'https://api.bytick.com',
  };
}
