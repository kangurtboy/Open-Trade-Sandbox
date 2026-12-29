import type {
  ApiErrorResponse,
  StrategyLabListResponse,
  StrategyLabSaveRequest,
  StrategyLabSaveResponse,
  StrategyLabTestRequest,
  StrategyLabTestResponse,
} from '@ots/shared';
import { ApiClientError, ensureBackendCandlesWarmed } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function requestLab<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  const data = (await response.json().catch(() => null)) as T | ApiErrorResponse | null;
  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка Strategy Lab (HTTP ${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export function fetchStrategyLabList(signal?: AbortSignal): Promise<StrategyLabListResponse> {
  return requestLab<StrategyLabListResponse>('/api/v1/strategy-lab/list', { signal });
}

export async function testCustomStrategyApi(
  payload: StrategyLabTestRequest,
  signal?: AbortSignal,
): Promise<StrategyLabTestResponse> {
  await ensureBackendCandlesWarmed({
    market: payload.market,
    symbol: payload.symbol,
    timeframe: payload.timeframe,
    limit: payload.limit ?? 300,
    signal,
  });
  return requestLab<StrategyLabTestResponse>('/api/v1/strategy-lab/test', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function saveCustomStrategyApi(
  payload: StrategyLabSaveRequest,
  signal?: AbortSignal,
): Promise<StrategyLabSaveResponse> {
  return requestLab<StrategyLabSaveResponse>('/api/v1/strategy-lab/save', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function deleteCustomStrategyApi(
  id: string,
  signal?: AbortSignal,
): Promise<{ deleted: boolean }> {
  return requestLab<{ deleted: boolean }>(`/api/v1/strategy-lab/custom/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
}
