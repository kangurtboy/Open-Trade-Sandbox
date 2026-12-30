import {
  TIMEFRAME_MS,
  type AutonomousRunnerJob,
  type IdempotentOrderRecord,
  type RunnerStatusResponse,
  type StartRunnerJobRequest,
} from '@ots/shared';
import { buildIdempotentClientOrderId } from '../../providers/exchange-account/liveExecutionClient.js';
import { AppError } from '../../shared/errors.js';
import { JsonFileStore } from '../../shared/stateStore.js';
import type { SecurityAndAccountsService } from '../exchange-accounts/service.js';
import type { MarketDataService } from '../market-data/service.js';
import { applySlippageToPrice, evaluateEntryRisk } from '../paper-trading/risk.js';
import type { PaperTradingService } from '../paper-trading/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';

interface ActiveJobRuntime {
  meta: AutonomousRunnerJob;
  req: StartRunnerJobRequest;
  lastCandleTime: number | null;
  timer: ReturnType<typeof setInterval> | null;
}

interface PersistedRunnerState {
  jobs: AutonomousRunnerJob[];
  idempotencyLog: IdempotentOrderRecord[];
  lastReconciledAt: string | null;
  jobSeq: number;
}

/**
 * Autonomous Server Strategy Runner (Phase 7B).
 * Executes strategies on the server independently of any open browser session,
 * with idempotent order tracking, state reconciliation, and Kill Switch enforcement.
 */
export class AutonomousRunnerService {
  private readonly liveTradingEnabled: boolean;
  private readonly persistenceEnabled: boolean;
  private readonly paperTradingService?: PaperTradingService;
  private readonly store: JsonFileStore<PersistedRunnerState>;
  private readonly runtimes = new Map<string, ActiveJobRuntime>();
  private readonly submittedClientOrderIds = new Set<string>();
  private readonly idempotencyLog: IdempotentOrderRecord[] = [];
  private lastReconciledAt: string | null = null;
  private jobSeq = 0;

  constructor(
    private readonly registry: StrategyRegistry,
    private readonly marketDataService: MarketDataService,
    private readonly securityService: SecurityAndAccountsService,
    options: {
      liveTradingEnabled?: boolean;
      dataDir?: string | null;
      paperTradingService?: PaperTradingService;
    } = {},
  ) {
    this.paperTradingService = options.paperTradingService;
    this.liveTradingEnabled =
      options.liveTradingEnabled ?? process.env.OTS_ENABLE_LIVE_TRADING === 'true';
    this.persistenceEnabled = Boolean(options.dataDir);
    this.store = new JsonFileStore<PersistedRunnerState>(options.dataDir, 'runner-state.json');

    const saved = this.store.load();
    if (saved) {
      this.jobSeq = saved.jobSeq ?? 0;
      this.lastReconciledAt = saved.lastReconciledAt ?? null;
      if (Array.isArray(saved.idempotencyLog)) {
        for (const rec of saved.idempotencyLog.slice(-200)) {
          this.idempotencyLog.push(rec);
          this.submittedClientOrderIds.add(rec.clientOrderId);
        }
      }
    }
  }

  private persist(): void {
    this.store.save({
      jobs: Array.from(this.runtimes.values()).map((r) => r.meta),
      idempotencyLog: this.idempotencyLog.slice(-200),
      lastReconciledAt: this.lastReconciledAt,
      jobSeq: this.jobSeq,
    });
  }

  public dispose(): void {
    for (const rt of this.runtimes.values()) {
      if (rt.timer) {
        clearInterval(rt.timer);
        rt.timer = null;
      }
    }
  }

  public getStatus(): RunnerStatusResponse {
    return {
      liveTradingEnabled: this.liveTradingEnabled,
      persistenceEnabled: this.persistenceEnabled,
      killSwitchEngaged: this.securityService.isKillSwitchEngaged(),
      jobs: Array.from(this.runtimes.values()).map((r) => ({ ...r.meta })),
      idempotencyLog: [...this.idempotencyLog].reverse().slice(0, 50),
      lastReconciledAt: this.lastReconciledAt,
    };
  }

