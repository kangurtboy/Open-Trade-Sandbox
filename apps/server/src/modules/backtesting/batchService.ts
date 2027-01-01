import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  BacktestResponse,
  BacktestTrade,
  BatchBacktestAiExport,
  BatchBacktestJobState,
  BatchBacktestRequest,
  BatchCoinResultSummary,
  BatchRegimeStats,
  Candle,
  ExitReasonBreakdown,
  MarketContextSummary,
  MarketRegime,
} from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import { runBacktest } from './engine.js';

const MAX_BATCH_SYMBOLS = 100;
const BATCH_CONCURRENCY = 2;
const BATCH_COIN_PACING_MS = 180;
const BATCH_MAX_COIN_RETRIES = 2;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const FALLBACK_LIQUID_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'SUIUSDT',
  'LTCUSDT',
  'UNIUSDT',
  'APTUSDT',
  'ARBUSDT',
  'OPUSDT',
  'NEARUSDT',
  'ATOMUSDT',
  'FILUSDT',
  'TRXUSDT',
];

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Number(raw.toFixed(2));
}

export function classifyMarketContext(candles: readonly Candle[]): MarketContextSummary {
  if (candles.length < 2) {
    const p = candles[0]?.close ?? 0;
    return {
      regime: 'SIDEWAYS',
      priceChangePct: 0,
      avgAtrPct: 0,
      highPrice: p,
      lowPrice: p,
      rangePct: 0,
    };
  }

  const firstOpen = candles[0]!.open;
  const lastClose = candles[candles.length - 1]!.close;
  const priceChangePct =
    firstOpen > 0 ? Number((((lastClose - firstOpen) / firstOpen) * 100).toFixed(2)) : 0;

  let highPrice = -Infinity;
  let lowPrice = Infinity;
  let atrPctSum = 0;
  let atrCount = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (c.high > highPrice) highPrice = c.high;
    if (c.low < lowPrice) lowPrice = c.low;
    if (i > 0 && c.close > 0) {
      const prevClose = candles[i - 1]!.close;
      const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
      atrPctSum += (tr / c.close) * 100;
      atrCount += 1;
    }
  }

  const rangePct = lowPrice > 0 ? Number((((highPrice - lowPrice) / lowPrice) * 100).toFixed(2)) : 0;
  const avgAtrPct = atrCount > 0 ? Number((atrPctSum / atrCount).toFixed(3)) : 0;

  let regime: MarketRegime = 'SIDEWAYS';
  if (priceChangePct >= 4) regime = 'BULL_TREND';
  else if (priceChangePct <= -4) regime = 'BEAR_TREND';

  return {
    regime,
    priceChangePct,
    avgAtrPct,
    highPrice,
    lowPrice,
    rangePct,
  };
}

export function computeExitBreakdown(trades: readonly BacktestTrade[]): ExitReasonBreakdown {
  const b: ExitReasonBreakdown = {
    stopLoss: 0,
    takeProfit: 0,
    trailingStop: 0,
    signal: 0,
    liquidation: 0,
    circuitBreaker: 0,
    endOfPeriod: 0,
  };
  for (const t of trades) {
    const r = t.exitReason.toLowerCase();
    if (r.includes('ликвидация')) b.liquidation += 1;
    else if (r.includes('trailing stop')) b.trailingStop += 1;
    else if (r.includes('stop loss')) b.stopLoss += 1;
    else if (r.includes('take profit')) b.takeProfit += 1;
    else if (r.includes('circuit breaker')) b.circuitBreaker += 1;
    else if (r.includes('конце периода')) b.endOfPeriod += 1;
    else b.signal += 1;
  }
  return b;
}

function shuffleArray<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

function emptyRegimeSummary(): Record<MarketRegime, BatchRegimeStats> {
  return {
    BULL_TREND: { count: 0, profitable: 0, medianNetPnlPct: 0 },
    BEAR_TREND: { count: 0, profitable: 0, medianNetPnlPct: 0 },
    SIDEWAYS: { count: 0, profitable: 0, medianNetPnlPct: 0 },
  };
}

/**
 * Multi-Coin Batch Backtest Service (up to 100 selected or random symbols).
 * Runs the exact same strategy + parameters + execution config across N coins,
 * computes market regime & exit breakdowns, supports live progress & cancellation,
 * and saves a clean AI-ready JSON archive to `data/backtest-batches/<id>.json`.
 */
export class BatchBacktestService {
  private readonly batchesDir: string | null;
  private readonly jobs = new Map<string, BatchBacktestJobState>();
  private readonly coinDetails = new Map<string, Map<string, BacktestResponse>>();
  private readonly cancelFlags = new Set<string>();
  private seq = 0;

