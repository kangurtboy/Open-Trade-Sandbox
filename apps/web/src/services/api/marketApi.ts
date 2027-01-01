import {
  normalizeCandles,
  precisionFromStep,
  type ApiErrorResponse,
  type Candle,
  type CandlesResponse,
  type MarketId,
  type MarketsResponse,
  type SymbolInfo,
  type SymbolsResponse,
  type Timeframe,
} from '@ots/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const DEFAULT_TIMEOUT_MS = 20_000;

const BYBIT_REST_INTERVAL: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

const BYBIT_PUBLIC_BASES = ['https://api.bytick.com', 'https://api.bybit.com'] as const;

function isJsdomEnv(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
}

function inferTickAndPrecisionFromPrice(rawPrice: string | undefined): {
  pricePrecision: number;
  tickSize: number;
} {
  if (!rawPrice) return { pricePrecision: 2, tickSize: 0.01 };
  const trimmed = rawPrice.trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num < 1) return { pricePrecision: 6, tickSize: 0.000001 };
    return { pricePrecision: 2, tickSize: 0.01 };
  }
  const decimals = Math.min(8, Math.max(2, trimmed.length - dotIdx - 1));
  const tickSize = Number((10 ** -decimals).toFixed(decimals));
  return {
    pricePrecision: precisionFromStep(tickSize),
    tickSize,
  };
}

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
  if (isJsdomEnv()) return;
  void fetch(`${API_BASE}/api/v1/diagnostics/client-event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ level, event, durationMs, details }),
  }).catch(() => {});
}

export async function pushCandlesToBackendCache(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  source?: string;
}): Promise<void> {
  if (isJsdomEnv() || params.candles.length === 0) return;
  try {
    await fetch(`${API_BASE}/api/v1/candles/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  } catch {
    // Non-fatal best-effort cache sync
  }
}