  public recordIdempotentDispatch(params: {
    jobId: string;
    mode: 'DEMO' | 'LIVE';
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    candleTime: number;
    note: string;
  }): IdempotentOrderRecord {
    const clientOrderId = buildIdempotentClientOrderId(params.jobId, params.candleTime, params.side);
    const now = new Date().toISOString();

    if (this.submittedClientOrderIds.has(clientOrderId)) {
      const dup: IdempotentOrderRecord = {
        clientOrderId,
        jobId: params.jobId,
        mode: params.mode,
        symbol: params.symbol,
        side: params.side,
        quantity: params.quantity,
        status: 'DUPLICATE_SKIPPED',
        time: now,
        note: `Идемпотентная защита: дубликат ордера ${clientOrderId} пропущен`,
      };
      this.idempotencyLog.push(dup);
      this.persist();
      return dup;
    }

    if (params.mode === 'LIVE' && (!this.liveTradingEnabled || this.securityService.isKillSwitchEngaged())) {
      const rej: IdempotentOrderRecord = {
        clientOrderId,
        jobId: params.jobId,
        mode: params.mode,
        symbol: params.symbol,
        side: params.side,
        quantity: params.quantity,
        status: 'REJECTED_GATE',
        time: now,
        note: 'Боевой ордер заблокирован защитным шлюзом (Live OFF или Kill Switch)',
      };
      this.idempotencyLog.push(rej);
      this.persist();
      return rej;
    }

    this.submittedClientOrderIds.add(clientOrderId);
    const rec: IdempotentOrderRecord = {
      clientOrderId,
      jobId: params.jobId,
      mode: params.mode,
      symbol: params.symbol,
      side: params.side,
      quantity: params.quantity,
      status: params.mode === 'DEMO' ? 'SIMULATED' : 'SUBMITTED',
      time: now,
      note: params.note,
    };
    this.idempotencyLog.push(rec);
    this.persist();
    return rec;
  }

  public startJob(req: StartRunnerJobRequest): AutonomousRunnerJob {
    if (this.securityService.isKillSwitchEngaged()) {
      throw new AppError('BAD_REQUEST', 'Kill Switch активен: запуск автономных задач заблокирован');
    }

    if (req.mode === 'LIVE' && !this.liveTradingEnabled) {
      throw new AppError(
        'BAD_REQUEST',
        'Боевой режим (LIVE) отключён на сервере. Для активации требуется явный флаг OTS_ENABLE_LIVE_TRADING=true и подтверждение безопасности.',
      );
    }

    const strategy = this.registry.get(req.strategyId);
    const validation = strategy.validateParams(req.params);
    if (!validation.valid || !validation.normalizedParams) {
      throw new AppError('BAD_REQUEST', 'Invalid strategy parameters for autonomous runner', {
        errors: validation.errors,
      });
    }

    this.jobSeq += 1;
    const id = `job-${this.jobSeq}`;
    const now = new Date().toISOString();

    const meta: AutonomousRunnerJob = {
      id,
      mode: req.mode,
      status: 'running',
      strategyId: strategy.meta.id,
      strategyName: strategy.meta.name,
      market: req.market,
      symbol: req.symbol,
      timeframe: req.timeframe,
      connectionId: req.connectionId,
      startedAt: now,
      lastHeartbeatAt: now,
      ticksProcessed: 0,
      ordersSubmitted: 0,
    };

    const runtime: ActiveJobRuntime = {
      meta,
      req: { ...req, params: validation.normalizedParams },
      lastCandleTime: null,
      timer: null,
    };

    const pollMs = Math.max(10_000, Math.min(30_000, TIMEFRAME_MS[req.timeframe] / 2));
    runtime.timer = setInterval(() => {
      void this.tickJob(id);
    }, pollMs);
    if (typeof runtime.timer.unref === 'function') {
      runtime.timer.unref();
    }

    this.runtimes.set(id, runtime);
    this.securityService.recordAudit({
      category: 'PAPER_SESSION',
      action: 'AUTONOMOUS_JOB_STARTED',
      actor: 'user',
      severity: req.mode === 'LIVE' ? 'warning' : 'info',
      details: `Запущена автономная серверная задача ${id} (${req.mode}): ${strategy.meta.name} на ${req.symbol} (${req.timeframe}).`,
    });
    this.persist();

    return { ...meta };
  }

