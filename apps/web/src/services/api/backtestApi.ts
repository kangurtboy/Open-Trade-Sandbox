import type {
  ApiErrorResponse,
  BacktestCompareRequest,
  BacktestCompareResponse,
  BacktestRequest,
  BacktestResponse,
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
