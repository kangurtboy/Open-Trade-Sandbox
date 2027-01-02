import type { BacktestResponse, BacktestTrade } from '@ots/shared';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Download,
  Maximize2,
  Minimize2,
  Sparkles,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { exportBacktestReportJson, exportTradesCsv } from '../../services/exportUtils';
import { formatStrategyParamsCompact } from './formatStrategySummary';

interface BacktestReportPanelProps {
  report: BacktestResponse;
  pricePrecision: number;
  drawerTabs?: ReactNode;
  onSelectTrade?: (trade: BacktestTrade) => void;
  onAnalyzeWithAi?: () => void;
  onGoToDemo?: () => void;
  onClose: () => void;
}

function formatDate(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function EquityCurveSvg({
  points,
  initialCapital,
}: {
  points: BacktestResponse['equityCurve'];
  initialCapital: number;
}) {
  if (points.length < 2) {
    return (
      <div className="flex h-28 items-center justify-center text-xs text-slate-500">
        Недостаточно точек для кривой эквити
      </div>
    );
  }

  const width = 640;
  const height = 110;
  const pad = 8;

  const equities = points.map((p) => p.equity);
  const minVal = Math.min(...equities, initialCapital);
  const maxVal = Math.max(...equities, initialCapital);
  const span = maxVal - minVal || 1;

  const toX = (idx: number) => pad + (idx / (points.length - 1)) * (width - pad * 2);
  const toY = (val: number) => height - pad - ((val - minVal) / span) * (height - pad * 2);

  const pathD = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.equity).toFixed(1)}`)
    .join(' ');
  const baseY = toY(initialCapital);
  const finalEq = points[points.length - 1]!.equity;
  const strokeColor = finalEq >= initialCapital ? '#26a69a' : '#ef5350';

  return (
    <div className="w-full">
      <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-500">
        <span>Макс: ${maxVal.toFixed(2)}</span>
        <span>Старт: ${initialCapital.toFixed(2)}</span>
        <span>Мин: ${minVal.toFixed(2)}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-28 w-full overflow-visible"
        preserveAspectRatio="none"
      >
        <line
          x1={pad}
          y1={baseY}
          x2={width - pad}
          y2={baseY}
          stroke="currentColor"
          strokeOpacity="0.2"
          strokeDasharray="4 4"
        />
        <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2" />
      </svg>
    </div>
  );
}

export function BacktestReportPanel({
  report,
  pricePrecision,
  drawerTabs,
  onSelectTrade,
  onAnalyzeWithAi,
  onGoToDemo,
  onClose,
}: BacktestReportPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<'equity' | 'trades' | 'assumptions'>('equity');
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);

  const { metrics, snapshot, trades, dataGaps, riskRejections, assumptions } = report;
  const pnlPositive = metrics.netPnl >= 0;
  const decimals = Math.min(Math.max(pricePrecision, 0), 5);
  const paramsSummary = formatStrategyParamsCompact(snapshot.strategyId, snapshot.params);

  return (
    <section
      aria-label="Отчёт бэктестинга"
      data-testid="backtest-report-panel"
      className={`flex flex-col overflow-hidden ${collapsed ? '' : 'min-h-0 flex-1'}`}
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 px-3 py-1.5 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {drawerTabs}
          <span className="font-semibold text-slate-900 dark:text-white">
            {snapshot.strategyId}
            {paramsSummary ? (
              <span className="ml-1 font-mono text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                ({paramsSummary})
              </span>
            ) : null}
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            {snapshot.symbol} · {snapshot.timeframe} · {snapshot.candlesCount} свечей ·{' '}
            {snapshot.leverage}x
          </span>
          <span
            className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
              pnlPositive
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
            }`}
          >
            {pnlPositive ? '+' : ''}
            {metrics.netPnl.toFixed(2)} USDT ({pnlPositive ? '+' : ''}
            {metrics.netPnlPct.toFixed(2)}%)
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="glass-control inline-flex rounded-lg p-0.5 text-[11px]">
            {(
              [
                { id: 'equity', label: 'Эквити' },
                { id: 'trades', label: `Сделки (${trades.length})` },
                { id: 'assumptions', label: 'Допущения' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setCollapsed(false);
                }}
                className={`rounded-md px-2 py-0.5 font-medium transition-all ${
                  tab === t.id
                    ? 'glass-active-pill'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => exportBacktestReportJson(report)}
            title="Экспортировать отчёт в JSON"
            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium text-slate-600 dark:text-slate-300"
          >
            <Download className="h-3 w-3" />
            <span>JSON</span>
          </button>

          {trades.length > 0 ? (
            <button
              type="button"
              onClick={() => exportTradesCsv(trades, snapshot.symbol)}
              title="Экспортировать сделки в CSV"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium text-slate-600 dark:text-slate-300"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
          ) : null}

          {onAnalyzeWithAi ? (
            <button
              type="button"
              onClick={onAnalyzeWithAi}
              data-testid="backtest-to-ai-btn"
              title="Разобрать отчёт с ИИ-ассистентом"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-sky-600 dark:text-sky-300"
            >
              <Sparkles className="h-3 w-3" />
              <span className="hidden sm:inline">ИИ-разбор</span>
            </button>
          ) : null}

          {onGoToDemo ? (
            <button
              type="button"
              onClick={onGoToDemo}
              data-testid="backtest-to-demo-btn"
              title="Перейти к запуску в DEMO с этими параметрами"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              <Wallet className="h-3 w-3" />
              <span className="hidden sm:inline">В DEMO</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Компактный вид отчёта' : 'Развёрнутый вид отчёта'}
            title={expanded ? 'Компактно' : 'Развернуть по высоте'}
            className="glass-control hidden rounded-lg p-1 text-slate-600 sm:inline-flex dark:text-slate-300"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Развернуть отчёт' : 'Свернуть отчёт'}
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            data-testid="backtest-clear-btn"
            title="Очистить отчёт бэктеста и убрать сделки с графика"
            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium text-rose-600 dark:text-rose-300"
          >
            <Trash2 className="h-3 w-3" />
            <span className="hidden sm:inline">Очистить</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть отчёт"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {report.sampleSizeWarning ? (
            <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{report.sampleSizeWarning}</span>
            </div>
          ) : null}

          {report.walkForward ? (
            <div
              data-testid="walk-forward-summary"
              className="glass-control mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Walk-Forward (70/30):
                </span>
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  Обучение (IS):{' '}
                  <strong
                    className={
                      report.walkForward.inSampleNetPnlPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-500'
                    }
                  >
                    {report.walkForward.inSampleNetPnlPct >= 0 ? '+' : ''}
                    {report.walkForward.inSampleNetPnlPct.toFixed(1)}%
                  </strong>{' '}
                  ({report.walkForward.inSampleTrades} сд., WR{' '}
                  {report.walkForward.inSampleWinRatePct.toFixed(0)}%)
                </span>
                <span className="text-slate-400">·</span>
                <span className="font-mono text-slate-600 dark:text-slate-300">
                  Слепая проверка (OOS):{' '}
                  <strong
                    className={
                      report.walkForward.outOfSampleNetPnlPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-500'
                    }
                  >
                    {report.walkForward.outOfSampleNetPnlPct >= 0 ? '+' : ''}
                    {report.walkForward.outOfSampleNetPnlPct.toFixed(1)}%
                  </strong>{' '}
                  ({report.walkForward.outOfSampleTrades} сд., WR{' '}
                  {report.walkForward.outOfSampleWinRatePct.toFixed(0)}%)
                </span>
              </div>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                  report.walkForward.verdict === 'ROBUST'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : report.walkForward.verdict === 'OVERFIT_RISK'
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {report.walkForward.verdict === 'ROBUST'
                  ? 'Устойчива (OOS OK)'
                  : report.walkForward.verdict === 'OVERFIT_RISK'
                    ? 'Риск переподгонки'
                    : 'Мало данных (<30 сд.)'}
              </span>
            </div>
          ) : null}

          {/* Metrics grid + Pro Quant metrics */}
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Итоговый баланс</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                ${metrics.finalEquity.toFixed(2)}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Макс. просадка</div>
              <div className="font-mono text-xs font-semibold text-rose-500">
                -{metrics.maxDrawdownPct.toFixed(2)}%
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Винрейт</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                {metrics.winRatePct.toFixed(1)}% ({metrics.winningTrades}/{metrics.totalTrades})
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Profit Factor</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                {metrics.profitFactor === null
                  ? '∞'
                  : typeof metrics.profitFactor === 'number'
                    ? metrics.profitFactor.toFixed(2)
                    : '—'}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Sharpe / Sortino</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                {typeof metrics.sharpeRatio === 'number' ? metrics.sharpeRatio.toFixed(2) : '—'} /{' '}
                {typeof metrics.sortinoRatio === 'number' ? metrics.sortinoRatio.toFixed(2) : '—'}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Recovery / Exp.</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                {metrics.recoveryFactor === null
                  ? '∞'
                  : typeof metrics.recoveryFactor === 'number'
                    ? metrics.recoveryFactor.toFixed(2)
                    : '—'}{' '}
                / ${typeof metrics.expectancy === 'number' ? metrics.expectancy.toFixed(2) : '0.00'}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Комиссии / Фанд.</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                -${(metrics.totalFees ?? 0).toFixed(2)} / {(metrics.totalFunding ?? 0) > 0 ? '-' : '+'}$
                {Math.abs(metrics.totalFunding ?? 0).toFixed(2)}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Серия W/L · Ликв.</div>
              <div
                className={`font-mono text-xs font-semibold ${
                  (metrics.liquidationsCount ?? 0) > 0
                    ? 'text-rose-500'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {metrics.maxConsecutiveWins ?? 0}/{metrics.maxConsecutiveLosses ?? 0} ·{' '}
                {metrics.liquidationsCount ?? 0}
              </div>
            </div>
          </div>

          {riskRejections.length > 0 ? (
            <div className="mb-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Risk Manager отклонил {riskRejections.length} вход(ов): {riskRejections[0]?.reason}
              </span>
            </div>
          ) : null}

          {tab === 'equity' ? (
            <EquityCurveSvg
              points={report.equityCurve}
              initialCapital={metrics.initialCapital}
            />
          ) : tab === 'trades' ? (
            trades.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">
                Сделок не совершено. Проверьте параметры стратегии или минимальный лот биржи.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-white/20 text-[10px] text-slate-500">
                    <tr>
                      <th className="py-1 pr-2">Сторона</th>
                      <th className="py-1 pr-2">Вход</th>
                      <th className="py-1 pr-2">Выход</th>
                      <th className="py-1 pr-2">Объём</th>
                      <th className="py-1 pr-2">Комис. / Фанд.</th>
                      <th className="py-1 text-right">Net PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/40 dark:divide-white/5">
                    {trades.map((tr) => {
                      const isSelected = selectedTradeId === tr.id;
                      return (
                        <tr
                          key={tr.id}
                          data-testid={`backtest-trade-row-${tr.id}`}
                          title="Нажмите, чтобы показать эту сделку на графике"
                          onClick={() => {
                            setSelectedTradeId(tr.id);
                            onSelectTrade?.(tr);
                          }}
                          className={`transition-colors ${
                            onSelectTrade ? 'cursor-pointer hover:bg-sky-500/10' : ''
                          } ${isSelected ? 'bg-sky-500/15' : ''}`}
                        >
                          <td className="py-1.5 pr-2">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                tr.side === 'LONG'
                                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {tr.side}
                            </span>
                          </td>
                          <td className="py-1.5 pr-2">
                            {tr.entryPrice.toFixed(decimals)}{' '}
                            <span className="text-[10px] text-slate-400">
                              {formatDate(tr.entryTime)}
                            </span>
                          </td>
                          <td className="py-1.5 pr-2">
                            {tr.exitPrice.toFixed(decimals)}{' '}
                            <span className="text-[10px] text-slate-400">
                              {formatDate(tr.exitTime)}
                            </span>
                          </td>
                          <td className="py-1.5 pr-2">{tr.quantity}</td>
                          <td className="py-1.5 pr-2 text-slate-500">
                            ${tr.feesPaid.toFixed(3)} / ${tr.fundingPaid.toFixed(3)}
                          </td>
                          <td
                            className={`py-1.5 text-right font-semibold ${
                              tr.netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {tr.netPnl >= 0 ? '+' : ''}
                            {tr.netPnl.toFixed(2)} ({tr.returnPct >= 0 ? '+' : ''}
                            {tr.returnPct.toFixed(1)}%)
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              {assumptions.map((line) => (
                <div key={line}>• {line}</div>
              ))}
              {dataGaps.length > 0 ? (
                <div className="text-amber-600 dark:text-amber-300">
                  • Обнаружено пропусков свечей: {dataGaps.length}
                </div>
              ) : (
                <div className="text-emerald-600 dark:text-emerald-400">
                  • Пропусков в исторических свечах не обнаружено.
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
