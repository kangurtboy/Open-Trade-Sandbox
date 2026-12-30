import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type {
  Candle,
  FundingRatePoint,
  MarketSpecsResponse,
  ResearchCampaignAiReport,
  ResearchCampaignConfig,
  ResearchCampaignManifest,
  ResearchCampaignStatus,
  ResearchCampaignSummary,
  ResearchCampaignValidationResponse,
  ResearchDashboardResponse,
  ResearchErrorCategory,
  ResearchErrorRecord,
  ResearchExperimentDetail,
  ResearchExperimentSummary,
} from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import { runBacktest } from '../backtesting/engine.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import { generateCampaignAiReport } from './analyst.js';

const MAX_EXPERIMENTS_PER_CAMPAIGN = 1_000;
const RESEARCH_ENGINE_VERSION = '1.0.0';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload).digest('hex');
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmpPath, filePath);
}

function buildErrorRecord(params: {
  code: string;
  category: ResearchErrorCategory;
  message: string;
  campaignId?: string;
  experimentId?: string;
  recoveryHint?: string;
  context?: Record<string, unknown>;
}): ResearchErrorRecord {
  return {
    code: params.code,
    category: params.category,
    message: params.message,
    timestamp: new Date().toISOString(),
    ...(params.campaignId ? { campaignId: params.campaignId } : {}),
    ...(params.experimentId ? { experimentId: params.experimentId } : {}),
    ...(params.recoveryHint ? { recoveryHint: params.recoveryHint } : {}),
    ...(params.context ? { context: params.context } : {}),
  };
}

function expandParameterGrid(
  grid: Record<string, (number | string | boolean)[]>,
  defaults: Record<string, number | string | boolean>,
): Record<string, number | string | boolean>[] {
  const keys = Object.keys(grid).filter((k) => Array.isArray(grid[k]) && grid[k]!.length > 0);
  if (keys.length === 0) {
    return [{ ...defaults }];
  }

  let combos: Record<string, number | string | boolean>[] = [{ ...defaults }];
  for (const key of keys) {
    const values = grid[key]!;
    const next: Record<string, number | string | boolean>[] = [];
    for (const base of combos) {
      for (const val of values) {
        next.push({ ...base, [key]: val });
        if (next.length > MAX_EXPERIMENTS_PER_CAMPAIGN + 10) {
          return next;
        }
      }
    }
    combos = next;
  }
  return combos;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? Number(sorted[mid]!.toFixed(2))
    : Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(2));
}

/**
 * Reliable, isolated Research Campaign Manager (Phase 8B).
 * Strictly isolated from Live Trading and exchange credentials: only reads public
 * market data and executes deterministic historical backtests with checkpointing.
 */
export class ResearchLabService {
  private readonly campaignsDir: string | null;
  private readonly manifests = new Map<string, ResearchCampaignManifest>();
  private readonly experimentDetailsMem = new Map<string, ResearchExperimentDetail>();
  private readonly aiReportsMem = new Map<string, ResearchCampaignAiReport>();
  private readonly runningPromises = new Map<string, Promise<ResearchCampaignManifest>>();
  private readonly cancelFlags = new Set<string>();
  private campaignSeq = 0;

  constructor(
    private readonly registry: StrategyRegistry,
    private readonly marketDataService: MarketDataService,
    dataDir?: string | null,
  ) {
    this.campaignsDir = dataDir ? join(dataDir, 'research', 'campaigns') : null;
    if (this.campaignsDir) {
      mkdirSync(this.campaignsDir, { recursive: true });
      this.hydrateFromDisk();
    }
  }

  private getCampaignDir(campaignId: string): string | null {
    if (!this.campaignsDir) return null;
    return join(this.campaignsDir, campaignId);
  }

