import type {
  ApiErrorResponse,
  ConnectReadOnlyExchangeRequest,
  ConnectReadOnlyExchangeResponse,
  EngageKillSwitchRequest,
  ExchangeAccountSnapshotResponse,
  SecurityStatusResponse,
} from '@ots/shared';
import { ApiClientError } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function requestSecurity<T>(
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
      apiErr?.message ?? `Ошибка безопасности (HTTP ${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export function fetchSecurityStatus(signal?: AbortSignal): Promise<SecurityStatusResponse> {
  return requestSecurity<SecurityStatusResponse>('/api/v1/security/status', { signal });
}

export function engageKillSwitchApi(
  payload?: EngageKillSwitchRequest,
): Promise<SecurityStatusResponse> {
  return requestSecurity<SecurityStatusResponse>('/api/v1/security/kill-switch/engage', {
    method: 'POST',
    body: payload ?? {},
  });
}

export function resetKillSwitchApi(): Promise<SecurityStatusResponse> {
  return requestSecurity<SecurityStatusResponse>('/api/v1/security/kill-switch/reset', {
    method: 'POST',
  });
}

export function connectReadOnlyExchangeApi(
  payload: ConnectReadOnlyExchangeRequest,
): Promise<ConnectReadOnlyExchangeResponse> {
  return requestSecurity<ConnectReadOnlyExchangeResponse>('/api/v1/exchange-accounts/connect', {
    method: 'POST',
    body: payload,
  });
}

export function fetchExchangeSnapshotApi(id: string): Promise<ExchangeAccountSnapshotResponse> {
  return requestSecurity<ExchangeAccountSnapshotResponse>(
    `/api/v1/exchange-accounts/${encodeURIComponent(id)}/snapshot`,
  );
}

export function revokeExchangeConnectionApi(id: string): Promise<{ deleted: boolean }> {
  return requestSecurity<{ deleted: boolean }>(
    `/api/v1/exchange-accounts/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}
