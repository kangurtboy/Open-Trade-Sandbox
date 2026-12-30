import type {
  BacktestExecutionConfig,
  MarketSpecsResponse,
  StrategyDefinitionMeta,
} from '@ots/shared';
import { BarChart3, FlaskConical, Play } from 'lucide-react';

interface BacktestPanelProps {
  strategy: StrategyDefinitionMeta | null;
  symbol: string;
  marketLabel: string;
  timeframe: string;
  candleLimit: number;
  config: BacktestExecutionConfig;
  marketSpecs: MarketSpecsResponse | null;
  specsLoading: boolean;
  isRunning: boolean;
  error: string | null;
  hasValidationErrors: boolean;
  onChangeLimit: (limit: number) => void;
  onChangeConfig: (next: BacktestExecutionConfig) => void;
  onRun: () => void;
  onOpenCompare: () => void;
}

export function BacktestPanel({
  strategy,
  symbol,
  marketLabel,
  timeframe,
  candleLimit,
  config,
  marketSpecs,
  specsLoading,
  isRunning,
  error,
  hasValidationErrors,
  onChangeLimit,
  onChangeConfig,
  onRun,
  onOpenCompare,
}: BacktestPanelProps) {
  const takerPct = marketSpecs ? (marketSpecs.fees.takerFeeBps / 100).toFixed(3) : '—';
  const makerPct = marketSpecs ? (marketSpecs.fees.makerFeeBps / 100).toFixed(3) : '—';
  const fundingPct =
    marketSpecs?.latestFundingRate !== null && marketSpecs?.latestFundingRate !== undefined
      ? `${(marketSpecs.latestFundingRate.rate * 100).toFixed(4)}%`
      : '—';

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-2.5 text-xs">
      {/* Context summary */}
      <div className="glass-control rounded-xl p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-900 dark:text-white">
            {strategy?.name ?? 'Выберите стратегию'}
          </span>
          <span className="font-mono text-[10px] text-slate-500">{timeframe}</span>
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {symbol} · {marketLabel}
        </div>
      </div>

      {/* Live exchange fee & funding card */}
      <div className="mt-2.5 rounded-xl border border-slate-900/10 bg-white/35 p-2.5 dark:border-white/10 dark:bg-white/[0.03]">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Данные биржи ({symbol})
          </span>
          {specsLoading ? <span className="text-[10px] text-slate-400">Загрузка…</span> : null}
        </div>
        <div className="space-y-1 font-mono text-[11px]">
          <div className="flex justify-between">
            <span className="text-slate-500">Комиссия Maker / Taker</span>
            <span className="text-slate-800 dark:text-slate-200">
              {makerPct}% / {takerPct}%
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Тек. фандинг (8ч)</span>
            <span className="text-slate-800 dark:text-slate-200">{fundingPct}</span>
          </div>
          {marketSpecs ? (
            <div className="flex justify-between">
              <span className="text-slate-500">Мин. лот / Шаг</span>
              <span className="text-slate-800 dark:text-slate-200">
                {marketSpecs.minQty} / {marketSpecs.stepSize}
              </span>
            </div>
          ) : null}
        </div>
        {marketSpecs ? (
          <div className="mt-1.5 text-[10px] text-slate-400">{marketSpecs.fees.source}</div>
        ) : null}
      </div>

      {/* Execution parameters */}
      <div className="mt-3 space-y-2.5">
        <div className="space-y-1">
          <label
            htmlFor="bt-capital"
            className="flex justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300"
          >
            <span>Стартовый депозит (USDT)</span>
          </label>
          <input
            id="bt-capital"
            type="number"
            min={10}
            max={10000000}
            step={10}
            value={config.initialCapital}
            onChange={(e) =>
              onChangeConfig({ ...config, initialCapital: Math.max(1, Number(e.target.value)) })
            }
            className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label
              htmlFor="bt-pos-size"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Позиция (%)
            </label>
            <input
              id="bt-pos-size"
              type="number"
              min={1}
              max={100}
              step={5}
              value={config.positionSizePct}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  positionSizePct: Math.min(100, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-leverage"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Плечо (x)
            </label>
            <input
              id="bt-leverage"
              type="number"
              min={1}
              max={20}
              step={1}
              value={config.leverage}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  leverage: Math.min(20, Math.max(1, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label
              htmlFor="bt-candles"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Глубина (свечей)
            </label>
            <select
              id="bt-candles"
              value={candleLimit}
              onChange={(e) => onChangeLimit(Number(e.target.value))}
              className="glass-control w-full rounded-lg px-2 py-1.5 font-mono text-xs text-slate-900 outline-none dark:bg-slate-900 dark:text-white"
            >
              <option value={150}>150</option>
              <option value={300}>300</option>
              <option value={500}>500</option>
              <option value={1000}>1000</option>
              <option value={2000}>2000 (Pro)</option>
              <option value={3000}>3000 (Pro)</option>
              <option value={5000}>5000 (Макс.)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bt-slippage"
              className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              Проскальз. (bps)
            </label>
            <input
              id="bt-slippage"
              type="number"
              min={0}
              max={100}
              step={1}
              value={config.slippageBps}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  slippageBps: Math.max(0, Number(e.target.value)),
                })
              }
              className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div className="space-y-1">
            <label
              htmlFor="bt-sl"
              className="text-[10px] font-medium text-rose-600 dark:text-rose-400"
              title="Stop Loss в % от цены входа (0 = выкл)"
            >
              SL (%)
            </label>
            <input
              id="bt-sl"
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={config.stopLossPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  stopLossPct: Math.max(0, Math.min(50, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="bt-tp"
              className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
              title="Take Profit в % от цены входа (0 = выкл)"
            >
              TP (%)
            </label>
            <input
              id="bt-tp"
              type="number"
              min={0}
              max={200}
              step={0.5}
              value={config.takeProfitPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  takeProfitPct: Math.max(0, Math.min(200, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="bt-trail"
              className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
              title="Trailing Stop в % от максимума цены (0 = выкл)"
            >
              Trail (%)
            </label>
            <input
              id="bt-trail"
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={config.trailingStopPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  trailingStopPct: Math.max(0, Math.min(50, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
        </div>
        {(config.trailingStopPct ?? 0) > 0 ? (
          <div className="space-y-1">
            <label
              htmlFor="bt-trail-act"
              className="text-[10px] font-medium text-amber-600 dark:text-amber-400"
              title="Порог прибыли в % движения цены, после которого активируется Trailing Stop"
            >
              Активация Trailing (% прибыли от входа)
            </label>
            <input
              id="bt-trail-act"
              type="number"
              min={0}
              max={200}
              step={0.5}
              value={config.trailingActivationPct ?? 0}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  trailingActivationPct: Math.max(0, Math.min(200, Number(e.target.value))),
                })
              }
              className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
            />
          </div>
        ) : null}
        {(config.stopLossPct ?? 0) > 0 || (config.takeProfitPct ?? 0) > 0 ? (
          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            При {config.leverage}x:
            {(config.stopLossPct ?? 0) > 0
              ? ` SL ≈ -${((config.stopLossPct ?? 0) * config.leverage).toFixed(1)}% маржи`
              : ''}
            {(config.takeProfitPct ?? 0) > 0
              ? ` · TP ≈ +${((config.takeProfitPct ?? 0) * config.leverage).toFixed(1)}% маржи`
              : ''}
          </div>
        ) : null}

        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Pro Риск · ATR(14) · Cooldown
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <div className="space-y-0.5">
              <label htmlFor="bt-risk-pct" className="text-[10px] text-slate-500" title="Риск % от депозита на 1 сделку до SL (0 = фиксированный %)">
                Риск %
              </label>
              <input
                id="bt-risk-pct"
                type="number"
                min={0}
                max={25}
                step={0.5}
                value={config.riskPerTradePct ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    riskPerTradePct: Math.max(0, Math.min(25, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <div className="space-y-0.5">
              <label htmlFor="bt-atr-sl" className="text-[10px] text-slate-500" title="Динамический Stop Loss = k × ATR(14) (0 = фикс. SL %)">
                ATR SL
              </label>
              <input
                id="bt-atr-sl"
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={config.atrSlMultiplier ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    atrSlMultiplier: Math.max(0, Math.min(20, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <div className="space-y-0.5">
              <label htmlFor="bt-atr-tp" className="text-[10px] text-slate-500" title="Динамический Take Profit = k × ATR(14) (0 = фикс. TP %)">
                ATR TP
              </label>
              <input
                id="bt-atr-tp"
                type="number"
                min={0}
                max={40}
                step={0.5}
                value={config.atrTpMultiplier ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    atrTpMultiplier: Math.max(0, Math.min(40, Number(e.target.value))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <div className="space-y-0.5">
              <label htmlFor="bt-cooldown" className="text-[10px] text-slate-500" title="Пауза в свечах после Stop Loss">
                Cooldown
              </label>
              <input
                id="bt-cooldown"
                type="number"
                min={0}
                max={100}
                step={1}
                value={config.cooldownBarsAfterSl ?? 0}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    cooldownBarsAfterSl: Math.max(0, Math.min(100, Math.floor(Number(e.target.value)))),
                  })
                }
                className="glass-control w-full rounded-lg px-2 py-1 font-mono text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="bt-max-dd"
            className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
          >
            Стоп по макс. просадке (%)
          </label>
          <input
            id="bt-max-dd"
            type="number"
            min={5}
            max={100}
            step={5}
            value={config.riskLimits.maxDrawdownPct}
            onChange={(e) =>
              onChangeConfig({
                ...config,
                riskLimits: {
                  ...config.riskLimits,
                  maxDrawdownPct: Math.min(100, Math.max(5, Number(e.target.value))),
                },
              })
            }
            className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-slate-700 dark:text-slate-300">
            Реальный исторический фандинг биржи
          </span>
          <input
            type="checkbox"
            checked={config.useExchangeFunding}
            onChange={(e) => onChangeConfig({ ...config, useExchangeFunding: e.target.checked })}
            className="h-4 w-4 accent-slate-700 dark:accent-slate-300"
          />
        </label>
      </div>

      {error ? (
        <div className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-600 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      <button
        type="button"
        onClick={onRun}
        disabled={!strategy || isRunning || hasValidationErrors}
        data-testid="run-backtest-btn"
        className="glass-active-pill mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold disabled:opacity-40"
      >
        {isRunning ? (
          <>
            <FlaskConical className="h-4 w-4 animate-pulse" />
            <span>Выполняется бэктест…</span>
          </>
        ) : (
          <>
            <Play className="h-3.5 w-3.5" />
            <span>Запустить бэктест</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={onOpenCompare}
        data-testid="open-compare-modal-btn"
        className="glass-control mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
      >
        <BarChart3 className="h-3.5 w-3.5" />
        <span>Сравнить стратегии / Sweep</span>
      </button>
    </div>
  );
}
