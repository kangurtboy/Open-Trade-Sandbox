import {
  TIMEFRAME_MS,
  type FundingRatePoint,
  type PaperStartSessionRequest,
  type PaperStateResponse,
  type PaperStopBehavior,
  type PaperTickResponse,
  type Timeframe,
} from '@ots/shared';
import { AppError } from '../../shared/errors.js';
import type { MarketDataService } from '../market-data/service.js';
import type { StrategyRegistry } from '../strategy-catalog/registry.js';
import { PaperTradingEngine } from './engine.js';

function getPollIntervalMs(timeframe: Timeframe): number {
  const tfMs = TIMEFRAME_MS[timeframe];
  if (tfMs <= 60_000) return 5_000;
  if (tfMs <= 5 * 60_000) return 10_000;
  return 15_000;
}

export class PaperTradingService {
  private readonly engine: PaperTradingEngine;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isTicking = false;
  private isKillSwitchEngaged: () => boolean = () => false;

  constructor(
    private readonly registry: StrategyRegistry,
    private readonly marketDataService: MarketDataService,
    initialCapital = 100,
  ) {
    this.engine = new PaperTradingEngine(initialCapital);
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
      void this.tickNow().catch(() => {
        // Non-fatal background tick error is recorded on session state
      });
    }, intervalMs);

    // Do not keep Node.js event loop alive solely for this timer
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

    this.engine.startSession({
      strategy,
      params: validation.normalizedParams,
      market: specs.market,
      symbol: specs.symbol,
      timeframe: req.timeframe,
      execution: req.execution,
      stopBehavior: req.stopBehavior ?? 'CLOSE_POSITIONS',
      exchangeSnapshot: specs,
      resetAccount: req.resetAccount,
    });

    // Perform an immediate initial tick so live mark price & overlays are populated right away
    const tickResult = await this.tickNow();
    this.startPolling(req.timeframe);
    return tickResult;
  }

  public pauseSession(): PaperStateResponse {
    this.clearTimer();
    return this.engine.pauseSession();
  }

  public resumeSession(): PaperStateResponse {
    if (this.isKillSwitchEngaged()) {
      throw new AppError(
        'BAD_REQUEST',
        'Kill Switch активен: возобновление сессии заблокировано до ручного снятия Kill Switch',
      );
    }
    const state = this.engine.resumeSession();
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

    return this.engine.stopSession(effectiveBehavior, markPrice);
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

    return this.engine.closePositionManual(symbol, markPrice);
  }

  public resetAccount(initialCapital = 100): PaperStateResponse {
    this.clearTimer();
    return this.engine.resetAccount(initialCapital);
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
        limit: 200,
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

      return this.engine.processTick({
        strategy,
        candles: candlesRes.candles,
        fundingHistory,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Ошибка обновления рыночных данных DEMO';
      this.engine.recordSessionError(msg);
      throw error;
    } finally {
      this.isTicking = false;
    }
  }
}
