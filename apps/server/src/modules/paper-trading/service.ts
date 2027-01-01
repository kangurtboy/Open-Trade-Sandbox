import {
  TIMEFRAME_MS,
  type FundingRatePoint,
  type PaperReconciliationResponse,
  type PaperStartSessionRequest,
  type PaperStateResponse,
  type PaperStopBehavior,
  type PaperTickResponse,
  type Timeframe,
} from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import { JsonFileStore } from '../../shared/stateStore.js';
import { runBacktest } from '../backtesting/engine.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import { PaperTradingEngine, type PersistedPaperEngineState } from './engine.js';

const PAPER_WARMUP_CANDLES = 500;
const MAX_CONSECUTIVE_TICK_ERRORS = 5;

function getPollIntervalMs(timeframe: Timeframe): number {
  const tfMs = TIMEFRAME_MS[timeframe];
  if (tfMs <= 60_000) return 5_000;
  if (tfMs <= 5 * 60_000) return 10_000;
  return 15_000;
}

export class PaperTradingService {
  private readonly engine: PaperTradingEngine;
  private readonly store: JsonFileStore<PersistedPaperEngineState>;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isTicking = false;
  private consecutiveErrors = 0;
  private isKillSwitchEngaged: () => boolean = () => false;

  constructor(
    private readonly registry: StrategyRegistry,
    private readonly marketDataService: MarketDataService,
    initialCapital = 100,
    dataDir?: string | null,
  ) {
    this.engine = new PaperTradingEngine(initialCapital);
    this.store = new JsonFileStore<PersistedPaperEngineState>(dataDir, 'paper-state.json');

    // Hydrate persisted DEMO account & auto-resume running session after server restart
    const saved = this.store.load();
    if (saved) {
      this.engine.importState(saved);
      const restoredSession = this.engine.getSession();
      if (restoredSession && restoredSession.status === 'running') {
        this.startPolling(restoredSession.timeframe);
      }
    }
  }

  private persist(): void {
    this.store.save(this.engine.exportState());
  }

  public setKillSwitchCheck(fn: () => boolean): void {
    this.isKillSwitchEngaged = fn;
  }

