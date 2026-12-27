import type {
  ApiErrorResponse,
  CandlesResponse,
  MarketId,
  MarketsResponse,
  SymbolsResponse,
  Timeframe,
} from '@ots/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const DEFAULT_TIMEOUT_MS = 10_000;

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
    throw new ApiClientError(
      'NETWORK_ERROR',
      'Нет связи с сервером рыночных данных',
      0,
    );
  } finally {
    window.clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onExternalAbort);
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
  return requestJson<SymbolsResponse>(`/api/v1/symbols?${params.toString()}`, {
    signal: options?.signal,
  });
}

export async function fetchCandles(params: {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  limit?: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const query = new URLSearchParams({
    market: params.market,
    symbol: params.symbol,
    timeframe: params.timeframe,
    limit: String(params.limit ?? 300),
  });
  return requestJson<CandlesResponse>(`/api/v1/candles?${query.toString()}`, {
    signal: params.signal,
  });
}
