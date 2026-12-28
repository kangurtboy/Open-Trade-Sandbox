import type {
  BacktestCompareResponse,
  BacktestExecutionConfig,
  MarketId,
  ParameterSweepResponse,
  StrategyDefinitionMeta,
  Timeframe,
} from '@ots/shared';
import { BarChart3, Check, Play, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { compareStrategiesApi, runParameterSweepApi } from '../../services/api/backtestApi';

interface BacktestCompareModalProps {
  isOpen: boolean;
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candleLimit: number;
  execution: BacktestExecutionConfig;
  selectedStrategy: StrategyDefinitionMeta | null;
  currentParams: Record<string, number | string | boolean>;
  onApplyStrategyParams: (
    strategyId: string,
    params: Record<string, number | string | boolean>,
  ) => void;
  onClose: () => void;
}

export function BacktestCompareModal({
  isOpen,
  market,
  symbol,
  timeframe,
  candleLimit,
  execution,
  selectedStrategy,
  currentParams,
  onApplyStrategyParams,
  onClose,
}: BacktestCompareModalProps) {
  const [tab, setTab] = useState<'compare' | 'sweep'>('compare');
  const [compareData, setCompareData] = useState<BacktestCompareResponse | null>(null);
  const [sweepData, setSweepData] = useState<ParameterSweepResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numericParams = useMemo(
    () => (selectedStrategy?.paramsSchema ?? []).filter((p) => p.type === 'number'),
    [selectedStrategy],
  );
  const [sweepParamKey, setSweepParamKey] = useState<string>('');
  const [sweepValuesInput, setSweepValuesInput] = useState<string>('');

  useEffect(() => {
    const first = numericParams[0];
    if (first) {
      setSweepParamKey(first.key);
      const base = Number(currentParams[first.key] ?? first.defaultValue);
      const step = first.step ?? 1;
      const min = first.min ?? Math.max(1, base - step * 2);
      const max = first.max ?? base + step * 2;
      const candidates = [-2, -1, 0, 1, 2]
        .map((offset) => Number((base + offset * step * 2).toFixed(4)))
        .filter((v) => v >= min && v <= max);
      const unique = Array.from(new Set(candidates));
      setSweepValuesInput(unique.length >= 2 ? unique.join(', ') : `${min}, ${base}, ${max}`);
    }
  }, [numericParams, currentParams]);

  if (!isOpen) return null;

  const handleRunCompare = () => {
    setLoading(true);
    setError(null);
    void compareStrategiesApi({
      market,
      symbol,
      timeframe,
      limit: candleLimit,
      execution,
    })
      .then(setCompareData)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Ошибка сравнения стратегий');
      })
      .finally(() => setLoading(false));
  };

  const handleRunSweep = () => {
    if (!selectedStrategy || !sweepParamKey) return;
    const parsedValues = sweepValuesInput
      .split(/[\s,;]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    if (parsedValues.length < 2) {
      setError('Укажите минимум 2 числовых значения через запятую');
      return;
    }

    setLoading(true);
    setError(null);
    void runParameterSweepApi({
      strategyId: selectedStrategy.id,
      market,
      symbol,
      timeframe,
      limit: candleLimit,
      baseParams: currentParams,
      paramKey: sweepParamKey,
      values: parsedValues.slice(0, 20),
      execution,
    })
      .then(setSweepData)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Ошибка перебора параметров');
      })
      .finally(() => setLoading(false));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Сравнение стратегий и перебор параметров"
      data-testid="backtest-compare-modal"
    >
      <div className="glass-panel flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/30 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-sky-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Сравнение и оптимизация · {symbol} ({timeframe})
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="glass-control flex rounded-xl p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('compare')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                  tab === 'compare' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Сравнение (4)</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('sweep')}
                data-testid="compare-tab-sweep"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                  tab === 'sweep' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Перебор (Sweep)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть сравнение"
              className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {error ? (
            <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-600 dark:text-rose-300">
              {error}
            </div>
          ) : null}

          {tab === 'compare' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-600 dark:text-slate-300">
                  Запускает все встроенные стратегии на одном и том же срезе свечей ({candleLimit}{' '}
                  свечей) с реальными комиссиями и фандингом.
                </p>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleRunCompare}
                  data-testid="run-compare-btn"
                  className="glass-active-pill inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{loading ? 'Расчёт…' : 'Сравнить все стратегии'}</span>
                </button>
              </div>

              {compareData ? (
                <table
                  data-testid="compare-results-table"
                  className="w-full border-collapse text-left font-mono text-[11px]"
                >
                  <thead>
                    <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                      <th className="py-1.5 pr-2">Стратегия</th>
                      <th className="py-1.5 pr-2">Net PnL</th>
                      <th className="py-1.5 pr-2">Эквити</th>
                      <th className="py-1.5 pr-2">WinRate</th>
                      <th className="py-1.5 pr-2">Max DD</th>
                      <th className="py-1.5 pr-2">Сделок</th>
                      <th className="py-1.5 text-right">Выбрать</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareData.results.map((row) => (
                      <tr
                        key={row.strategyId}
                        className="border-b border-slate-200/40 dark:border-white/5"
                      >
                        <td className="py-2 pr-2 font-sans font-semibold text-slate-900 dark:text-white">
                          {row.label}
                        </td>
                        <td
                          className={`py-2 pr-2 font-semibold ${
                            row.metrics.netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {row.metrics.netPnl >= 0 ? '+' : ''}${row.metrics.netPnl.toFixed(2)} (
                          {row.metrics.netPnlPct}%)
                        </td>
                        <td className="py-2 pr-2">${row.metrics.finalEquity.toFixed(2)}</td>
                        <td className="py-2 pr-2">{row.metrics.winRatePct}%</td>
                        <td className="py-2 pr-2 text-rose-500">-{row.metrics.maxDrawdownPct}%</td>
                        <td className="py-2 pr-2">{row.metrics.totalTrades}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onApplyStrategyParams(row.strategyId, row.params);
                              onClose();
                            }}
                            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 font-sans text-[11px] font-medium"
                          >
                            <Check className="h-3 w-3" />
                            <span>Применить</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="sweep-param" className="text-[11px] text-slate-500">
                    Параметр ({selectedStrategy?.name ?? '—'})
                  </label>
                  <select
                    id="sweep-param"
                    value={sweepParamKey}
                    onChange={(e) => setSweepParamKey(e.target.value)}
                    className="glass-control w-full rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                  >
                    {numericParams.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor="sweep-values" className="text-[11px] text-slate-500">
                    Значения через запятую (от 2 до 20)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="sweep-values"
                      type="text"
                      value={sweepValuesInput}
                      onChange={(e) => setSweepValuesInput(e.target.value)}
                      className="glass-control flex-1 rounded-xl px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={loading || !selectedStrategy}
                      onClick={handleRunSweep}
                      data-testid="run-sweep-btn"
                      className="glass-active-pill inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>{loading ? 'Расчёт…' : 'Запустить Sweep'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {sweepData ? (
                <table className="w-full border-collapse text-left font-mono text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                      <th className="py-1.5 pr-2">{sweepData.paramKey}</th>
                      <th className="py-1.5 pr-2">Net PnL</th>
                      <th className="py-1.5 pr-2">WinRate</th>
                      <th className="py-1.5 pr-2">Max DD</th>
                      <th className="py-1.5 pr-2">Сделок</th>
                      <th className="py-1.5 text-right">Применить</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sweepData.results.map((row) => (
                      <tr
                        key={`${row.paramKey}-${row.paramValue}`}
                        className="border-b border-slate-200/40 dark:border-white/5"
                      >
                        <td className="py-2 pr-2 font-bold text-slate-900 dark:text-white">
                          {row.paramValue}
                        </td>
                        <td
                          className={`py-2 pr-2 font-semibold ${
                            row.metrics.netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                          }`}
                        >
                          {row.metrics.netPnl >= 0 ? '+' : ''}${row.metrics.netPnl.toFixed(2)} (
                          {row.metrics.netPnlPct}%)
                        </td>
                        <td className="py-2 pr-2">{row.metrics.winRatePct}%</td>
                        <td className="py-2 pr-2 text-rose-500">-{row.metrics.maxDrawdownPct}%</td>
                        <td className="py-2 pr-2">{row.metrics.totalTrades}</td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              onApplyStrategyParams(sweepData.strategyId, row.params);
                              onClose();
                            }}
                            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 font-sans text-[11px] font-medium"
                          >
                            <Check className="h-3 w-3" />
                            <span>Применить</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
