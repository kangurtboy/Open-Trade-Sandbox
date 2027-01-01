import type {
  ApiErrorResponse,
  BacktestCompareRequest,
  BacktestCompareResponse,
  BacktestRequest,
  BacktestResponse,
  BatchBacktestAiExport,
  BatchBacktestJobState,
  BatchBacktestRequest,
  MarketId,
  MarketSpecsResponse,
  ParameterSweepRequest,
  ParameterSweepResponse,
} from '@ots/shared';
import { ApiClientError, ensureBackendCandlesWarmed } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export async function fetchMarketSpecs(
  market: MarketId,
  symbol: string,
  signal?: AbortSignal,
): Promise<MarketSpecsResponse> {
  const params = new URLSearchParams({ market, symbol });
  const response = await fetch(`${API_BASE}/api/v1/market-specs?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new ApiClientError(
      'HTTP_ERROR',
      `Не удалось получить комиссии и фандинг биржи (${response.status})`,
      response.status,
    );
  }

  return (await response.json()) as MarketSpecsResponse;
}

export async function runBacktestApi(
  request: BacktestRequest,
  signal?: AbortSignal,
): Promise<BacktestResponse> {
  await ensureBackendCandlesWarmed({
    market: request.market,
    symbol: request.symbol,
    timeframe: request.timeframe,
    limit: request.limit ?? 300,
    signal,
  });
  const response = await fetch(`${API_BASE}/api/v1/backtests/run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(request),
    signal,
  });

  const data = (await response.json().catch(() => null)) as
    | BacktestResponse
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка бэктеста (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BacktestResponse;
}

export async function compareStrategiesApi(
  request: BacktestCompareRequest,
  signal?: AbortSignal,
): Promise<BacktestCompareResponse> {
  await ensureBackendCandlesWarmed({
    market: request.market,
    symbol: request.symbol,
    timeframe: request.timeframe,
    limit: request.limit ?? 300,
    signal,
  });
  const response = await fetch(`${API_BASE}/api/v1/backtests/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  const data = (await response.json().catch(() => null)) as
    | BacktestCompareResponse
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка сравнения стратегий (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BacktestCompareResponse;
}

export async function runParameterSweepApi(
  request: ParameterSweepRequest,
  signal?: AbortSignal,
): Promise<ParameterSweepResponse> {
  await ensureBackendCandlesWarmed({
    market: request.market,
    symbol: request.symbol,
    timeframe: request.timeframe,
    limit: request.limit ?? 300,
    signal,
  });
  const response = await fetch(`${API_BASE}/api/v1/backtests/sweep`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  const data = (await response.json().catch(() => null)) as
    | ParameterSweepResponse
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка перебора параметров (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as ParameterSweepResponse;
}

export async function startBatchBacktestApi(
  request: BatchBacktestRequest,
  signal?: AbortSignal,
): Promise<BatchBacktestJobState> {
  // For small selected batches (<= 10 coins), warm browser-side candle cache in parallel
  // so ISP-throttled Node.js fetches hit instant local cache.
  if (request.mode === 'selected' && request.symbols && request.symbols.length <= 10) {
    await Promise.allSettled(
      request.symbols.map((symbol) =>
        ensureBackendCandlesWarmed({
          market: request.market,
          symbol,
          timeframe: request.timeframe,
          limit: request.limit ?? 300,
          signal,
        }),
      ),
    );
  }

  const response = await fetch(`${API_BASE}/api/v1/backtests/batch/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  const data = (await response.json().catch(() => null)) as
    | BatchBacktestJobState
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка запуска мульти-теста (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BatchBacktestJobState;
}

export async function fetchBatchBacktestApi(
  batchId: string,
  signal?: AbortSignal,
): Promise<BatchBacktestJobState> {
  const response = await fetch(
    `${API_BASE}/api/v1/backtests/batch/${encodeURIComponent(batchId)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  const data = (await response.json().catch(() => null)) as
    | BatchBacktestJobState
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка получения статуса мульти-теста (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BatchBacktestJobState;
}

export async function cancelBatchBacktestApi(batchId: string): Promise<BatchBacktestJobState> {
  const response = await fetch(
    `${API_BASE}/api/v1/backtests/batch/${encodeURIComponent(batchId)}/cancel`,
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
    },
  );
  const data = (await response.json().catch(() => null)) as
    | BatchBacktestJobState
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка отмены мульти-теста (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BatchBacktestJobState;
}

export async function retryFailedBatchBacktestApi(
  batchId: string,
): Promise<BatchBacktestJobState> {
  const response = await fetch(
    `${API_BASE}/api/v1/backtests/batch/${encodeURIComponent(batchId)}/retry-failed`,
    {
      method: 'POST',
      headers: { Accept: 'application/json' },
    },
  );
  const data = (await response.json().catch(() => null)) as
    | BatchBacktestJobState
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка повтора упавших монет (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BatchBacktestJobState;
}

export async function fetchBatchCoinDetailApi(
  batchId: string,
  symbol: string,
  signal?: AbortSignal,
): Promise<BacktestResponse> {
  const response = await fetch(
    `${API_BASE}/api/v1/backtests/batch/${encodeURIComponent(batchId)}/coin/${encodeURIComponent(symbol)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    },
  );
  const data = (await response.json().catch(() => null)) as
    | BacktestResponse
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Не удалось загрузить отчёт по монете ${symbol} (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BacktestResponse;
}

export async function fetchBatchAiExportApi(batchId: string): Promise<BatchBacktestAiExport> {
  const response = await fetch(
    `${API_BASE}/api/v1/backtests/batch/${encodeURIComponent(batchId)}/ai-export`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
  );
  const data = (await response.json().catch(() => null)) as
    | BatchBacktestAiExport
    | ApiErrorResponse
    | null;

  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Не удалось сформировать AI-экспорт (HTTP ${response.status})`,
      response.status,
    );
  }

  return data as BatchBacktestAiExport;
}

export async function downloadBatchAiExportJson(batchId: string): Promise<void> {
  const payload = await fetchBatchAiExportApi(batchId);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${batchId}-ai-report.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