function pushSymbolsToBackendCache(market: MarketId, symbols: SymbolInfo[]): void {
  if (isJsdomEnv() || symbols.length === 0) return;
  void fetch(`${API_BASE}/api/v1/symbols/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ market, symbols }),
  }).catch(() => {});
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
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
 * Direct browser public CORS fetch (uses browser network stack / extensions & official Bybit mirror race).
 */
async function fetchCandlesDirectBrowserPage(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  endTimeMs?: number;
  signal?: AbortSignal;
}): Promise<Candle[]> {
  const sym = params.symbol.trim().toUpperCase();
  const pageLimit = Math.min(1000, params.limit);

  if (params.market === 'binance-futures') {
    const q = new URLSearchParams({
      symbol: sym,
      interval: params.timeframe,
      limit: String(pageLimit),
    });
    if (params.endTimeMs !== undefined) q.set('endTime', String(params.endTimeMs));
    const url = `https://fapi.binance.com/fapi/v1/klines?${q.toString()}`;
    const res = await fetchWithTimeout(url, 14_000, params.signal);
    if (!res.ok) throw new Error(`Direct Binance HTTP ${res.status}`);
    const rows = (await res.json()) as [number, string, string, string, string, string][];
    return normalizeCandles(
      rows.map((r) => ({
        time: Math.floor(Number(r[0]) / 1000),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
      })),
    );
  }

  const interval = BYBIT_REST_INTERVAL[params.timeframe];
  const mirrorControllers = BYBIT_PUBLIC_BASES.map(() => new AbortController());
  const onParentAbort = () => mirrorControllers.forEach((c) => c.abort());
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    return await Promise.any(
      BYBIT_PUBLIC_BASES.map(async (base, idx) => {
        const q = new URLSearchParams({
          category: 'linear',
          symbol: sym,
          interval,
          limit: String(pageLimit),
        });
        if (params.endTimeMs !== undefined) q.set('end', String(params.endTimeMs));
        const url = `${base}/v5/market/kline?${q.toString()}`;
        const res = await fetchWithTimeout(url, 12_000, mirrorControllers[idx]!.signal);
        if (!res.ok) throw new Error(`Direct Bybit HTTP ${res.status}`);
        const json = (await res.json()) as {
          retCode?: number;
          result?: { list?: [string, string, string, string, string, string][] };
        };
        if (json.retCode !== 0) throw new Error(`Bybit retCode ${String(json.retCode)}`);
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
        if (candles.length === 0) throw new Error('Empty Bybit direct klines');
        mirrorControllers.forEach((c, otherIdx) => {
          if (otherIdx !== idx) c.abort();
        });
        return candles;
      }),
    );
  } finally {
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

async function fetchCandlesDirectBrowser(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  endTimeMs?: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const sym = params.symbol.trim().toUpperCase();
  const collected = new Map<number, Candle>();
  let cursorEndTimeMs: number | undefined = params.endTimeMs;
  const maxPages = Math.min(5, Math.ceil(params.limit / 1000));

  for (let page = 0; page < maxPages && collected.size < params.limit; page++) {
    const remaining = params.limit - collected.size;
    const batch = await fetchCandlesDirectBrowserPage({
      market: params.market,
      symbol: sym,
      timeframe: params.timeframe,
      limit: Math.min(1000, remaining),
      endTimeMs: cursorEndTimeMs,
      signal: params.signal,
    });
    if (batch.length === 0) break;
    const before = collected.size;
    for (const c of batch) collected.set(c.time, c);
    if (collected.size === before || batch.length < Math.min(remaining, 50)) break;
    cursorEndTimeMs = batch[0]!.time * 1000 - 1;
  }

  const candles = normalizeCandles(Array.from(collected.values())).slice(-params.limit);
  if (candles.length === 0) throw new Error('Empty direct klines');

  return {
    market: params.market,
    symbol: sym,
    timeframe: params.timeframe,
    candles,
    fetchedAt: new Date().toISOString(),
    source: params.market === 'binance-futures' ? 'Binance Direct Stream' : 'Bybit Direct Stream',
  };
}

async function fetchSymbolsDirectBrowser(
  market: MarketId,
  signal?: AbortSignal,
): Promise<SymbolsResponse> {
  if (market === 'binance-futures') {
    const res = await fetchWithTimeout('https://fapi.binance.com/fapi/v1/ticker/24hr', 14_000, signal);
    if (!res.ok) throw new Error(`Direct Binance tickers HTTP ${res.status}`);
    const rows = (await res.json()) as {
      symbol?: string;
      lastPrice?: string;
      priceChangePercent?: string;
      quoteVolume?: string;
    }[];
    const symbols: SymbolInfo[] = rows
      .filter((r) => typeof r.symbol === 'string' && r.symbol.endsWith('USDT') && !r.symbol.includes('_'))
      .map((r) => {
        const { pricePrecision, tickSize } = inferTickAndPrecisionFromPrice(r.lastPrice);
        return {
          market: 'binance-futures' as const,
          symbol: r.symbol!,
          baseAsset: r.symbol!.replace(/USDT$/, ''),
          quoteAsset: 'USDT',
          status: 'TRADING' as const,
          pricePrecision,
          quantityPrecision: 3,
          tickSize,
          stepSize: 0.001,
          minQty: 0.001,
          lastPrice: Number(r.lastPrice ?? 0),
          priceChangePercent24h: Number(r.priceChangePercent ?? 0),
          volume24h: Number(r.quoteVolume ?? 0),
        };
      })
      .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));

    if (symbols.length === 0) throw new Error('Empty Binance symbols list');
    return {
      market,
      symbols,
      fetchedAt: new Date().toISOString(),
      cached: false,
    };
  }

  // Bybit Linear Futures direct browser race across official mirrors
  const mirrorControllers = BYBIT_PUBLIC_BASES.map(() => new AbortController());
  const onAbort = () => mirrorControllers.forEach((c) => c.abort());
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const symbols = await Promise.any(
      BYBIT_PUBLIC_BASES.map(async (base, idx) => {
        const res = await fetchWithTimeout(
          `${base}/v5/market/tickers?category=linear`,
          12_000,
          mirrorControllers[idx]!.signal,
        );
        if (!res.ok) throw new Error(`Direct Bybit tickers HTTP ${res.status}`);
        const json = (await res.json()) as {
          retCode?: number;
          result?: {
            list?: {
              symbol?: string;
              lastPrice?: string;
              price24hPcnt?: string;
              turnover24h?: string;
            }[];
          };
        };
        if (json.retCode !== 0 || !Array.isArray(json.result?.list)) {
          throw new Error('Invalid Bybit tickers payload');
        }
        const parsed: SymbolInfo[] = json.result.list
          .filter(
            (r) =>
              typeof r.symbol === 'string' &&
              r.symbol.endsWith('USDT') &&
              !r.symbol.includes('-'),
          )
          .map((r) => {
            const { pricePrecision, tickSize } = inferTickAndPrecisionFromPrice(r.lastPrice);
            return {
              market: 'bybit-futures' as const,
              symbol: r.symbol!,
              baseAsset: r.symbol!.replace(/USDT$/, ''),
              quoteAsset: 'USDT',
              status: 'TRADING' as const,
              pricePrecision,
              quantityPrecision: 3,
              tickSize,
              stepSize: 0.001,
              minQty: 0.001,
              lastPrice: Number(r.lastPrice ?? 0),
              priceChangePercent24h: Number(r.price24hPcnt ?? 0) * 100,
              volume24h: Number(r.turnover24h ?? 0),
            };
          })
          .sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));

        if (parsed.length === 0) throw new Error('Empty Bybit tickers');
        mirrorControllers.forEach((c, otherIdx) => {
          if (otherIdx !== idx) c.abort();
        });
        return parsed;
      }),
    );

    return {
      market,
      symbols,
      fetchedAt: new Date().toISOString(),
      cached: false,
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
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

  if (isJsdomEnv()) {
    return requestJson<SymbolsResponse>(`/api/v1/symbols?${params.toString()}`, {
      signal: options?.signal,
      timeoutMs: 25_000,
    });
  }

  // Parallel race: warm backend disk cache answers in ~3ms; if cold/throttled,
  // direct browser fetch starts after 120ms and answers in ~500ms instead of waiting 35s!
  const backendCtrl = new AbortController();
  const directCtrl = new AbortController();
  const onParentAbort = () => {
    backendCtrl.abort();
    directCtrl.abort();
  };
  options?.signal?.addEventListener('abort', onParentAbort, { once: true });

  const startedAt = Date.now();
  let backendFallback: SymbolsResponse | null = null;
  try {
    const backendPromise = requestJson<SymbolsResponse>(`/api/v1/symbols?${params.toString()}`, {
      signal: backendCtrl.signal,
      timeoutMs: 25_000,
    }).then((res) => {
      const hasTickers = res.symbols.some(
        (s) => s.lastPrice !== undefined && s.volume24h !== undefined && s.volume24h > 0,
      );
      if (!hasTickers && res.symbols.length > 0) {
        // Cache is missing 24h prices/volumes (e.g. exchangeInfo succeeded while ticker/24hr timed out).
        // Keep it as fallback, but let direct browser ticker fetch win and enrich the cache!
        backendFallback = res;
        throw new Error('Backend symbol cache missing 24h ticker prices/volumes');
      }
      directCtrl.abort();
      return res;
    });

    const directPromise = new Promise<SymbolsResponse>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (directCtrl.signal.aborted) {
          reject(new Error('Aborted'));
          return;
        }
        fetchSymbolsDirectBrowser(market, directCtrl.signal)
          .then((directRes) => {
            backendCtrl.abort();
            pushSymbolsToBackendCache(market, directRes.symbols);
            const filtered = options?.search
              ? {
                  ...directRes,
                  symbols: directRes.symbols.filter((s) =>
                    s.symbol.includes(options.search!.toUpperCase()),
                  ),
                }
              : directRes;
            reportClientDiagnostic(
              'info',
              'FAST_DIRECT_SYMBOLS_WIN',
              { market, count: directRes.symbols.length },
              Date.now() - startedAt,
            );
            resolve(filtered);
          })
          .catch(reject);
      }, 120);
      directCtrl.signal.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer);
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });

    return await Promise.any([backendPromise, directPromise]);
  } catch (err) {
    if (backendFallback) {
      return backendFallback;
    }
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const causes = err instanceof AggregateError ? (err.errors as unknown[]) : [err];
    const primary = causes.find((e) => e instanceof ApiClientError) ?? causes[0];
    throw primary instanceof Error
      ? primary
      : new ApiClientError('NETWORK_ERROR', 'Не удалось загрузить список пар', 504);
  } finally {
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}

