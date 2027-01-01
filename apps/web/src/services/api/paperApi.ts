import type {
  ApiErrorResponse,
  PaperClosePositionRequest,
  PaperReconciliationResponse,
  PaperResetAccountRequest,
  PaperStartSessionRequest,
  PaperStateResponse,
  PaperStopSessionRequest,
  PaperTickResponse,
} from '@ots/shared';
import { ApiClientError, ensureBackendCandlesWarmed } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function requestPaper<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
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
      apiErr?.message ?? `Ошибка DEMO-торговли (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as T;
}

export function fetchPaperState(signal?: AbortSignal): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/state', { signal });
}

export async function startPaperSessionApi(
  payload: PaperStartSessionRequest,
  signal?: AbortSignal,
): Promise<PaperTickResponse> {
  await ensureBackendCandlesWarmed({
    market: payload.market,
    symbol: payload.symbol,
    timeframe: payload.timeframe,
    limit: 500,
    signal,
  });
  return requestPaper<PaperTickResponse>('/api/v1/paper/session/start', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function pausePaperSessionApi(signal?: AbortSignal): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/session/pause', {
    method: 'POST',
    signal,
  });
}

export function resumePaperSessionApi(signal?: AbortSignal): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/session/resume', {
    method: 'POST',
    signal,
  });
}

export function stopPaperSessionApi(
  payload?: PaperStopSessionRequest,
  signal?: AbortSignal,
): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/session/stop', {
    method: 'POST',
    body: payload ?? {},
    signal,
  });
}

export function tickPaperSessionApi(signal?: AbortSignal): Promise<PaperTickResponse> {
  return requestPaper<PaperTickResponse>('/api/v1/paper/session/tick', {
    method: 'POST',
    signal,
  });
}

export function closePaperPositionApi(
  payload: PaperClosePositionRequest,
  signal?: AbortSignal,
): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/positions/close', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function resetPaperAccountApi(
  payload?: PaperResetAccountRequest,
  signal?: AbortSignal,
): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/account/reset', {
    method: 'POST',
    body: payload ?? { initialCapital: 100 },
    signal,
  });
}

export function clearPaperHistoryApi(signal?: AbortSignal): Promise<PaperStateResponse> {
  return requestPaper<PaperStateResponse>('/api/v1/paper/history/clear', {
    method: 'POST',
    signal,
  });
}

export function reconcilePaperApi(signal?: AbortSignal): Promise<PaperReconciliationResponse> {
  return requestPaper<PaperReconciliationResponse>('/api/v1/paper/reconcile', {
    method: 'POST',
    signal,
  });
}