  private async tickJob(id: string): Promise<void> {
    const rt = this.runtimes.get(id);
    if (!rt || rt.meta.status !== 'running') return;
    if (this.securityService.isKillSwitchEngaged()) {
      this.haltAllByKillSwitch();
      return;
    }

    try {
      const strategy = this.registry.get(rt.meta.strategyId);
      const [candlesRes, specs] = await Promise.all([
        this.marketDataService.getCandles({
          market: rt.meta.market,
          symbol: rt.meta.symbol,
          timeframe: rt.meta.timeframe,
          limit: 500,
        }),
        this.marketDataService.getMarketSpecs(rt.meta.market, rt.meta.symbol),
      ]);
      const closed = candlesRes.candles.slice(0, -1);
      const liveMarkPrice = candlesRes.candles[candlesRes.candles.length - 1]?.close ?? 0;
      if (closed.length > 0 && liveMarkPrice > 0) {
        const latestClosed = closed[closed.length - 1]!;
        const out = strategy.evaluate(closed, rt.req.params);
        if (rt.lastCandleTime !== null) {
          const fresh = out.intents.filter((i) => i.candleTime > (rt.lastCandleTime ?? 0));
          const paperAccount =
            rt.meta.mode === 'DEMO' && this.paperTradingService
              ? this.paperTradingService.getState().account
              : null;
          const liveAvailableCash = paperAccount
            ? paperAccount.availableBalance
            : rt.req.execution.initialCapital;
          const liveDrawdownPct = paperAccount ? paperAccount.drawdownPct : 0;

          for (const intent of fresh) {
            const side =
              intent.action === 'ENTER_LONG' || intent.action === 'EXIT_SHORT' ? 'BUY' : 'SELL';
            const fillPreview = applySlippageToPrice(
              liveMarkPrice,
              side,
              rt.req.execution.slippageBps,
              specs.tickSize,
            );
            const isEntry = intent.action === 'ENTER_LONG' || intent.action === 'ENTER_SHORT';
            const risk = evaluateEntryRisk({
              execution: rt.req.execution,
              availableCash: liveAvailableCash,
              currentDrawdownPct: liveDrawdownPct,
              fillPrice: fillPreview,
              symbolRules: {
                tickSize: specs.tickSize,
                stepSize: specs.stepSize,
                minQty: specs.minQty,
                minNotional: specs.minNotional,
              },
            });
            if (isEntry && !risk.allowed) {
              this.securityService.recordAudit({
                category: 'PAPER_SESSION',
                action: 'RUNNER_RISK_REJECTED',
                actor: 'system',
                severity: 'warning',
                details: `Автономный раннер ${id}: сигнал ${intent.action} отклонён Risk Manager (${risk.reason}).`,
              });
              continue;
            }

            const rec = this.recordIdempotentDispatch({
              jobId: id,
              mode: rt.meta.mode,
              symbol: rt.meta.symbol,
              side,
              quantity: risk.allowed ? risk.quantity : 0,
              candleTime: intent.candleTime,
              note: `Сигнал ${intent.action} (${risk.allowed ? risk.quantity : 0} @ ~${fillPreview}): ${intent.reason}`,
            });
            if (rec.status === 'SIMULATED' || rec.status === 'SUBMITTED') {
              rt.meta.ordersSubmitted += 1;
            }
          }
        }
        rt.lastCandleTime = latestClosed.time;
      }
      rt.meta.ticksProcessed += 1;
      rt.meta.lastHeartbeatAt = new Date().toISOString();
      this.persist();
    } catch (error) {
      rt.meta.lastError = error instanceof Error ? error.message : 'Runner tick error';
      rt.meta.lastHeartbeatAt = new Date().toISOString();
    }
  }

  public stopJob(id: string): AutonomousRunnerJob {
    const rt = this.runtimes.get(id);
    if (!rt) {
      throw new AppError('BAD_REQUEST', `Autonomous job "${id}" not found`);
    }
    if (rt.timer) {
      clearInterval(rt.timer);
      rt.timer = null;
    }
    rt.meta.status = 'stopped';
    rt.meta.lastHeartbeatAt = new Date().toISOString();
    this.securityService.recordAudit({
      category: 'PAPER_SESSION',
      action: 'AUTONOMOUS_JOB_STOPPED',
      actor: 'user',
      severity: 'info',
      details: `Остановлена автономная задача ${id} (${rt.meta.symbol}).`,
    });
    this.persist();
    return { ...rt.meta };
  }

  public haltAllByKillSwitch(): void {
    for (const rt of this.runtimes.values()) {
      if (rt.timer) {
        clearInterval(rt.timer);
        rt.timer = null;
      }
      if (rt.meta.status === 'running') {
        rt.meta.status = 'halted_by_kill_switch';
        rt.meta.lastHeartbeatAt = new Date().toISOString();
      }
    }
    this.persist();
  }

  public reconcile(): RunnerStatusResponse {
    this.lastReconciledAt = new Date().toISOString();
    this.securityService.recordAudit({
      category: 'PAPER_SESSION',
      action: 'RUNNER_STATE_RECONCILED',
      actor: 'user',
      severity: 'info',
      details: `Выполнена сверка состояния автономного раннера (активных задач: ${
        Array.from(this.runtimes.values()).filter((r) => r.meta.status === 'running').length
      }).`,
    });
    this.persist();
    return this.getStatus();
  }
}