const lastBackendWarmMap = new Map<string, { atMs: number; count: number }>();

/**
 * Ensures the local Node backend's Rolling Candle Buffer holds fresh candles for
 * (market, symbol, timeframe) with at least `minLimit` bars before Backtest,
 * Strategy Preview, or DEMO Paper Trading executes on the server.
 */
export async function ensureBackendCandlesWarmed(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  signal?: AbortSignal;
}): Promise<void> {
  if (isJsdomEnv()) return;
  const normSym = params.symbol.trim().toUpperCase();
  const key = `${params.market}:${normSym}:${params.timeframe}`;
  const prev = lastBackendWarmMap.get(key);
  if (prev && prev.count >= params.limit && Date.now() - prev.atMs < 3_000) {
    return;
  }
  try {
    const res = await fetchCandles({
      market: params.market,
      symbol: normSym,
      timeframe: params.timeframe,
      limit: params.limit,
      signal: params.signal,
    });
    if (res.candles.length > 0) {
      await pushCandlesToBackendCache({
        market: res.market,
        symbol: res.symbol,
        timeframe: res.timeframe,
        candles: res.candles,
        source: res.source,
      });
      lastBackendWarmMap.set(key, {
        atMs: Date.now(),
        count: Math.max(prev?.count ?? 0, res.candles.length),
      });
    }
  } catch {
    // Non-fatal: let backend attempt its own upstream fetch or buffer fallback
  }
}