  private hydrateFromDisk(): void {
    if (!this.campaignsDir || !existsSync(this.campaignsDir)) return;
    const dirs = readdirSync(this.campaignsDir, { withFileTypes: true });
    for (const dirent of dirs) {
      if (!dirent.isDirectory()) continue;
      const manifestPath = join(this.campaignsDir, dirent.name, 'manifest.json');
      if (!existsSync(manifestPath)) continue;
      try {
        const raw = readFileSync(manifestPath, 'utf8');
        const manifest = JSON.parse(raw) as ResearchCampaignManifest;
        if (!manifest || typeof manifest.id !== 'string') continue;

        const seqMatch = /^cmp-(\d+)/.exec(manifest.id);
        if (seqMatch) {
          this.campaignSeq = Math.max(this.campaignSeq, Number.parseInt(seqMatch[1]!, 10));
        }

        // Crash recovery: any campaign interrupted mid-run becomes partially_completed
        // and any in-flight experiment resets to pending so resume runs cleanly without duplicates.
        if (manifest.status === 'running') {
          for (const exp of manifest.experiments) {
            if (exp.status === 'running') {
              exp.status = 'pending';
            }
          }
          this.recomputeCounts(manifest);
          manifest.status = manifest.completedCount > 0 ? 'partially_completed' : 'pending';
          manifest.updatedAt = new Date().toISOString();
          this.persistManifest(manifest);
          this.appendEvent(manifest.id, {
            event: 'CAMPAIGN_RECOVERED_AFTER_RESTART',
            status: manifest.status,
            completedCount: manifest.completedCount,
            pendingCount: manifest.pendingCount,
          });
        }

        this.manifests.set(manifest.id, manifest);
      } catch {
        // Ignore unreadable corrupted folder without crashing server startup
      }
    }
  }

  private persistManifest(manifest: ResearchCampaignManifest): void {
    const dir = this.getCampaignDir(manifest.id);
    if (!dir) return;
    mkdirSync(join(dir, 'experiments'), { recursive: true });
    atomicWriteJson(join(dir, 'manifest.json'), manifest);
  }

  private persistExperimentDetail(campaignId: string, detail: ResearchExperimentDetail): void {
    const key = `${campaignId}:${detail.id}`;
    this.experimentDetailsMem.set(key, detail);
    const dir = this.getCampaignDir(campaignId);
    if (!dir) return;
    const expDir = join(dir, 'experiments');
    mkdirSync(expDir, { recursive: true });
    atomicWriteJson(join(expDir, `${detail.id}.json`), detail);
  }

  private appendEvent(campaignId: string, payload: Record<string, unknown>): void {
    const dir = this.getCampaignDir(campaignId);
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const line = JSON.stringify({ ts: new Date().toISOString(), ...payload });
    appendFileSync(join(dir, 'events.jsonl'), `${line}\n`, 'utf8');
  }

  private recomputeCounts(manifest: ResearchCampaignManifest): void {
    let completed = 0;
    let failed = 0;
    let skipped = 0;
    let pending = 0;
    for (const exp of manifest.experiments) {
      if (exp.status === 'completed') completed += 1;
      else if (exp.status === 'failed') failed += 1;
      else if (exp.status === 'skipped_duplicate') skipped += 1;
      else if (exp.status === 'pending' || exp.status === 'running') pending += 1;
    }
    manifest.totalExperiments = manifest.experiments.length;
    manifest.completedCount = completed;
    manifest.failedCount = failed;
    manifest.skippedCount = skipped;
    manifest.pendingCount = pending;
    const done = manifest.totalExperiments - pending;
    manifest.progressPct =
      manifest.totalExperiments > 0
        ? Number(((done / manifest.totalExperiments) * 100).toFixed(1))
        : 100;
  }

  public validateCampaignConfig(config: ResearchCampaignConfig): ResearchCampaignValidationResponse {
    const errors: ResearchErrorRecord[] = [];
    const warnings: string[] = [];

    let strategy;
    try {
      strategy = this.registry.get(config.strategyId);
    } catch {
      errors.push(
        buildErrorRecord({
          code: 'STRATEGY_NOT_FOUND',
          category: 'STRATEGY',
          message: `Стратегия "${config.strategyId}" не найдена в реестре.`,
        }),
      );
      return { valid: false, totalCombinations: 0, errors, warnings };
    }

    const uniqueSymbols = Array.from(
      new Set(config.symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)),
    );
    const uniqueTimeframes = Array.from(new Set(config.timeframes));

    if (uniqueSymbols.length === 0) {
      errors.push(
        buildErrorRecord({
          code: 'MISSING_SYMBOLS',
          category: 'DATA',
          message: 'Укажите хотя бы одну торговую пару для исследовательской кампании.',
        }),
      );
    }

    if (uniqueTimeframes.length === 0) {
      errors.push(
        buildErrorRecord({
          code: 'MISSING_TIMEFRAMES',
          category: 'DATA',
          message: 'Укажите хотя бы один таймфрейм.',
        }),
      );
    }

