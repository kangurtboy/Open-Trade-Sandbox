import type {
  AiAnalyzeBacktestRequest,
  AiAssistantResponse,
  AiDraftCodeRequest,
  AiExplainStrategyRequest,
  AiProviderStatus,
  ApiErrorResponse,
} from '@ots/shared';
import { ApiClientError } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function requestAi<T>(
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
      apiErr?.message ?? `Ошибка ИИ-ассистента (HTTP ${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export function fetchAiStatus(signal?: AbortSignal): Promise<AiProviderStatus> {
  return requestAi<AiProviderStatus>('/api/v1/ai/status', { signal });
}

export function explainStrategyAi(
  payload: AiExplainStrategyRequest,
  signal?: AbortSignal,
): Promise<AiAssistantResponse> {
  return requestAi<AiAssistantResponse>('/api/v1/ai/explain-strategy', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function analyzeBacktestAi(
  payload: AiAnalyzeBacktestRequest,
  signal?: AbortSignal,
): Promise<AiAssistantResponse> {
  return requestAi<AiAssistantResponse>('/api/v1/ai/analyze-backtest', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function draftCodeAi(
  payload: AiDraftCodeRequest,
  signal?: AbortSignal,
): Promise<AiAssistantResponse> {
  return requestAi<AiAssistantResponse>('/api/v1/ai/draft-code', {
    method: 'POST',
    body: payload,
    signal,
  });
}