  constructor(
    private readonly registry: StrategyRegistry,
    private readonly marketDataService: MarketDataService,
    dataDir?: string | null,
  ) {
    this.batchesDir = dataDir ? join(dataDir, 'backtest-batches') : null;
    if (this.batchesDir) {
      mkdirSync(this.batchesDir, { recursive: true });
    }
  }

  public async startBatch(req: BatchBacktestRequest): Promise<BatchBacktestJobState> {
    const strategy = this.registry.get(req.strategyId);
    const validation = strategy.validateParams(req.params);
    if (!validation.valid || !validation.normalizedParams) {
      throw new AppError('BAD_REQUEST', 'Некорректные параметры стратегии для мульти-теста', {
        errors: validation.errors,
      });
    }

    let symbols: string[] = [];
    if (req.mode === 'selected') {
      symbols = Array.from(
        new Set((req.symbols ?? []).map((s) => s.trim().toUpperCase()).filter((s) => s.length >= 3)),
      ).slice(0, MAX_BATCH_SYMBOLS);
      if (symbols.length === 0) {
        throw new AppError('BAD_REQUEST', 'Выберите хотя бы одну монету для тестирования.');
      }
    } else {
      const targetCount = Math.max(2, Math.min(MAX_BATCH_SYMBOLS, Math.floor(req.randomCount ?? 10)));
      let pool: string[] = [];
      try {
        const symRes = await this.marketDataService.getSymbols(req.market);
        pool = symRes.symbols
          .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
          .map((s) => s.symbol);
      } catch {
        pool = [];
      }
      if (pool.length < targetCount) {
        pool = Array.from(new Set([...pool, ...FALLBACK_LIQUID_SYMBOLS]));
      }
      symbols = shuffleArray(pool).slice(0, Math.min(targetCount, pool.length));
    }

    this.seq += 1;
    const id = `batch-${Date.now().toString(36)}-${this.seq}`;
    const now = new Date().toISOString();

    const results: BatchCoinResultSummary[] = symbols.map((symbol) => ({
      symbol,
      status: 'pending',
      fromTime: null,
      toTime: null,
      candlesCount: 0,
    }));

    const job: BatchBacktestJobState = {
      id,
      status: 'running',
      mode: req.mode,
      strategyId: strategy.meta.id,
      strategyName: strategy.meta.name,
      market: req.market,
      timeframe: req.timeframe,
      candleLimit: req.limit,
      params: validation.normalizedParams,
      execution: { ...req.execution, excludeFormingCandle: req.execution.excludeFormingCandle ?? true },
      totalSymbols: symbols.length,
      completedCount: 0,
      failedCount: 0,
      pendingCount: symbols.length,
      progressPct: 0,
      profitableCoinsCount: 0,
      losingCoinsCount: 0,
      medianNetPnlPct: null,
      avgDrawdownPct: null,
      bestSymbol: null,
      worstSymbol: null,
      regimeSummary: emptyRegimeSummary(),
      results,
      startedAt: now,
      updatedAt: now,
    };

    this.jobs.set(id, job);
    this.coinDetails.set(id, new Map());

    void this.runBatchWorkers(job);
    return job;
  }

  private recomputeAggregates(job: BatchBacktestJobState): void {
    let completed = 0;
    let failed = 0;
    let pending = 0;
    const completedRows: BatchCoinResultSummary[] = [];

    for (const r of job.results) {
      if (r.status === 'completed' && r.metrics) {
        completed += 1;
        completedRows.push(r);
      } else if (r.status === 'failed') {
        failed += 1;
      } else if (r.status === 'pending' || r.status === 'running') {
        pending += 1;
      }
    }

    job.completedCount = completed;
    job.failedCount = failed;
    job.pendingCount = pending;
    const done = job.totalSymbols - pending;
    job.progressPct =
      job.totalSymbols > 0 ? Number(((done / job.totalSymbols) * 100).toFixed(1)) : 100;

    const returns = completedRows.map((r) => r.metrics!.netPnlPct);
    const drawdowns = completedRows.map((r) => r.metrics!.maxDrawdownPct);
    job.profitableCoinsCount = completedRows.filter((r) => r.metrics!.netPnlPct > 0).length;
    job.losingCoinsCount = completedRows.length - job.profitableCoinsCount;
    job.medianNetPnlPct = computeMedian(returns);
    job.avgDrawdownPct =
      drawdowns.length > 0
        ? Number((drawdowns.reduce((a, b) => a + b, 0) / drawdowns.length).toFixed(2))
        : null;

    if (completedRows.length > 0) {
      const sorted = [...completedRows].sort(
        (a, b) => b.metrics!.netPnlPct - a.metrics!.netPnlPct,
      );
      job.bestSymbol = sorted[0]!.symbol;
      job.worstSymbol = sorted[sorted.length - 1]!.symbol;
    } else {
      job.bestSymbol = null;
      job.worstSymbol = null;
    }

    const regimeBuckets: Record<MarketRegime, number[]> = {
      BULL_TREND: [],
      BEAR_TREND: [],
      SIDEWAYS: [],
    };
    for (const r of completedRows) {
      const reg = r.marketContext?.regime ?? 'SIDEWAYS';
      regimeBuckets[reg].push(r.metrics!.netPnlPct);
    }

    const regimeSummary = emptyRegimeSummary();
    for (const reg of ['BULL_TREND', 'BEAR_TREND', 'SIDEWAYS'] as const) {
      const vals = regimeBuckets[reg];
      regimeSummary[reg] = {
        count: vals.length,
        profitable: vals.filter((v) => v > 0).length,
        medianNetPnlPct: computeMedian(vals) ?? 0,
      };
    }
    job.regimeSummary = regimeSummary;
    job.updatedAt = new Date().toISOString();
  }