    if (config.candleLimit < strategy.meta.minWarmupCandles) {
      errors.push(
        buildErrorRecord({
          code: 'INSUFFICIENT_WARMUP',
          category: 'STRATEGY',
          message: `Глубина ${config.candleLimit} свечей меньше минимального прогрева стратегии (${strategy.meta.minWarmupCandles} свечей).`,
          recoveryHint: `Увеличьте глубину истории минимум до ${Math.max(150, strategy.meta.minWarmupCandles * 3)} свечей.`,
        }),
      );
    } else if (config.candleLimit < 200) {
      warnings.push(
        `Малая глубина истории (${config.candleLimit} свечей): Walk-Forward OOS и статистика могут быть ненадёжными (рекомендуется >= 500 свечей).`,
      );
    }

    if (config.execution.takerFeeBpsOverride === 0 && config.execution.makerFeeBpsOverride === 0) {
      warnings.push(
        'Комиссии принудительно обнулены (0 bps): результаты будут завышены по сравнению с реальной биржей.',
      );
    }

    const defaults: Record<string, number | string | boolean> = {};
    for (const field of strategy.meta.paramsSchema) {
      defaults[field.key] = field.defaultValue;
    }

    const paramCombos = expandParameterGrid(config.parameterGrid, defaults);
    const validParamCombos: Record<string, number | string | boolean>[] = [];
    let invalidParamCount = 0;

    for (const combo of paramCombos) {
      const check = strategy.validateParams(combo);
      if (check.valid && check.normalizedParams) {
        validParamCombos.push(check.normalizedParams);
      } else {
        invalidParamCount += 1;
      }
    }

    if (validParamCombos.length === 0) {
      errors.push(
        buildErrorRecord({
          code: 'NO_VALID_PARAM_COMBINATIONS',
          category: 'STRATEGY',
          message: 'Ни одна комбинация параметров в сетке не прошла валидацию стратегии.',
          recoveryHint: 'Проверьте ограничения параметров (например, fastPeriod < slowPeriod).',
        }),
      );
    } else if (invalidParamCount > 0) {
      warnings.push(
        `Пропущено невалидных комбинаций параметров (например, fast >= slow): ${invalidParamCount}.`,
      );
    }

    const totalCombinations =
      uniqueSymbols.length * uniqueTimeframes.length * validParamCombos.length;

    if (totalCombinations > MAX_EXPERIMENTS_PER_CAMPAIGN) {
      errors.push(
        buildErrorRecord({
          code: 'CAMPAIGN_TOO_LARGE',
          category: 'RESEARCH',
          message: `Количество экспериментов (${totalCombinations}) превышает безопасный лимит (${MAX_EXPERIMENTS_PER_CAMPAIGN}).`,
          recoveryHint: 'Сузьте сетку параметров или разделите активы на 2 отдельные кампании.',
        }),
      );
    } else if (totalCombinations > 200) {
      warnings.push(
        `Крупная кампания (${totalCombinations} экспериментов): выполнение займёт больше времени и места на диске.`,
      );
    }