export async function fetchCandles(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
  endTimeMs?: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const limit = params.limit ?? 300;
  const query = new URLSearchParams({
    market: params.market,
    symbol: params.symbol,
    timeframe: params.timeframe,
    limit: String(limit),
  });
  if (params.endTimeMs !== undefined) {
    query.set('endTime', String(Math.floor(params.endTimeMs)));
  }

  if (isJsdomEnv()) {
    return requestJson<CandlesResponse>(`/api/v1/candles?${query.toString()}`, {
      signal: params.signal,
      timeoutMs: 20_000,
    });
  }

  // Parallel race:
  // 1) Local backend warm cache / delta buffer (returns in ~3ms when already warm)
  // 2) Direct browser exchange stream (starts after 60ms, returns in ~300-900ms via browser stack / Bybit mirror)
  // Zero 20-second sequential stalls!
  const backendCtrl = new AbortController();
  const directCtrl = new AbortController();
  const onParentAbort = () => {
    backendCtrl.abort();
    directCtrl.abort();
  };
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  const startedAt = Date.now();
  try {
    const backendPromise = requestJson<CandlesResponse>(`/api/v1/candles?${query.toString()}`, {
      signal: backendCtrl.signal,
      timeoutMs: 22_000,
    }).then((res) => {
      // Never abort a full 300-bar direct browser fetch for a tiny 1-candle stub!
      if (limit >= 50 && res.candles.length < 5) {
        throw new Error('Partial candle stub from backend');
      }
      // When requesting older history (endTimeMs), reject stale latest-candle fallback buffers
      if (
        params.endTimeMs !== undefined &&
        !res.candles.some((c) => c.time * 1000 <= params.endTimeMs!)
      ) {
        throw new Error('Backend returned candles newer than requested endTimeMs');
      }
      directCtrl.abort();
      return res;
    });

    const directDelayMs = params.endTimeMs !== undefined ? 0 : 60;
    const directPromise = new Promise<CandlesResponse>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (directCtrl.signal.aborted) {
          reject(new Error('Aborted'));
          return;
        }
        fetchCandlesDirectBrowser({
          market: params.market,
          symbol: params.symbol,
          timeframe: params.timeframe,
          limit,
          endTimeMs: params.endTimeMs,
          signal: directCtrl.signal,
        })
          .then((directRes) => {
            backendCtrl.abort();
            // Immediately warm backend Rolling Candle Buffer so Backtest & DEMO work in 0ms!
            void pushCandlesToBackendCache({
              market: directRes.market,
              symbol: directRes.symbol,
              timeframe: directRes.timeframe,
              candles: directRes.candles,
              source: directRes.source,
            });
            const durationMs = Date.now() - startedAt;
            if (durationMs > 2500) {
              reportClientDiagnostic(
                'info',
                'DIRECT_CANDLES_SLOW_WIN',
                { market: params.market, symbol: params.symbol, timeframe: params.timeframe },
                durationMs,
              );
            }
            resolve(directRes);
          })
          .catch(reject);
      }, directDelayMs);

      directCtrl.signal.addEventListener(
        'abort',
        () => {
          window.clearTimeout(timer);
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });

    return await Promise.any([backendPromise, directPromise]);
  } catch (err) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const causes = err instanceof AggregateError ? (err.errors as unknown[]) : [err];
    const primary = causes.find((e) => e instanceof ApiClientError) ?? causes[0];
    reportClientDiagnostic(
      'error',
      'CANDLES_RACE_BOTH_FAILED',
      {
        market: params.market,
        symbol: params.symbol,
        timeframe: params.timeframe,
        error: primary instanceof Error ? primary.message : String(primary),
      },
      Date.now() - startedAt,
    );
    throw primary instanceof Error
      ? primary
      : new ApiClientError('NETWORK_ERROR', 'Не удалось загрузить свечи с биржи', 504);
  } finally {
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}
