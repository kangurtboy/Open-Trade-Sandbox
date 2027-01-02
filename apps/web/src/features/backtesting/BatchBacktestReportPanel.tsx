import type {
  BacktestResponse,
  BatchBacktestJobState,
  BatchCoinResultSummary,
  MarketRegime,
} from '@ots/shared';
import {
  ArrowLeft,
  ArrowUpDown,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { GlassSelect } from '../../components/GlassSelect';
import {
  downloadBatchAiExportJson,
  fetchBatchCoinDetailApi,
} from '../../services/api/backtestApi';
import {
  formatExecutionCompact,
  formatStrategyParamsCompact,
} from './formatStrategySummary';

interface BatchBacktestReportPanelProps {
  batch: BatchBacktestJobState;
  drawerTabs?: ReactNode;
  onCancel: () => void;
  onRetryFailed?: () => void;
  onOpenCoinOnChart: (symbol: string, detail: BacktestResponse) => void;
  onClose: () => void;
}

type SortKey = 'netPnlPct' | 'maxDrawdownPct' | 'totalTrades' | 'winRatePct' | 'profitFactor' | 'symbol';

const REGIME_LABELS: Record<MarketRegime, string> = {
  BULL_TREND: 'Тренд ↑',
  BEAR_TREND: 'Тренд ↓',
  SIDEWAYS: 'Боковик',
};

const REGIME_BADGE_CLASS: Record<MarketRegime, string> = {
  BULL_TREND: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  BEAR_TREND: 'border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  SIDEWAYS: 'border-slate-400/30 bg-slate-500/15 text-slate-700 dark:text-slate-300',
};

function formatDateTime(unixSec: number | null): string {
  if (!unixSec) return '—';
  const d = new Date(unixSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yy} ${hh}:${min}`;
}

function MiniEquitySparkline({ detail }: { detail: BacktestResponse }) {
  const points = detail.equityCurve;
  if (points.length < 2) return null;
  const values = points.map((p) => p.equity);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 260;
  const h = 56;
  const poly = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const positive = values[values.length - 1]! >= values[0]!;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-14 w-full">
      <polyline
        fill="none"
        stroke={positive ? '#10b981' : '#f43f5e'}
        strokeWidth="2"
        points={poly}
      />
    </svg>
  );
}

export function BatchBacktestReportPanel({
  batch,
  drawerTabs,
  onCancel,
  onRetryFailed,
  onOpenCoinOnChart,
  onClose,
}: BatchBacktestReportPanelProps) {
  const [search, setSearch] = useState('');
  const [regimeFilter, setRegimeFilter] = useState<string>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('netPnlPct');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const [selectedRow, setSelectedRow] = useState<BatchCoinResultSummary | null>(null);
  const [coinDetail, setCoinDetail] = useState<BacktestResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toUpperCase();
    const list = batch.results.filter((r) => {
      if (q && !r.symbol.includes(q)) return false;
      if (regimeFilter !== 'ALL') {
        if (r.marketContext?.regime !== regimeFilter) return false;
      }
      return true;
    });

    const factor = sortDir === 'desc' ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * factor;
      const getVal = (r: BatchCoinResultSummary): number => {
        if (!r.metrics) return -1e9;
        if (sortKey === 'netPnlPct') return r.metrics.netPnlPct;
        if (sortKey === 'maxDrawdownPct') return r.metrics.maxDrawdownPct;
        if (sortKey === 'totalTrades') return r.metrics.totalTrades;
        if (sortKey === 'winRatePct') return r.metrics.winRatePct;
        if (sortKey === 'profitFactor') return r.metrics.profitFactor ?? -1;
        return 0;
      };
      return (getVal(a) - getVal(b)) * factor;
    });
  }, [batch.results, search, regimeFilter, sortKey, sortDir]);

  const handleOpenCoin = (row: BatchCoinResultSummary) => {
    if (row.status !== 'completed') return;
    setSelectedRow(row);
    setCoinDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    void fetchBatchCoinDetailApi(batch.id, row.symbol)
      .then(setCoinDetail)
      .catch((err: unknown) => {
        setDetailError(err instanceof Error ? err.message : 'Не удалось загрузить детали монеты');
      })
      .finally(() => setDetailLoading(false));
  };

  const handleExportAi = () => {
    setIsExporting(true);
    setExportError(null);
    void downloadBatchAiExportJson(batch.id)
      .catch((err: unknown) => {
        setExportError(err instanceof Error ? err.message : 'Ошибка экспорта JSON');
      })
      .finally(() => setIsExporting(false));
  };

  const paramsSummary = useMemo(
    () => formatStrategyParamsCompact(batch.strategyId, batch.params),
    [batch.strategyId, batch.params],
  );
  const execSummary = useMemo(() => formatExecutionCompact(batch.execution), [batch.execution]);

  return (
    <section
      data-testid="batch-backtest-report"
      className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 text-xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/30 pb-2 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-1.5">
          {drawerTabs}
          <span className="font-bold text-slate-900 dark:text-white">
            {batch.strategyName}
            {paramsSummary ? (
              <span className="ml-1 font-mono text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                ({paramsSummary})
              </span>
            ) : null}
          </span>
          <span
            data-testid="batch-config-summary"
            className="glass-control rounded-lg px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300"
          >
            {batch.timeframe} · {batch.candleLimit}св. · {execSummary} ·{' '}
            {batch.mode === 'random' ? 'Случ.' : 'Выбр.'} ({batch.totalSymbols})
          </span>
          {batch.status === 'running' ? (
            <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
              Протестировано {batch.completedCount + batch.failedCount} / {batch.totalSymbols} ({batch.progressPct}%)
            </span>
          ) : (
            <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              Готово: {batch.completedCount}/{batch.totalSymbols}
              {batch.failedCount > 0 ? ` (ошибок: ${batch.failedCount})` : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {batch.status === 'running' ? (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
            >
              <Square className="h-3 w-3" />
              <span>Отменить</span>
            </button>
          ) : batch.failedCount > 0 && onRetryFailed ? (
            <button
              type="button"
              onClick={onRetryFailed}
              data-testid="batch-retry-failed-btn"
              title="Повторно протестировать только монеты с ошибкой (уже готовые сохранятся)"
              className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Повторить ошибки ({batch.failedCount})</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleExportAi}
            disabled={isExporting || batch.completedCount === 0}
            data-testid="batch-export-ai-btn"
            className="glass-active-pill inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
            title="Скачать полный JSON-отчёт по всем монетам для анализа ИИ-агентом"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{isExporting ? 'Экспорт…' : 'Экспорт для AI (JSON)'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            data-testid="batch-clear-btn"
            title="Очистить результаты мульти-теста"
            className="glass-control inline-flex items-center gap-1 rounded-xl px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-300"
          >
            <Trash2 className="h-3 w-3" />
            <span className="hidden sm:inline">Очистить</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть мульти-отчёт"
            className="glass-control rounded-lg p-1 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Progress bar while running */}
      {batch.status === 'running' ? (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10">
          <div
            className="h-full rounded-full bg-sky-500 transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(2, batch.progressPct))}%` }}
          />
        </div>
      ) : null}

      {exportError ? (
        <div className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-600 dark:text-rose-300">
          {exportError}
        </div>
      ) : null}

      {/* Drill-down view for a specific coin */}
      {selectedRow ? (
        <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedRow(null);
                setCoinDetail(null);
              }}
              className="glass-control inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>К списку монет ({batch.totalSymbols})</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                {selectedRow.symbol}
              </span>
              {selectedRow.marketContext ? (
                <span
                  className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                    REGIME_BADGE_CLASS[selectedRow.marketContext.regime]
                  }`}
                >
                  {REGIME_LABELS[selectedRow.marketContext.regime]} ({selectedRow.marketContext.priceChangePct >= 0 ? '+' : ''}
                  {selectedRow.marketContext.priceChangePct}%)
                </span>
              ) : null}
              {coinDetail ? (
                <button
                  type="button"
                  onClick={() => onOpenCoinOnChart(selectedRow.symbol, coinDetail)}
                  className="glass-active-pill inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Открыть на графике</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Exact period, candles, timeframe & market stage */}
          <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="glass-control rounded-xl p-2">
              <div className="text-[10px] text-slate-500">Период теста</div>
              <div className="mt-0.5 font-mono text-[10px] font-semibold text-slate-800 dark:text-slate-200">
                {formatDateTime(selectedRow.fromTime)} — {formatDateTime(selectedRow.toTime)}
              </div>
            </div>
            <div className="glass-control rounded-xl p-2">
              <div className="text-[10px] text-slate-500">Таймфрейм / Свечи</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                {batch.timeframe} · {selectedRow.candlesCount} свечей
              </div>
            </div>
            <div className="glass-control rounded-xl p-2">
              <div className="text-[10px] text-slate-500">Net PnL</div>
              <div
                className={`mt-0.5 font-mono text-xs font-bold ${
                  (selectedRow.metrics?.netPnlPct ?? 0) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {selectedRow.metrics
                  ? `${selectedRow.metrics.netPnlPct >= 0 ? '+' : ''}${selectedRow.metrics.netPnlPct.toFixed(2)}% ($${selectedRow.metrics.netPnl.toFixed(2)})`
                  : '—'}
              </div>
            </div>
            <div className="glass-control rounded-xl p-2">
              <div className="text-[10px] text-slate-500">Сделки (Плюс / Минус)</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                {selectedRow.metrics
                  ? `${selectedRow.metrics.totalTrades} (${selectedRow.metrics.winningTrades}W / ${selectedRow.metrics.losingTrades}L) · WR ${selectedRow.metrics.winRatePct.toFixed(1)}%`
                  : '—'}
              </div>
            </div>
          </div>

          {selectedRow.exitBreakdown ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-slate-900/10 bg-white/35 px-2.5 py-1.5 font-mono text-[10px] dark:border-white/10 dark:bg-white/[0.03]">
              <span className="font-semibold text-slate-500">Выходы:</span>
              <span className="text-emerald-600 dark:text-emerald-400">
                TP: {selectedRow.exitBreakdown.takeProfit}
              </span>
              <span className="text-rose-600 dark:text-rose-400">
                SL: {selectedRow.exitBreakdown.stopLoss}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                Trail: {selectedRow.exitBreakdown.trailingStop}
              </span>
              <span className="text-slate-700 dark:text-slate-300">
                Сигнал: {selectedRow.exitBreakdown.signal}
              </span>
              {selectedRow.exitBreakdown.liquidation > 0 ? (
                <span className="font-bold text-rose-600">
                  Ликв.: {selectedRow.exitBreakdown.liquidation}
                </span>
              ) : null}
              {selectedRow.marketContext ? (
                <span className="ml-auto text-slate-500">
                  Ср. ATR: {selectedRow.marketContext.avgAtrPct}% · Диапазон: {selectedRow.marketContext.rangePct}%
                </span>
              ) : null}
            </div>
          ) : null}

          {detailLoading ? (
            <div className="py-6 text-center text-slate-500">Загрузка сделок и кривой капитала…</div>
          ) : detailError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-rose-600 dark:text-rose-300">
              {detailError}
            </div>
          ) : coinDetail ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div className="rounded-lg border border-slate-900/10 p-1.5 font-mono text-[10px] dark:border-white/10">
                  <div className="text-slate-500">Max DD</div>
                  <div className="font-semibold text-rose-500">
                    -{coinDetail.metrics.maxDrawdownPct.toFixed(2)}%
                  </div>
                </div>
                <div className="rounded-lg border border-slate-900/10 p-1.5 font-mono text-[10px] dark:border-white/10">
                  <div className="text-slate-500">Profit Factor</div>
                  <div className="font-semibold">
                    {coinDetail.metrics.profitFactor !== null
                      ? coinDetail.metrics.profitFactor.toFixed(2)
                      : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-900/10 p-1.5 font-mono text-[10px] dark:border-white/10">
                  <div className="text-slate-500">Комиссии / Фандинг</div>
                  <div className="font-semibold">
                    ${coinDetail.metrics.totalFees.toFixed(2)} / ${coinDetail.metrics.totalFunding.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-900/10 p-1.5 font-mono text-[10px] dark:border-white/10">
                  <div className="text-slate-500">Buy & Hold</div>
                  <div className="font-semibold">
                    {coinDetail.metrics.buyAndHoldReturnPct >= 0 ? '+' : ''}
                    {coinDetail.metrics.buyAndHoldReturnPct.toFixed(2)}%
                  </div>
                </div>
                <div className="rounded-lg border border-slate-900/10 p-1.5 font-mono text-[10px] dark:border-white/10">
                  <div className="text-slate-500">Walk-Forward OOS</div>
                  <div className="font-semibold">
                    {coinDetail.walkForward
                      ? `${coinDetail.walkForward.outOfSampleNetPnlPct >= 0 ? '+' : ''}${coinDetail.walkForward.outOfSampleNetPnlPct.toFixed(1)}% (${coinDetail.walkForward.verdict})`
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-900/10 bg-white/30 p-2 dark:border-white/10 dark:bg-white/[0.02]">
                <div className="mb-1 text-[10px] font-semibold text-slate-500">Кривая капитала</div>
                <MiniEquitySparkline detail={coinDetail} />
              </div>

              {coinDetail.trades.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-slate-900/10 dark:border-white/10">
                  <table className="w-full text-left font-mono text-[10px]">
                    <thead className="bg-slate-900/5 text-slate-500 dark:bg-white/5">
                      <tr>
                        <th className="px-2 py-1">Сторона</th>
                        <th className="px-2 py-1">Вход</th>
                        <th className="px-2 py-1">Выход</th>
                        <th className="px-2 py-1 text-right">Net PnL</th>
                        <th className="px-2 py-1">Причина выхода</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-900/10 dark:divide-white/10">
                      {coinDetail.trades.slice(0, 50).map((t) => (
                        <tr key={t.id}>
                          <td className="px-2 py-1 font-semibold">
                            <span className={t.side === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>
                              {t.side}
                            </span>
                          </td>
                          <td className="px-2 py-1">{formatDateTime(t.entryTime)}</td>
                          <td className="px-2 py-1">{formatDateTime(t.exitTime)}</td>
                          <td
                            className={`px-2 py-1 text-right font-semibold ${
                              t.netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {t.netPnl >= 0 ? '+' : ''}
                            ${t.netPnl.toFixed(2)} ({t.returnPct >= 0 ? '+' : ''}
                            {t.returnPct.toFixed(1)}%)
                          </td>
                          <td className="px-2 py-1 font-sans text-slate-600 dark:text-slate-300">
                            {t.exitReason}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-3 text-center text-slate-500">За выбранный период сделок не было.</div>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        /* Aggregate Summary + Coins Table */
        <div className="mt-2 flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          {/* Aggregate KPI Row */}
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Плюс / Минус</div>
              <div className="font-mono text-xs font-bold">
                <span className="text-emerald-600 dark:text-emerald-400">
                  {batch.profitableCoinsCount}
                </span>
                {' / '}
                <span className="text-rose-600 dark:text-rose-400">{batch.losingCoinsCount}</span>
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Медиана PnL</div>
              <div
                className={`font-mono text-xs font-bold ${
                  (batch.medianNetPnlPct ?? 0) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {batch.medianNetPnlPct !== null
                  ? `${batch.medianNetPnlPct >= 0 ? '+' : ''}${batch.medianNetPnlPct.toFixed(2)}%`
                  : '—'}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Ср. Max DD</div>
              <div className="font-mono text-xs font-bold text-rose-500">
                {batch.avgDrawdownPct !== null ? `-${batch.avgDrawdownPct.toFixed(2)}%` : '—'}
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">Лучшая / Худшая</div>
              <div className="truncate font-mono text-[11px] font-semibold">
                <span className="text-emerald-500">{batch.bestSymbol ?? '—'}</span>
                {' · '}
                <span className="text-rose-500">{batch.worstSymbol ?? '—'}</span>
              </div>
            </div>
            <div className="glass-control rounded-xl px-2.5 py-1.5">
              <div className="text-[10px] text-slate-500">По стадиям рынка</div>
              <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                <span className="text-emerald-500" title="Тренд вверх: монет (медиана PnL)">
                  ↑{batch.regimeSummary.BULL_TREND.count}({batch.regimeSummary.BULL_TREND.medianNetPnlPct >= 0 ? '+' : ''}{batch.regimeSummary.BULL_TREND.medianNetPnlPct}%)
                </span>
                <span className="text-rose-500" title="Тренд вниз: монет (медиана PnL)">
                  ↓{batch.regimeSummary.BEAR_TREND.count}({batch.regimeSummary.BEAR_TREND.medianNetPnlPct >= 0 ? '+' : ''}{batch.regimeSummary.BEAR_TREND.medianNetPnlPct}%)
                </span>
                <span className="text-slate-400" title="Боковик: монет (медиана PnL)">
                  ↔{batch.regimeSummary.SIDEWAYS.count}({batch.regimeSummary.SIDEWAYS.medianNetPnlPct >= 0 ? '+' : ''}{batch.regimeSummary.SIDEWAYS.medianNetPnlPct}%)
                </span>
              </div>
            </div>
          </div>

          {/* Search & Regime Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[160px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Фильтр по монете…"
                className="glass-control w-full rounded-xl py-1 pl-8 pr-2.5 text-xs text-slate-900 outline-none dark:text-white"
              />
            </div>
            <GlassSelect
              value={regimeFilter}
              onChange={setRegimeFilter}
              options={[
                { value: 'ALL', label: 'Все стадии рынка' },
                { value: 'BULL_TREND', label: 'Тренд ↑' },
                { value: 'BEAR_TREND', label: 'Тренд ↓' },
                { value: 'SIDEWAYS', label: 'Боковик' },
              ]}
              className="w-40 rounded-xl"
            />
            {batch.savedFilePath ? (
              <span
                className="hidden truncate font-mono text-[10px] text-slate-400 xl:inline"
                title={batch.savedFilePath}
              >
                Архив: {batch.savedFilePath.split(/[\\/]/).slice(-2).join('/')}
              </span>
            ) : null}
          </div>

          {/* Coins Table */}
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-900/10 dark:border-white/10">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 z-10 bg-slate-100/95 text-[10px] text-slate-500 backdrop-blur dark:bg-slate-900/95 dark:text-slate-400">
                <tr>
                  <th className="px-2.5 py-1.5">
                    <button
                      type="button"
                      onClick={() => handleSort('symbol')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      Монета <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5">Стадия рынка</th>
                  <th className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('netPnlPct')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      Net PnL % <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('maxDrawdownPct')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      Max DD <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('totalTrades')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      Сделки (W/L) <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('winRatePct')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      WR % <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort('profitFactor')}
                      className="inline-flex items-center gap-1 font-semibold hover:text-slate-900 dark:hover:text-white"
                    >
                      PF <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-1.5 text-right">Свечи</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/10 font-mono dark:divide-white/10">
                {filteredRows.map((row) => {
                  const clickable = row.status === 'completed';
                  return (
                    <tr
                      key={row.symbol}
                      onClick={() => handleOpenCoin(row)}
                      data-testid={`batch-coin-row-${row.symbol}`}
                      className={`transition-colors ${
                        clickable
                          ? 'cursor-pointer hover:bg-sky-500/10'
                          : 'opacity-70'
                      }`}
                    >
                      <td className="px-2.5 py-1.5 font-semibold text-slate-900 dark:text-white">
                        {row.symbol}
                      </td>
                      <td className="px-2 py-1.5 font-sans">
                        {row.marketContext ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                              REGIME_BADGE_CLASS[row.marketContext.regime]
                            }`}
                          >
                            {row.marketContext.regime === 'BULL_TREND' ? (
                              <TrendingUp className="h-2.5 w-2.5" />
                            ) : row.marketContext.regime === 'BEAR_TREND' ? (
                              <TrendingDown className="h-2.5 w-2.5" />
                            ) : null}
                            {REGIME_LABELS[row.marketContext.regime]}{' '}
                            <span className="font-mono">
                              {row.marketContext.priceChangePct >= 0 ? '+' : ''}
                              {row.marketContext.priceChangePct}%
                            </span>
                          </span>
                        ) : row.status === 'running' ? (
                          <span className="text-[10px] text-sky-500">Расчёт…</span>
                        ) : row.status === 'failed' ? (
                          <span
                            className="inline-block max-w-[160px] truncate text-[10px] text-rose-500"
                            title={row.error}
                          >
                            {row.error ? `Ошибка: ${row.error}` : 'Ошибка сети'}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">Ожидание</span>
                        )}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-right font-semibold ${
                          row.metrics
                            ? row.metrics.netPnlPct >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {row.metrics
                          ? `${row.metrics.netPnlPct >= 0 ? '+' : ''}${row.metrics.netPnlPct.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right text-rose-500">
                        {row.metrics ? `-${row.metrics.maxDrawdownPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {row.metrics
                          ? `${row.metrics.totalTrades} (${row.metrics.winningTrades}/${row.metrics.losingTrades})`
                          : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {row.metrics ? `${row.metrics.winRatePct.toFixed(0)}%` : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        {row.metrics?.profitFactor !== null && row.metrics?.profitFactor !== undefined
                          ? row.metrics.profitFactor.toFixed(2)
                          : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right text-slate-500">
                        {row.candlesCount > 0 ? row.candlesCount : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
