import { AppError } from './errors.js';

export interface FetchJsonOptions {
  timeoutMs: number;
  maxRetries?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  providerName: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export async function fetchJsonWithRetry<T>(
  url: string,
  options: FetchJsonOptions,
): Promise<T> {
  const fetchFn = options.fetchImpl ?? fetch;
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 300;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (response.status === 429) {
        lastError = new AppError(
          'UPSTREAM_RATE_LIMIT',
          `${options.providerName} rate limit exceeded (HTTP 429)`,
        );
        if (attempt < maxRetries) {
          await sleep(baseDelayMs * Math.pow(2, attempt));
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        const err = new AppError(
          'UPSTREAM_ERROR',
          `${options.providerName} returned HTTP ${response.status}`,
          bodyText ? { body: bodyText.slice(0, 300) } : undefined,
        );
        if (isTransientStatus(response.status) && attempt < maxRetries) {
          lastError = err;
          await sleep(baseDelayMs * Math.pow(2, attempt));
          continue;
        }
        throw err;
      }

      try {
        return (await response.json()) as T;
      } catch {
        throw new AppError(
          'INVALID_UPSTREAM_DATA',
          `${options.providerName} returned malformed JSON`,
        );
      }
    } catch (error) {
      clearTimeout(timer);

      if (error instanceof AppError) {
        throw error;
      }

      const isAbort =
        error instanceof Error &&
        (error.name === 'AbortError' || error.message.toLowerCase().includes('aborted'));

      lastError = isAbort
        ? new AppError(
            'UPSTREAM_TIMEOUT',
            `${options.providerName} request timed out after ${options.timeoutMs}ms`,
          )
        : new AppError(
            'UPSTREAM_ERROR',
            `${options.providerName} network error: ${error instanceof Error ? error.message : 'unknown error'}`,
          );

      if (attempt < maxRetries) {
        await sleep(baseDelayMs * Math.pow(2, attempt));
        continue;
      }

      throw lastError;
    }
  }

  throw lastError instanceof AppError
    ? lastError
    : new AppError('UPSTREAM_ERROR', `${options.providerName} request failed`);
}