  private clearTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private startPolling(timeframe: Timeframe): void {
    this.clearTimer();
    const intervalMs = getPollIntervalMs(timeframe);
    this.pollTimer = setInterval(() => {
      const session = this.engine.getSession();
      if (!session || session.status !== 'running') {
        this.clearTimer();
        return;
      }
      if (this.isKillSwitchEngaged()) {
        this.clearTimer();
        return;
      }
      void this.tickNow().catch(() => {
        // Transient errors are counted inside tickNow(); keep polling until threshold
      });
    }, intervalMs);

    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  public dispose(): void {
    this.clearTimer();
  }

  public getState(): PaperStateResponse {
    return this.engine.getState();
  }

  public async startSession(req: PaperStartSessionRequest): Promise<PaperTickResponse> {
    if (this.isKillSwitchEngaged()) {
      throw new AppError(
        'BAD_REQUEST',
        'Kill Switch активен: запуск новых сессий заблокирован до ручного снятия Kill Switch',
      );
    }

    const strategy = this.registry.get(req.strategyId);
    const validation = strategy.validateParams(req.params);
    if (!validation.valid || !validation.normalizedParams) {
      throw new AppError('BAD_REQUEST', 'Invalid strategy parameters for DEMO session', {
        errors: validation.errors,
      });
    }

    const specs = await this.marketDataService.getMarketSpecs(req.market, req.symbol);
    const sessionParams = { ...validation.normalizedParams };

    // Pin Grid Strategy anchorPrice at session start so sliding candle window never shifts grid levels!
    if (req.strategyId === 'grid-trading' && Number(sessionParams.anchorPrice ?? 0) <= 0) {
      const latestRes = await this.marketDataService.getCandles({
        market: specs.market,
        symbol: specs.symbol,
        timeframe: req.timeframe,
        limit: 2,
      });
      const latestCandle = latestRes.candles[latestRes.candles.length - 1];
      if (latestCandle && latestCandle.close > 0) {
        sessionParams.anchorPrice = latestCandle.close;
      }
    }

    this.consecutiveErrors = 0;
    this.engine.startSession({
      strategy,
      params: sessionParams,
      market: specs.market,
      symbol: specs.symbol,
      timeframe: req.timeframe,
      execution: req.execution,
      stopBehavior: req.stopBehavior ?? 'CLOSE_POSITIONS',
      exchangeSnapshot: specs,
      resetAccount: req.resetAccount,
    });
    this.persist();

    // Perform an immediate initial tick so live mark price, watermark & overlays are populated
    const tickResult = await this.tickNow();
    this.startPolling(req.timeframe);
    return tickResult;
  }

  public pauseSession(): PaperStateResponse {
    this.clearTimer();
    const res = this.engine.pauseSession();
    this.persist();
    return res;
  }

  public resumeSession(): PaperStateResponse {
    if (this.isKillSwitchEngaged()) {
      throw new AppError(
        'BAD_REQUEST',
        'Kill Switch активен: возобновление сессии заблокировано до ручного снятия Kill Switch',
      );
    }
    this.consecutiveErrors = 0;
    const state = this.engine.resumeSession();
    this.persist();
    if (state.session?.status === 'running') {
      this.startPolling(state.session.timeframe);
    }
    return state;
  }

  public async stopSession(stopBehavior?: PaperStopBehavior): Promise<PaperStateResponse> {
    this.clearTimer();
    const session = this.engine.getSession();
    if (!session) return this.engine.getState();

    let markPrice: number | undefined;
    const effectiveBehavior = stopBehavior ?? session.stopBehavior;
    if (effectiveBehavior === 'CLOSE_POSITIONS') {
      try {
        const candlesRes = await this.marketDataService.getCandles({
          market: session.market,
          symbol: session.symbol,
          timeframe: session.timeframe,
          limit: 2,
        });
        const latest = candlesRes.candles[candlesRes.candles.length - 1];
        if (latest) markPrice = latest.close;
      } catch {
        // Fallback to last known mark price on the open position
      }
    }

    const res = this.engine.stopSession(effectiveBehavior, markPrice);
    this.persist();
    return res;
  }

  public async closePosition(symbol: string): Promise<PaperStateResponse> {
    const state = this.engine.getState();
    const pos = state.positions.find((p) => p.symbol === symbol);
    if (!pos) {
      throw new AppError('BAD_REQUEST', `No open DEMO position for symbol ${symbol}`);
    }

    let markPrice = pos.markPrice;
    try {
      const candlesRes = await this.marketDataService.getCandles({
        market: pos.market,
        symbol: pos.symbol,
        timeframe: '1m',
        limit: 2,
      });
      const latest = candlesRes.candles[candlesRes.candles.length - 1];
      if (latest) markPrice = latest.close;
    } catch {
      // Fallback to last known mark price
    }

    const res = this.engine.closePositionManual(symbol, markPrice);
    this.persist();
    return res;
  }

  public resetAccount(initialCapital = 100): PaperStateResponse {
    this.clearTimer();
    this.consecutiveErrors = 0;
    const res = this.engine.resetAccount(initialCapital);
    this.persist();
    return res;
  }

  public clearHistory(): PaperStateResponse {
    const res = this.engine.clearHistory();
    this.persist();
    return res;
  }

  public async tickNow(): Promise<PaperTickResponse> {
    const session = this.engine.getSession();
    if (!session) {
      return {
        ...this.engine.getState(),
        eventsProcessed: 0,
        intents: [],
        overlays: [],
        priceLines: [],
      };
    }

    if (this.isTicking) {
      return {
        ...this.engine.getState(),
        eventsProcessed: 0,
        intents: [],
        overlays: [],
        priceLines: [],
      };
    }

    this.isTicking = true;
    try {
      const strategy = this.registry.get(session.strategyId);
      const candlesRes = await this.marketDataService.getCandles({
        market: session.market,
        symbol: session.symbol,
        timeframe: session.timeframe,
        limit: PAPER_WARMUP_CANDLES,
      });

      let fundingHistory: FundingRatePoint[] = [];
      if (session.execution.useExchangeFunding) {
        try {
          fundingHistory = await this.marketDataService.getFundingHistory({
            market: session.market,
            symbol: session.symbol,
            limit: 10,
          });
        } catch {
          fundingHistory = [];
        }
      }

      const tickRes = this.engine.processTick({
        strategy,
        candles: candlesRes.candles,
        fundingHistory,
      });

      this.consecutiveErrors = 0;
      this.persist();
      return tickRes;
    } catch (error) {
      this.consecutiveErrors += 1;
      const msg = error instanceof Error ? error.message : 'Ошибка обновления рыночных данных DEMO';
      if (this.consecutiveErrors >= MAX_CONSECUTIVE_TICK_ERRORS) {
        this.clearTimer();
        this.engine.recordSessionError(
          `Остановлено после ${this.consecutiveErrors} сбоев API подряд: ${msg}`,
        );
      } else {
        // Keep session alive & polling through transient network/exchange timeouts!
        this.engine.recordTransientError(
          `Временный сбой API (${this.consecutiveErrors}/${MAX_CONSECUTIVE_TICK_ERRORS}): ${msg}`,
        );
      }
      this.persist();
      throw error;
    } finally {
      this.isTicking = false;
    }
  }

  /**
   * Reconciles live DEMO Paper Trading trades against a deterministic Backtest
   * over the exact same strategy, parameters, and historical window.
   */
  public async reconcileWithBacktest(): Promise<PaperReconciliationResponse> {
    const state = this.engine.getState();
    const session = state.session;
    if (!session) {
      throw new AppError('BAD_REQUEST', 'Нет активной или завершённой DEMO-сессии для сверки');
    }

    const strategy = this.registry.get(session.strategyId);
    const candlesRes = await this.marketDataService.getCandles({
      market: session.market,
      symbol: session.symbol,
      timeframe: session.timeframe,
      limit: PAPER_WARMUP_CANDLES,
    });

    const bt = runBacktest({
      strategy,
      params: session.params,
      market: session.market,
      symbol: session.symbol,
      timeframe: session.timeframe,
      candles: candlesRes.candles,
      fundingHistory: [],
      fundingSource: 'Сверка DEMO (без исторического фандинга)',
      fees: session.exchangeSnapshot.fees,
      symbolRules: {
        tickSize: session.exchangeSnapshot.tickSize,
        stepSize: session.exchangeSnapshot.stepSize,
        minQty: session.exchangeSnapshot.minQty,
        minNotional: session.exchangeSnapshot.minNotional,
      },
      execution: { ...session.execution, excludeFormingCandle: true },
    });

    const startedSec = Math.floor(Date.parse(session.startedAt) / 1000);
    const btSessionTrades = bt.trades.filter((t) => t.entryTime >= startedSec - 60);
    const backtestNetPnl = Number(
      btSessionTrades.reduce((acc, t) => acc + t.netPnl, 0).toFixed(4),
    );
    const paperRealizedNetPnl = Number(
      state.trades.reduce((acc, t) => acc + t.netPnl, 0).toFixed(4),
    );
    const pnlDriftUsdt = Number((paperRealizedNetPnl - backtestNetPnl).toFixed(4));

    return {
      sessionId: session.id,
      symbol: session.symbol,
      timeframe: session.timeframe,
      fromTime: bt.snapshot.fromTime,
      toTime: bt.snapshot.toTime,
      candlesCount: bt.snapshot.candlesCount,
      paperTradesCount: state.trades.length,
      backtestTradesCount: btSessionTrades.length,
      paperRealizedNetPnl,
      backtestNetPnl,
      pnlDriftUsdt,
      note:
        Math.abs(pnlDriftUsdt) < 0.01 && state.trades.length === btSessionTrades.length
          ? 'Полное совпадение DEMO и теоретического бэктеста за период сессии.'
          : 'Расхождение отражает разницу между входом по живой markPrice (DEMO) и ценой открытия следующей свечи (Backtest).',
    };
  }
}