    return {
      valid: errors.length === 0,
      totalCombinations,
      errors,
      warnings,
    };
  }

  public createCampaign(config: ResearchCampaignConfig): ResearchCampaignManifest {
    const validation = this.validateCampaignConfig(config);
    if (!validation.valid) {
      throw new AppError(
        'BAD_REQUEST',
        validation.errors[0]?.message ?? 'Некорректная конфигурация исследовательской кампании',
        { errors: validation.errors },
      );
    }

    const strategy = this.registry.get(config.strategyId);
    const defaults: Record<string, number | string | boolean> = {};
    for (const field of strategy.meta.paramsSchema) {
      defaults[field.key] = field.defaultValue;
    }

    const uniqueSymbols = Array.from(
      new Set(config.symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)),
    );
    const uniqueTimeframes = Array.from(new Set(config.timeframes));
    const rawCombos = expandParameterGrid(config.parameterGrid, defaults);
    const validCombos: Record<string, number | string | boolean>[] = [];
    for (const combo of rawCombos) {
      const check = strategy.validateParams(combo);
      if (check.valid && check.normalizedParams) {
        validCombos.push(check.normalizedParams);
      }
    }

    this.campaignSeq += 1;
    const id = `cmp-${String(this.campaignSeq).padStart(4, '0')}`;
    const now = new Date().toISOString();
    const executionConfig = {
      ...config.execution,
      excludeFormingCandle: config.execution.excludeFormingCandle ?? true,
    };

    const experiments: ResearchExperimentSummary[] = [];
    const seenKeys = new Set<string>();
    let expSeq = 0;

    for (const symbol of uniqueSymbols) {
      for (const timeframe of uniqueTimeframes) {
        for (const params of validCombos) {
          expSeq += 1;
          const expId = `EXP-${String(expSeq).padStart(4, '0')}`;
          const dedupeKey = sha256Hex(
            canonicalJson({
              strategyId: strategy.meta.id,
              strategyVersion: strategy.meta.version,
              market: config.market,
              symbol,
              timeframe,
              candleLimit: config.candleLimit,
              params,
              engineVersion: RESEARCH_ENGINE_VERSION,
              execution: executionConfig,
            }),
          ).slice(0, 24);

          const isDuplicate = seenKeys.has(dedupeKey);
          seenKeys.add(dedupeKey);

          experiments.push({
            id: expId,
            dedupeKey,
            status: isDuplicate ? 'skipped_duplicate' : 'pending',
            symbol,
            timeframe,
            params,
            strategyVersion: strategy.meta.version,
            engineVersion: RESEARCH_ENGINE_VERSION,
            attempts: 0,
          });
        }
      }
    }

    const manifest: ResearchCampaignManifest = {
      id,
      name: config.name.trim() || `${strategy.meta.name} (${uniqueSymbols.join(', ')})`,
      ...(config.description?.trim() ? { description: config.description.trim() } : {}),
      status: 'pending',
      config: {
        ...config,
        symbols: uniqueSymbols,
        timeframes: uniqueTimeframes,
        execution: executionConfig,
        maxRetries: Math.max(0, Math.min(3, config.maxRetries ?? 1)),
      },
      createdAt: now,
      updatedAt: now,
      totalExperiments: experiments.length,
      completedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      pendingCount: 0,
      progressPct: 0,
      experiments,
      errors: [],
      warnings: validation.warnings,
      hasAiReport: false,
    };

    this.recomputeCounts(manifest);
    this.manifests.set(id, manifest);
    this.persistManifest(manifest);
    this.appendEvent(id, {
      event: 'CAMPAIGN_CREATED',
      totalExperiments: manifest.totalExperiments,
      warnings: manifest.warnings,
    });

    return manifest;
  }

  public startOrResumeCampaign(campaignId: string): ResearchCampaignManifest {
    const manifest = this.manifests.get(campaignId);
    if (!manifest) {
      throw new AppError('BAD_REQUEST', `Исследовательская кампания "${campaignId}" не найдена`);
    }
    if (this.runningPromises.has(campaignId)) {
      return manifest;
    }

    // Re-queue failed/cancelled experiments if resuming an incomplete campaign; NEVER re-run completed ones!
    for (const exp of manifest.experiments) {
      if (exp.status === 'failed' || exp.status === 'cancelled') {
        exp.status = 'pending';
        exp.error = undefined;
      }
    }
    this.cancelFlags.delete(campaignId);
    manifest.status = 'running';
    manifest.startedAt = manifest.startedAt ?? new Date().toISOString();
    manifest.updatedAt = new Date().toISOString();
    this.recomputeCounts(manifest);
    this.persistManifest(manifest);

    const promise = this.executeCampaignLoop(manifest).finally(() => {
      this.runningPromises.delete(campaignId);
    });
    this.runningPromises.set(campaignId, promise);

    return manifest;
  }

  public async waitForCampaign(campaignId: string): Promise<ResearchCampaignManifest> {
    const active = this.runningPromises.get(campaignId);
    if (active) {
      return active;
    }
    const manifest = this.manifests.get(campaignId);
    if (!manifest) {
      throw new AppError('BAD_REQUEST', `Исследовательская кампания "${campaignId}" не найдена`);
    }
    return manifest;
  }

  public cancelCampaign(campaignId: string): ResearchCampaignManifest {
    const manifest = this.manifests.get(campaignId);
    if (!manifest) {
      throw new AppError('BAD_REQUEST', `Исследовательская кампания "${campaignId}" не найдена`);
    }
    this.cancelFlags.add(campaignId);
    if (!this.runningPromises.has(campaignId) && manifest.status === 'pending') {
      for (const exp of manifest.experiments) {
        if (exp.status === 'pending') exp.status = 'cancelled';
      }
      manifest.status = 'cancelled';
      manifest.updatedAt = new Date().toISOString();
      this.recomputeCounts(manifest);
      this.persistManifest(manifest);
    }
    return manifest;
  }

  public deleteCampaign(campaignId: string): { deleted: boolean } {
    const manifest = this.manifests.get(campaignId);
    if (!manifest) {
      throw new AppError('BAD_REQUEST', `Исследовательская кампания "${campaignId}" не найдена`);
    }
    if (this.runningPromises.has(campaignId)) {
      throw new AppError(
        'BAD_REQUEST',
        'Нельзя удалить выполняющуюся кампанию — сначала отмените её.',
      );
    }
    this.manifests.delete(campaignId);
    for (const key of Array.from(this.experimentDetailsMem.keys())) {
      if (key.startsWith(`${campaignId}:`)) {
        this.experimentDetailsMem.delete(key);
      }
    }
    const dir = this.getCampaignDir(campaignId);
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
    return { deleted: true };
  }

  private async executeCampaignLoop(
    manifest: ResearchCampaignManifest,
  ): Promise<ResearchCampaignManifest> {
    const strategy = this.registry.get(manifest.config.strategyId);
    const maxRetries = manifest.config.maxRetries ?? 1;

    // Cache fetched datasets per (symbol, timeframe) inside this campaign run
    // so 100 parameter combinations on BTCUSDT 1h fetch candles & funding ONCE.
    const datasetCache = new Map<
      string,
      {
        candles: Candle[];
        datasetHash: string;
        fundingHistory: FundingRatePoint[];
        fundingSource: string;
        specs: MarketSpecsResponse;
      }
    >();

    for (const exp of manifest.experiments) {
      if (exp.status === 'completed' || exp.status === 'skipped_duplicate') {
        continue;
      }

      if (this.cancelFlags.has(manifest.id)) {
        exp.status = 'cancelled';
        continue;
      }

      exp.status = 'running';
      const expStarted = Date.now();
      let succeeded = false;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (this.cancelFlags.has(manifest.id)) {
          exp.status = 'cancelled';
          break;
        }
        exp.attempts += 1;

        try {
          const dsKey = `${exp.symbol}:${exp.timeframe}`;
          let ds = datasetCache.get(dsKey);
          if (!ds) {
            const [candlesRes, specs] = await Promise.all([
              this.marketDataService.getCandles({
                market: manifest.config.market,
                symbol: exp.symbol,
                timeframe: exp.timeframe,
                limit: manifest.config.candleLimit,
              }),
              this.marketDataService.getMarketSpecs(manifest.config.market, exp.symbol),
            ]);

            let fundingHistory: FundingRatePoint[] = [];
            let fundingSource = 'Фандинг отключён в настройках кампании';
            if (manifest.config.execution.useExchangeFunding && candlesRes.candles.length > 0) {
              const startTimeMs = candlesRes.candles[0]!.time * 1000;
              const endTimeMs = candlesRes.candles[candlesRes.candles.length - 1]!.time * 1000;
              fundingHistory = await this.marketDataService
                .getFundingHistory({
                  market: manifest.config.market,
                  symbol: exp.symbol,
                  startTimeMs,
                  endTimeMs,
                  limit: 500,
                })
                .catch(() => []);
              fundingSource =
                fundingHistory.length > 0
                  ? `История фандинга биржи (${fundingHistory.length} событий)`
                  : 'История фандинга биржи недоступна за период (0 событий)';
            }

            const datasetHash = sha256Hex(
              JSON.stringify(
                candlesRes.candles.map((c) => [c.time, c.open, c.high, c.low, c.close, c.volume]),
              ),
            ).slice(0, 16);

            ds = {
              candles: candlesRes.candles,
              datasetHash,
              fundingHistory,
              fundingSource,
              specs,
            };
            datasetCache.set(dsKey, ds);
          }

          const bt = runBacktest({
            strategy,
            params: exp.params,
            market: manifest.config.market,
            symbol: exp.symbol,
            timeframe: exp.timeframe,
            candles: ds.candles,
            fundingHistory: ds.fundingHistory,
            fundingSource: ds.fundingSource,
            fees: ds.specs.fees,
            symbolRules: {
              tickSize: ds.specs.tickSize,
              stepSize: ds.specs.stepSize,
              minQty: ds.specs.minQty,
              minNotional: ds.specs.minNotional,
            },
            execution: manifest.config.execution,
          });

          exp.status = 'completed';
          exp.datasetHash = ds.datasetHash;
          exp.candlesCount = bt.snapshot.candlesCount;
          exp.fromTime = bt.snapshot.fromTime;
          exp.toTime = bt.snapshot.toTime;
          exp.metrics = bt.metrics;
          exp.walkForward = bt.walkForward;
          exp.sampleSizeWarning = bt.sampleSizeWarning;
          exp.dataQuality = bt.dataQuality;
          exp.durationMs = Date.now() - expStarted;
          exp.completedAt = new Date().toISOString();
          exp.error = undefined;

          const detail: ResearchExperimentDetail = {
            ...exp,
            snapshot: bt.snapshot,
            trades: bt.trades,
            equityCurve: bt.equityCurve,
            dataGaps: bt.dataGaps,
            riskRejections: bt.riskRejections,
            assumptions: bt.assumptions,
          };
          this.persistExperimentDetail(manifest.id, detail);
          succeeded = true;
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const category: ResearchErrorCategory =
            err instanceof AppError &&
            (err.code === 'UPSTREAM_TIMEOUT' ||
              err.code === 'UPSTREAM_ERROR' ||
              err.code === 'SYMBOL_NOT_FOUND' ||
              err.code === 'INVALID_UPSTREAM_DATA')
              ? 'DATA'
              : 'RESEARCH';

          const errRec = buildErrorRecord({
            code: err instanceof AppError ? err.code : 'EXPERIMENT_FAILED',
            category,
            message: msg,
            campaignId: manifest.id,
            experimentId: exp.id,
            recoveryHint:
              category === 'DATA'
                ? 'Проверьте доступность пары на бирже и повторите запуск (Resume).'
                : 'Проверьте параметры стратегии и диагностический лог.',
            context: { symbol: exp.symbol, timeframe: exp.timeframe, attempt: attempt + 1 },
          });

          if (attempt >= maxRetries) {
            exp.status = 'failed';
            exp.error = errRec;
            exp.durationMs = Date.now() - expStarted;
            manifest.errors.push(errRec);
            this.appendEvent(manifest.id, { event: 'EXPERIMENT_FAILED', error: errRec });
          }
        }
      }

      if (succeeded) {
        this.appendEvent(manifest.id, {
          event: 'EXPERIMENT_COMPLETED',
          experimentId: exp.id,
          symbol: exp.symbol,
          timeframe: exp.timeframe,
          netPnlPct: exp.metrics?.netPnlPct,
        });
      }

      // Checkpoint after each experiment (or yield event loop so server stays responsive)
      manifest.updatedAt = new Date().toISOString();
      this.recomputeCounts(manifest);
      this.persistManifest(manifest);
      await new Promise((resolve) => setImmediate(resolve));
    }

    // Final campaign disposition
    this.recomputeCounts(manifest);
    let finalStatus: ResearchCampaignStatus;
    if (this.cancelFlags.has(manifest.id)) {
      finalStatus = 'cancelled';
    } else if (manifest.failedCount === 0 && manifest.pendingCount === 0) {
      finalStatus = 'completed';
    } else if (manifest.completedCount > 0 && manifest.failedCount > 0) {
      finalStatus = 'completed_with_errors';
    } else if (manifest.completedCount === 0 && manifest.failedCount > 0) {
      finalStatus = 'failed';
    } else {
      finalStatus = 'partially_completed';
    }

    manifest.status = finalStatus;
    manifest.updatedAt = new Date().toISOString();
    if (finalStatus === 'completed' || finalStatus === 'completed_with_errors' || finalStatus === 'failed') {
      manifest.completedAt = manifest.updatedAt;
    }
    this.persistManifest(manifest);
    this.appendEvent(manifest.id, {
      event: 'CAMPAIGN_FINISHED',
      status: manifest.status,
      completedCount: manifest.completedCount,
      failedCount: manifest.failedCount,
    });
    return manifest;
  }

  public getCampaign(campaignId: string): ResearchCampaignManifest {
    const manifest = this.manifests.get(campaignId);
    if (!manifest) {
      throw new AppError('BAD_REQUEST', `Исследовательская кампания "${campaignId}" не найдена`);
    }
    return manifest;
  }

  public getExperimentDetail(campaignId: string, expId: string): ResearchExperimentDetail {
    const key = `${campaignId}:${expId}`;
    const mem = this.experimentDetailsMem.get(key);
    if (mem) return mem;

    const dir = this.getCampaignDir(campaignId);
    if (dir) {
      const filePath = join(dir, 'experiments', `${expId}.json`);
      if (existsSync(filePath)) {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as ResearchExperimentDetail;
        this.experimentDetailsMem.set(key, parsed);
        return parsed;
      }
    }

    throw new AppError('BAD_REQUEST', `Эксперимент "${expId}" в кампании "${campaignId}" не найден`);
  }

  public analyzeCampaign(campaignId: string): ResearchCampaignAiReport {
    const manifest = this.getCampaign(campaignId);
    const report = generateCampaignAiReport(manifest, (expId) => {
      try {
        return this.getExperimentDetail(campaignId, expId);
      } catch {
        return null;
      }
    });

    this.aiReportsMem.set(campaignId, report);
    manifest.hasAiReport = true;
    manifest.updatedAt = new Date().toISOString();
    this.persistManifest(manifest);

    const dir = this.getCampaignDir(campaignId);
    if (dir) {
      mkdirSync(dir, { recursive: true });
      atomicWriteJson(join(dir, 'ai-report.json'), report);
    }
    this.appendEvent(campaignId, {
      event: 'AI_REPORT_GENERATED',
      confidence: report.confidence.level,
      score: report.confidence.score,
      riskFlagsCount: report.riskFlags.length,
    });
    return report;
  }

  public getCampaignAiReport(campaignId: string): ResearchCampaignAiReport {
    this.getCampaign(campaignId);
    const mem = this.aiReportsMem.get(campaignId);
    if (mem) return mem;

    const dir = this.getCampaignDir(campaignId);
    if (dir) {
      const filePath = join(dir, 'ai-report.json');
      if (existsSync(filePath)) {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as ResearchCampaignAiReport;
        this.aiReportsMem.set(campaignId, parsed);
        return parsed;
      }
    }

    throw new AppError(
      'BAD_REQUEST',
      `ИИ-отчёт для кампании "${campaignId}" ещё не сгенерирован. Запустите анализ.`,
    );
  }

  public getDashboard(): ResearchDashboardResponse {
    const all = Array.from(this.manifests.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );

    let activeCampaigns = 0;
    let completedCampaigns = 0;
    let failedCampaigns = 0;
    let totalExperimentsRun = 0;
    let pendingAiAnalysis = 0;

    const campaigns: ResearchCampaignSummary[] = all.map((m) => {
      if (m.status === 'running' || m.status === 'pending') activeCampaigns += 1;
      else if (m.status === 'completed' || m.status === 'completed_with_errors') completedCampaigns += 1;
      else if (m.status === 'failed') failedCampaigns += 1;

      totalExperimentsRun += m.completedCount + m.failedCount;
      if ((m.status === 'completed' || m.status === 'completed_with_errors') && !m.hasAiReport) {
        pendingAiAnalysis += 1;
      }

      const returns = m.experiments
        .filter((e) => e.status === 'completed' && e.metrics !== undefined)
        .map((e) => e.metrics!.netPnlPct);

      return {
        id: m.id,
        name: m.name,
        ...(m.description ? { description: m.description } : {}),
        strategyId: m.config.strategyId,
        market: m.config.market,
        symbolsCount: m.config.symbols.length,
        timeframesCount: m.config.timeframes.length,
        status: m.status,
        totalExperiments: m.totalExperiments,
        completedCount: m.completedCount,
        failedCount: m.failedCount,
        skippedCount: m.skippedCount,
        pendingCount: m.pendingCount,
        progressPct: m.progressPct,
        bestNetPnlPct: returns.length > 0 ? Math.max(...returns) : null,
        medianNetPnlPct: computeMedian(returns),
        hasAiReport: m.hasAiReport,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        ...(m.completedAt ? { completedAt: m.completedAt } : {}),
      };
    });

    return {
      stats: {
        totalCampaigns: all.length,
        activeCampaigns,
        completedCampaigns,
        failedCampaigns,
        totalExperimentsRun,
        pendingAiAnalysis,
      },
      campaigns,
    };
  }
}
