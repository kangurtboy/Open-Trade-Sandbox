import type {
  ApiErrorResponse,
  StrategiesListResponse,
  StrategyEvaluateRequest,
  StrategyEvaluateResponse,
  StrategyValidationResult,
} from '@ots/shared';
import { ApiClientError, ensureBackendCandlesWarmed } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function postJson<T>(
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal,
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

  return data as T;
}

export async function fetchStrategies(signal?: AbortSignal): Promise<StrategiesListResponse> {
  const response = await fetch(`${API_BASE}/api/v1/strategies`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new ApiClientError('HTTP_ERROR', `Не удалось загрузить стратегии (${response.status})`, response.status);
  }

  return (await response.json()) as StrategiesListResponse;
}

export async function validateStrategyParams(
  strategyId: string,
  params: Record<string, number | string | boolean>,
  signal?: AbortSignal,
): Promise<StrategyValidationResult> {
  return postJson<StrategyValidationResult>(
    '/api/v1/strategies/validate',
    { strategyId, params },
    signal,
  );
}

export async function evaluateStrategy(
  request: StrategyEvaluateRequest,
  signal?: AbortSignal,
): Promise<StrategyEvaluateResponse> {
  await ensureBackendCandlesWarmed({
    market: request.market,
    symbol: request.symbol,
    timeframe: request.timeframe,
    limit: request.limit ?? 300,
    signal,
  });
  return postJson<StrategyEvaluateResponse>('/api/v1/strategies/evaluate', request, signal);
}
