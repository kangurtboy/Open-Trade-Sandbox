import type {
  BacktestExecutionConfig,
  MarketSpecsResponse,
  PaperStateResponse,
  PaperStopBehavior,
  StrategyDefinitionMeta,
} from '@ots/shared';
import {
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
  Wallet,
} from 'lucide-react';

import { GlassSelect } from '../../components/GlassSelect';

interface PaperTradingPanelProps {
  strategy: StrategyDefinitionMeta | null;
  strategies?: StrategyDefinitionMeta[];
  symbol: string;
  marketLabel: string;
  timeframe: string;
  config: BacktestExecutionConfig;
  stopBehavior: PaperStopBehavior;
  marketSpecs: MarketSpecsResponse | null;
  paperState: PaperStateResponse | null;
  isBusy: boolean;
  error: string | null;
  hasValidationErrors: boolean;
  onSelectStrategy?: (strategy: StrategyDefinitionMeta) => void;
  onChangeConfig: (next: BacktestExecutionConfig) => void;
  onChangeStopBehavior: (next: PaperStopBehavior) => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onTick: () => void;
  onReset: () => void;
}

export function PaperTradingPanel({
  strategy,
  strategies = [],
  symbol,
  marketLabel,
  timeframe,
  config,
  stopBehavior,
  marketSpecs,
  paperState,
  isBusy,
  error,
  hasValidationErrors,
  onSelectStrategy,
  onChangeConfig,
  onChangeStopBehavior,
  onStart,
  onPause,
  onResume,
  onStop,
  onTick,
  onReset,
}: PaperTradingPanelProps) {
  const session = paperState?.session ?? null;
  const account = paperState?.account ?? null;
  const isRunning = session?.status === 'running';
  const isPaused = session?.status === 'paused';
  const isActive = isRunning || isPaused;

  const takerPct = marketSpecs ? (marketSpecs.fees.takerFeeBps / 100).toFixed(3) : '—';
  const makerPct = marketSpecs ? (marketSpecs.fees.makerFeeBps / 100).toFixed(3) : '—';

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-2.5 text-xs">
      {/* Prominent DEMO Mode isolation banner */}
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-2 text-amber-900 dark:text-amber-200">
        <div className="flex items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider">
            <Wallet className="h-3.5 w-3.5" />
            DEMO · ВИРТУАЛЬНЫЙ СЧЁТ
          </span>
          <span
            data-testid="paper-session-status"
            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
              isRunning
                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                : isPaused
                  ? 'bg-amber-500/25 text-amber-800 dark:text-amber-200'
                  : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
            }`}
          >
            {isRunning ? 'ACTIVE' : isPaused ? 'PAUSED' : 'IDLE'}
          </span>
        </div>
        <p className="mt-1 text-[10px] leading-snug opacity-90">
          Симуляция на живых данных. Реальные ордера на биржу не отправляются.
        </p>
      </div>

      {/* Virtual Account Summary */}
      {account ? (
        <div className="mt-2.5 rounded-xl border border-slate-900/10 bg-white/40 p-2.5 dark:border-white/10 dark:bg-white/[0.04]">
          <div className="flex items-baseline justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              DEMO Эквити
            </span>
            <span
              data-testid="paper-equity-value"
              className="font-mono text-sm font-bold text-slate-900 dark:text-white"
            >
              ${account.equity.toFixed(2)}
            </span>
          </div>
          <div className="mt-1.5 space-y-1 font-mono text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-500">Баланс / Свободно</span>
              <span className="text-slate-800 dark:text-slate-200">
                ${account.cashBalance.toFixed(2)} / ${account.availableBalance.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Нереал. PnL</span>
              <span
                className={
                  account.unrealizedPnl > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : account.unrealizedPnl < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-300'
                }
              >
                {account.unrealizedPnl >= 0 ? '+' : ''}${account.unrealizedPnl.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Реал. PnL / Комиссии</span>
              <span className="text-slate-800 dark:text-slate-200">
                {account.realizedPnl >= 0 ? '+' : ''}${account.realizedPnl.toFixed(2)} / -$
                {account.totalFees.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Просадка / Сделок</span>
              <span className="text-slate-800 dark:text-slate-200">
                {account.drawdownPct.toFixed(1)}% / {account.totalTrades}
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Strategy & Market Context with inline selector */}
      <div className="glass-control mt-2.5 rounded-xl p-2">
        <div className="flex items-center justify-between gap-2">
          {!isActive && strategies.length > 0 && onSelectStrategy ? (
            <div className="min-w-0 flex-1">
              <GlassSelect
                value={strategy?.id ?? ''}
                onChange={(id) => {
                  const found = strategies.find((s) => s.id === id);
                  if (found) onSelectStrategy(found);
                }}
                options={strategies.map((s) => ({
                  value: s.id,
                  label: s.name,
                }))}
                placeholder="Выберите стратегию"
                disabled={isBusy}
                className="w-full rounded-lg font-semibold"
              />
            </div>
          ) : (
            <span className="font-semibold text-slate-900 dark:text-white">
              {session && isActive
                ? session.strategyName
                : (strategy?.name ?? 'Выберите стратегию')}
            </span>
          )}
          <span className="shrink-0 font-mono text-[10px] text-slate-500">
            {session && isActive ? session.timeframe : timeframe}
          </span>
        </div>
        <div className="mt-1 px-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {session && isActive ? `${session.symbol} · ${session.market}` : `${symbol} · ${marketLabel}`}
        </div>
        <div className="mt-1 font-mono text-[10px] text-slate-400">
          Комиссии: Maker {makerPct}% / Taker {takerPct}%
        </div>
      </div>

      {/* Controls */}
      <div className="mt-2.5 space-y-2">
        {!isActive ? (
          <button
            type="button"
            disabled={!strategy || isBusy || hasValidationErrors}
            onClick={onStart}
            data-testid="paper-start-button"
            className="glass-active-pill flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{isBusy ? 'Запуск DEMO…' : 'Запустить DEMO-сессию'}</span>
          </button>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {isRunning ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={onPause}
                data-testid="paper-pause-button"
                className="glass-control flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300"
              >
                <Pause className="h-3.5 w-3.5" />
                <span>Пауза</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={onResume}
                data-testid="paper-resume-button"
                className="glass-active-pill flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Продолжить</span>
              </button>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={onStop}
              data-testid="paper-stop-button"
              className="glass-control flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Стоп</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={isBusy || !session}
            onClick={onTick}
            data-testid="paper-tick-button"
            className="glass-control flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium text-slate-700 disabled:opacity-40 dark:text-slate-300"
          >
            <RefreshCw className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`} />
            <span>Обновить тик</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onReset}
            data-testid="paper-reset-button"
            className="glass-control flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium text-slate-700 disabled:opacity-40 dark:text-slate-300"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Сброс ($100)</span>
          </button>
        </div>
      </div>

      {error ? (
        <div className="mt-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {/* Execution & Risk parameters (editable when idle/stopped) */}
      <div className="mt-3 space-y-2 border-t border-white/30 pt-2.5 dark:border-white/10">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Параметры DEMO и Риск-лимиты
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label htmlFor="paper-pos-size" className="text-[11px] text-slate-600 dark:text-slate-300">
              Позиция (%)
            </label>
            <input
              id="paper-pos-size"
              type="number"
              min={1}
              max={100}
              disabled={isActive}
              value={config.positionSizePct}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  positionSizePct: Math.min(100, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="paper-leverage" className="text-[11px] text-slate-600 dark:text-slate-300">
              Плечо (x)
            </label>
            <input
              id="paper-leverage"
              type="number"
              min={1}
              max={20}
              disabled={isActive}
              value={config.leverage}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  leverage: Math.min(20, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div className="space-y-1">
            <label
              htmlFor="paper-sl"
              className="text-[10px] font-medium text-rose-600 dark:text-rose-400"
            >
              SL (%)
            </label>
            <input
              id="paper-sl"
              type="number"
              min={0}
              max={50}
              step={0.5}
              disabled={isActive}
              value={config.stopLossPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  stopLossPct: Math.max(0, Math.min(50, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="paper-tp"
              className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
            >
              TP (%)
            </label>
            <input
              id="paper-tp"
              type="number"
              min={0}
              max={200}
              step={0.5}
              disabled={isActive}
              value={config.takeProfitPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  takeProfitPct: Math.max(0, Math.min(200, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="paper-trail"
              className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
            >
              Trail (%)
            </label>
            <input
              id="paper-trail"
              type="number"
              min={0}
              max={50}
              step={0.5}
              disabled={isActive}
              value={config.trailingStopPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  trailingStopPct: Math.max(0, Math.min(50, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
        </div>
        {(config.stopLossPct ?? 0) > 0 ||
        (config.takeProfitPct ?? 0) > 0 ||
        (config.trailingStopPct ?? 0) > 0 ? (
          <label
            className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-900/10 bg-white/35 px-2 py-1 dark:border-white/10 dark:bg-white/[0.03]"
            title="Позиция не закрывается по обратному сигналу стратегии — ждёт SL, TP или Trailing Stop"
          >
            <span className="text-[10px] font-medium text-slate-700 dark:text-slate-300">
              Ждать SL / TP (без реверса)
            </span>
            <input
              type="checkbox"
              disabled={isActive}
              checked={Boolean(config.holdUntilSlTp)}
              onChange={(e) => onChangeConfig({ ...config, holdUntilSlTp: e.target.checked })}
              className="h-3.5 w-3.5 accent-slate-700 disabled:opacity-60 dark:accent-slate-300"
            />
          </label>
        ) : null}
        {(config.trailingStopPct ?? 0) > 0 ? (
          <div className="space-y-1">
            <label
              htmlFor="paper-trail-act"
              className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
            >
              Активация Trailing (% прибыли от входа)
            </label>
            <input
              id="paper-trail-act"
              type="number"
              min={0}
              max={200}
              step={0.5}
              disabled={isActive}
              value={config.trailingActivationPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  trailingActivationPct: Math.max(0, Math.min(200, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs disabled:opacity-60"
            />
          </div>
        ) : null}

        <div className="space-y-1">
          <label htmlFor="paper-stop-behavior" className="text-[11px] text-slate-600 dark:text-slate-300">
            При остановке сессии
          </label>
          <GlassSelect
            id="paper-stop-behavior"
            value={stopBehavior}
            onChange={(v) => onChangeStopBehavior(v as PaperStopBehavior)}
            options={[
              { value: 'CLOSE_POSITIONS', label: 'Закрыть открытые позиции' },
              { value: 'KEEP_POSITIONS', label: 'Оставить позиции открытыми' },
            ]}
            className="w-full rounded-lg"
          />
        </div>

        <div className="rounded-xl border border-slate-900/10 bg-white/30 p-2 text-[10px] leading-relaxed text-slate-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-slate-400">
          <div className="mb-0.5 flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300">
            <ShieldAlert className="h-3 w-3" />
            <span>Отличия от реального рынка</span>
          </div>
          Симуляция не учитывает глубину стакана, очередь лимитных ордеров, сетевые задержки и
          принудительную ликвидацию биржи.
        </div>
      </div>
    </div>
  );
}
