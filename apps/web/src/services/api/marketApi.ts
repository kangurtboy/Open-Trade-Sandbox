import {
  normalizeCandles,
  type ApiErrorResponse,
  type Candle,
  type CandlesResponse,
  type MarketId,
  type MarketsResponse,
  type SymbolsResponse,
  type Timeframe,
} from '@ots/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const DEFAULT_TIMEOUT_MS = 25_000;

const BYBIT_REST_INTERVAL: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
  }
}

export function reportClientDiagnostic(
  level: 'info' | 'warn' | 'error',
  event: string,
  details?: Record<string, unknown>,
  durationMs?: number,
): void {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return;
  void fetch(`${API_BASE}/api/v1/diagnostics/client-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level, event, durationMs, details }),
  }).catch(() => {});
}

async function requestJson<T>(
  path: string,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => null)) as T | ApiErrorResponse | null;

    if (!response.ok) {
      const apiErr = (data as ApiErrorResponse | null)?.error;
      throw new ApiClientError(
        apiErr?.code ?? 'HTTP_ERROR',
        apiErr?.message ?? `Ошибка сервера (HTTP ${response.status})`,
        response.status,
      );
    }

    if (data === null) {
      throw new ApiClientError('INVALID_RESPONSE', 'Пустой или некорректный ответ сервера', 502);
    }

    return data as T;
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (options?.signal?.aborted) {
        throw error;
      }
      throw new ApiClientError('TIMEOUT', 'Превышено время ожидания ответа от сервера', 504);
    }
    throw new ApiClientError('NETWORK_ERROR', 'Нет связи с сервером рыночных данных', 0);
  } finally {
    window.clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Direct browser public CORS fallback when local Node.js backend cannot reach an exchange
 * (e.g. when browser uses a proxy/VPN extension for Binance while OS/Node does not).
 */
async function fetchCandlesDirectBrowserFallback(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const sym = params.symbol.trim().toUpperCase();
  if (params.market === 'binance-futures') {
    const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=${params.timeframe}&limit=${params.limit}`;
    const res = await fetch(url, { signal: params.signal });
    if (!res.ok) throw new Error(`Direct Binance HTTP ${res.status}`);
    const rows = (await res.json()) as [number, string, string, string, string, string][];
    const candles: Candle[] = normalizeCandles(
      rows.map((r) => ({
        time: Math.floor(Number(r[0]) / 1000),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
      })),
    );
    return {
      market: params.market,
      symbol: sym,
      timeframe: params.timeframe,
      candles,
      fetchedAt: new Date().toISOString(),
      source: 'Binance Direct Browser Stream',
    };
  }

  const interval = BYBIT_REST_INTERVAL[params.timeframe];
  const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(sym)}&interval=${interval}&limit=${params.limit}`;
  const res = await fetch(url, { signal: params.signal });
  if (!res.ok) throw new Error(`Direct Bybit HTTP ${res.status}`);
  const json = (await res.json()) as {
    result?: { list?: [string, string, string, string, string, string][] };
  };
  const rows = json.result?.list ?? [];
  const candles: Candle[] = normalizeCandles(
    rows.map((r) => ({
      time: Math.floor(Number(r[0]) / 1000),
      open: Number(r[1]),
      high: Number(r[2]),
      low: Number(r[3]),
      close: Number(r[4]),
      volume: Number(r[5]),
    })),
  );
  return {
    market: params.market,
    symbol: sym,
    timeframe: params.timeframe,
    candles,
    fetchedAt: new Date().toISOString(),
    source: 'Bybit Direct Browser Stream',
  };
}

export async function fetchMarkets(signal?: AbortSignal): Promise<MarketsResponse> {
  return requestJson<MarketsResponse>('/api/v1/markets', { signal });
}

export async function fetchSymbols(
  market: MarketId,
  options?: { search?: string; refresh?: boolean; signal?: AbortSignal },
): Promise<SymbolsResponse> {
  const params = new URLSearchParams({ market });
  if (options?.search) params.set('search', options.search);
  if (options?.refresh) params.set('refresh', 'true');
  try {
    return await requestJson<SymbolsResponse>(`/api/v1/symbols?${params.toString()}`, {
      signal: options?.signal,
      timeoutMs: 35_000,
    });
  } catch (err) {
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      throw err;
    }
    if (market === 'binance-futures') {
      const res = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr', {
        signal: options?.signal,
      });
      if (res.ok) {
        const rows = (await res.json()) as {
          symbol?: string;
          lastPrice?: string;
          priceChangePercent?: string;
          quoteVolume?: string;
        }[];
        const symbols = rows
          .filter((r) => typeof r.symbol === 'string' && r.symbol.endsWith('USDT'))
          .map((r) => ({
            market: 'binance-futures' as const,
            symbol: r.symbol!,
            baseAsset: r.symbol!.replace(/USDT$/, ''),
            quoteAsset: 'USDT',
            status: 'TRADING' as const,
            pricePrecision: 2,
            quantityPrecision: 3,
            tickSize: 0.01,
            stepSize: 0.001,
            minQty: 0.001,
            lastPrice: Number(r.lastPrice ?? 0),
            priceChangePercent24h: Number(r.priceChangePercent ?? 0),
            volume24h: Number(r.quoteVolume ?? 0),
          }))
          .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
        reportClientDiagnostic('info', 'DIRECT_BROWSER_SYMBOLS_FALLBACK_OK', {
          market,
          count: symbols.length,
        });
        return {
          market,
          symbols,
          fetchedAt: new Date().toISOString(),
          cached: false,
        };
      }
    }
    throw err;
  }
}

export async function fetchCandles(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const limit = params.limit ?? 300;
  const query = new URLSearchParams({
    market: params.market,
    symbol: params.symbol,
    timeframe: params.timeframe,
    limit: String(limit),
  });

  const startedAt = Date.now();
  try {
    return await requestJson<CandlesResponse>(`/api/v1/candles?${query.toString()}`, {
      signal: params.signal,
      timeoutMs: 20_000,
    });
  } catch (backendErr) {
    if (backendErr instanceof DOMException && backendErr.name === 'AbortError') {
      throw backendErr;
    }
    // Skip external fallback inside unit tests (jsdom)
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      throw backendErr;
    }

    // Try direct browser CORS fetch before failing!
    try {
      const direct = await fetchCandlesDirectBrowserFallback({
        market: params.market,
        symbol: params.symbol,
        timeframe: params.timeframe,
        limit,
        signal: params.signal,
      });
      reportClientDiagnostic(
        'info',
        'DIRECT_BROWSER_CANDLES_FALLBACK_OK',
        { market: params.market, symbol: params.symbol, timeframe: params.timeframe },
        Date.now() - startedAt,
      );
      return direct;
    } catch {
      reportClientDiagnostic(
        'error',
        'CANDLES_LOAD_FAILED_BOTH_BACKEND_AND_DIRECT',
        {
          market: params.market,
          symbol: params.symbol,
          timeframe: params.timeframe,
          error: backendErr instanceof Error ? backendErr.message : String(backendErr),
        },
        Date.now() - startedAt,
      );
      throw backendErr;
    }
  }
}