  private async runBatchWorkers(
    job: BatchBacktestJobState,
    onlyIndices?: number[],
  ): Promise<void> {
    const strategy = this.registry.get(job.strategyId);
    const detailMap = this.coinDetails.get(job.id)!;
    const queue = onlyIndices ?? job.results.map((_, i) => i);
    let cursor = 0;

    const worker = async () => {
      while (cursor < queue.length) {
        const idx = queue[cursor]!;
        cursor += 1;
        const row = job.results[idx]!;

        if (this.cancelFlags.has(job.id)) {
          row.status = 'cancelled';
          continue;
        }

        row.status = 'running';
        row.error = undefined;
        const started = Date.now();

        let lastErr: unknown = null;
        let succeeded = false;

        for (let attempt = 0; attempt <= BATCH_MAX_COIN_RETRIES; attempt++) {
          if (this.cancelFlags.has(job.id)) {
            row.status = 'cancelled';
            break;
          }
          if (attempt > 0) {
            await sleep(attempt * 1200);
          }

          try {
            const candlesRes = await this.marketDataService.getCandles({
              market: job.market,
              symbol: row.symbol,
              timeframe: job.timeframe,
              limit: job.candleLimit,
            });

            const specs = await this.marketDataService
              .getMarketSpecs(job.market, row.symbol)
              .catch(() => ({
                fees: {
                  makerFeeBps: 2,
                  takerFeeBps: 5,
                  source: 'Базовая сетка биржи (fallback)',
                  isPublicBaseTier: true,
                },
                tickSize: 0.0001,
                stepSize: 0.001,
                minQty: 0.001,
                minNotional: 5,
              }));

            const fundingHistory =
              job.execution.useExchangeFunding && candlesRes.candles.length > 0
                ? await this.marketDataService
                    .getFundingHistory({
                      market: job.market,
                      symbol: row.symbol,
                      startTimeMs: candlesRes.candles[0]!.time * 1000,
                      endTimeMs: candlesRes.candles[candlesRes.candles.length - 1]!.time * 1000,
                      limit: 500,
                    })
                    .catch(() => [])
                : [];

            const bt = runBacktest({
              strategy,
              params: job.params,
              market: job.market,
              symbol: row.symbol,
              timeframe: job.timeframe,
              candles: candlesRes.candles,
              fundingHistory,
              fundingSource:
                fundingHistory.length > 0
                  ? `История фандинга биржи (${fundingHistory.length} событий)`
                  : 'Без событий фандинга за период',
              fees: specs.fees,
              symbolRules: {
                tickSize: specs.tickSize,
                stepSize: specs.stepSize,
                minQty: specs.minQty,
                minNotional: specs.minNotional,
              },
              execution: job.execution,
            });

            const usedCandles =
              job.execution.excludeFormingCandle && candlesRes.candles.length >= 2
                ? candlesRes.candles.slice(0, -1)
                : candlesRes.candles;

            row.status = 'completed';
            row.error = undefined;
            row.fromTime = bt.snapshot.fromTime;
            row.toTime = bt.snapshot.toTime;
            row.candlesCount = bt.snapshot.candlesCount;
            row.marketContext = classifyMarketContext(usedCandles);
            row.metrics = bt.metrics;
            row.exitBreakdown = computeExitBreakdown(bt.trades);
            row.walkForward = bt.walkForward;
            row.sampleSizeWarning = bt.sampleSizeWarning;
            row.durationMs = Date.now() - started;

            detailMap.set(row.symbol, bt);
            succeeded = true;
            break;
          } catch (err) {
            lastErr = err;
          }
        }

        if (!succeeded && row.status !== 'cancelled') {
          row.status = 'failed';
          row.error = lastErr instanceof Error ? lastErr.message : 'Ошибка загрузки/расчёта монеты';
          row.durationMs = Date.now() - started;
        }

        this.recomputeAggregates(job);
        if (cursor < queue.length && !this.cancelFlags.has(job.id)) {
          await sleep(BATCH_COIN_PACING_MS);
        }
      }
    };

    const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, queue.length) }, () =>
      worker(),
    );
    await Promise.all(workers);

    this.recomputeAggregates(job);
    if (this.cancelFlags.has(job.id)) {
      job.status = 'cancelled';
    } else if (job.failedCount === 0) {
      job.status = 'completed';
    } else if (job.completedCount > 0) {
      job.status = 'completed_with_errors';
    } else {
      job.status = 'failed';
    }
    job.completedAt = new Date().toISOString();
    job.updatedAt = job.completedAt;

    // Persist complete AI-ready JSON archive to disk (`data/backtest-batches/<id>.json`)
    if (this.batchesDir) {
      try {
        const exportPayload = this.buildAiExport(job.id);
        const filePath = join(this.batchesDir, `${job.id}.json`);
        const tmpPath = `${filePath}.tmp`;
        writeFileSync(tmpPath, JSON.stringify(exportPayload, null, 2), 'utf8');
        renameSync(tmpPath, filePath);
        job.savedFilePath = filePath;
      } catch {
        // Non-fatal disk persistence warning
      }
    }
  }

  public retryFailed(id: string): BatchBacktestJobState {
    const job = this.getJob(id);
    if (job.status === 'running') {
      return job;
    }
    const retryIndices: number[] = [];
    for (let i = 0; i < job.results.length; i++) {
      const r = job.results[i]!;
      if (r.status === 'failed' || r.status === 'cancelled') {
        r.status = 'pending';
        r.error = undefined;
        retryIndices.push(i);
      }
    }
    if (retryIndices.length === 0) {
      return job;
    }
    this.cancelFlags.delete(id);
    job.status = 'running';
    job.completedAt = undefined;
    this.recomputeAggregates(job);
    void this.runBatchWorkers(job, retryIndices);
    return job;
  }

  public getJob(id: string): BatchBacktestJobState {
    const job = this.jobs.get(id);
    if (!job) {
      throw new AppError('BAD_REQUEST', `Мульти-тест "${id}" не найден`);
    }
    return job;
  }

  public cancelJob(id: string): BatchBacktestJobState {
    const job = this.getJob(id);
    this.cancelFlags.add(id);
    return job;
  }

  public getCoinDetail(id: string, symbol: string): BacktestResponse {
    this.getJob(id);
    const detail = this.coinDetails.get(id)?.get(symbol.trim().toUpperCase());
    if (!detail) {
      throw new AppError('BAD_REQUEST', `Детальный отчёт по монете ${symbol} не найден`);
    }
    return detail;
  }

  public buildAiExport(id: string): BatchBacktestAiExport {
    const job = this.getJob(id);
    const detailMap = this.coinDetails.get(id);

    return {
      exportVersion: '1.0.0',
      exportedAt: new Date().toISOString(),
      batchId: job.id,
      instructionsForAi:
        'Проанализируй результаты стратегии по всем монетам: в каких рыночных стадиях (BULL_TREND / BEAR_TREND / SIDEWAYS) и на каких монетах она зарабатывает, где и почему теряет (SL / TP / комиссии / ликвидации / флэт), оцени устойчивость по Walk-Forward OOS и предложи конкретные улучшения параметров или фильтров.',
      strategy: {
        id: job.strategyId,
        name: job.strategyName,
        params: job.params,
      },
      testSetup: {
        market: job.market,
        timeframe: job.timeframe,
        candleLimit: job.candleLimit,
        mode: job.mode,
        execution: job.execution,
      },
      aggregateSummary: {
        totalSymbols: job.totalSymbols,
        completedCount: job.completedCount,
        failedCount: job.failedCount,
        profitableCoinsCount: job.profitableCoinsCount,
        losingCoinsCount: job.losingCoinsCount,
        medianNetPnlPct: job.medianNetPnlPct,
        avgDrawdownPct: job.avgDrawdownPct,
        bestSymbol: job.bestSymbol,
        worstSymbol: job.worstSymbol,
        regimeSummary: job.regimeSummary,
      },
      coins: job.results.map((r) => {
        const detail = detailMap?.get(r.symbol);
        return {
          ...r,
          tradesCount: detail?.trades.length ?? 0,
          trades: detail?.trades ?? [],
          assumptions: detail?.assumptions ?? [],
        };
      }),
    };
  }
}
