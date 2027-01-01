import type { PaperReconciliationResponse, PaperStateResponse } from '@ots/shared';
import {
  ChevronDown,
  ChevronUp,
  Download,
  GitCompareArrows,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { reconcilePaperApi } from '../../services/api/paperApi';
import { exportTradesCsv } from '../../services/exportUtils';

interface PaperMonitorPanelProps {
  paperState: PaperStateResponse;
  pricePrecision: number;
  isBusy: boolean;
  drawerTabs?: ReactNode;
  onClosePosition: (symbol: string) => void;
  onClearHistory?: () => void;
  onDismiss: () => void;
}

type MonitorTab = 'positions' | 'orders' | 'trades' | 'ledger' | 'assumptions';

function formatIsoShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function PaperMonitorPanel({
  paperState,
  pricePrecision,
  isBusy,
  drawerTabs,
  onClosePosition,
  onClearHistory,
  onDismiss,
}: PaperMonitorPanelProps) {
  const [tab, setTab] = useState<MonitorTab>('positions');
  const [collapsed, setCollapsed] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<PaperReconciliationResponse | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const { account, session, positions, orders, trades, ledger, riskRejections, assumptions } =
    paperState;

  const handleReconcile = () => {
    setReconciling(true);
    setReconcileError(null);
    void reconcilePaperApi()
      .then(setReconcileResult)
      .catch((err: unknown) =>
        setReconcileError(err instanceof Error ? err.message : 'Ошибка сверки'),
      )
      .finally(() => setReconciling(false));
  };

  const hasClearableHistory =
    orders.length > 0 ||
    trades.length > 0 ||
    ledger.length > 0 ||
    riskRejections.length > 0 ||
    Boolean(reconcileResult) ||
    Boolean(reconcileError);

  return (
    <section
      aria-label="Монитор DEMO-счёта"
      data-testid="paper-monitor-panel"
      className={`flex flex-col overflow-hidden ${collapsed ? '' : 'min-h-0 flex-1'}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 px-3 py-1.5 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-2">
          {drawerTabs}
          <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            DEMO · PAPER
          </span>
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            {session ? `${session.strategyName} · ${session.symbol} (${session.timeframe})` : 'Виртуальный счёт'}
          </span>
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
            Эквити: <strong>${account.equity.toFixed(2)}</strong>
          </span>
          <span
            className={`font-mono text-xs font-semibold ${
              account.unrealizedPnl >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            uPnL: {account.unrealizedPnl >= 0 ? '+' : ''}${account.unrealizedPnl.toFixed(2)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!collapsed ? (
            <div className="glass-control flex rounded-xl p-0.5 text-[11px]" role="tablist">
              {(
                [
                  ['positions', `Позиции (${positions.length})`],
                  ['orders', `Ордера (${orders.length})`],
                  ['trades', `Сделки (${trades.length})`],
                  ['ledger', `Проводки (${ledger.length})`],
                  ['assumptions', `Риск (${riskRejections.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`rounded-lg px-2 py-0.5 font-medium transition-all ${
                    tab === id
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          {session ? (
            <button
              type="button"
              disabled={reconciling}
              onClick={handleReconcile}
              title="Сверить DEMO-сессию с детерминированным бэктестом"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-sky-600 disabled:opacity-50 dark:text-sky-300"
            >
              <GitCompareArrows className="h-3 w-3" />
              <span className="hidden sm:inline">{reconciling ? 'Сверка...' : 'Сверить'}</span>
            </button>
          ) : null}

          {trades.length > 0 ? (
            <button
              type="button"
              onClick={() => exportTradesCsv(trades, session?.symbol ?? 'DEMO')}
              title="Экспортировать историю DEMO-сделок в CSV"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium text-slate-600 dark:text-slate-300"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
          ) : null}

          {onClearHistory && hasClearableHistory ? (
            <button
              type="button"
              disabled={isBusy}
              data-testid="paper-clear-history-btn"
              onClick={() => {
                setReconcileResult(null);
                setReconcileError(null);
                onClearHistory();
              }}
              title="Очистить историю ордеров, сделок, проводок и сообщений (позиции и баланс сохранятся)"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium text-rose-600 disabled:opacity-50 dark:text-rose-300"
            >
              <Trash2 className="h-3 w-3" />
              <span className="hidden sm:inline">Очистить</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Развернуть панель DEMO' : 'Свернуть панель DEMO'}
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Скрыть монитор DEMO"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Body */}
      {!collapsed ? (
        <div className="min-h-0 flex-1 overflow-auto p-2.5 text-xs">
          {reconcileError ? (
            <div className="mb-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
              {reconcileError}
            </div>
          ) : null}
          {reconcileResult ? (
            <div className="glass-control mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 font-mono text-[11px]">
              <span>
                Сверка DEMO vs Backtest: сд.{' '}
                <strong>
                  {reconcileResult.paperTradesCount} / {reconcileResult.backtestTradesCount}
                </strong>{' '}
                · PnL{' '}
                <strong>
                  ${reconcileResult.paperRealizedNetPnl.toFixed(2)} / $
                  {reconcileResult.backtestNetPnl.toFixed(2)}
                </strong>{' '}
                · Drift:{' '}
                <strong
                  className={
                    Math.abs(reconcileResult.pnlDriftUsdt) < 0.05
                      ? 'text-emerald-500'
                      : 'text-amber-500'
                  }
                >
                  {reconcileResult.pnlDriftUsdt >= 0 ? '+' : ''}$
                  {reconcileResult.pnlDriftUsdt.toFixed(2)}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setReconcileResult(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
          {tab === 'positions' ? (
            positions.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                Открытых DEMO-позиций нет. Стратегия ожидает подтверждённый сигнал на закрытии свечи.
              </div>
            ) : (
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                    <th className="py-1 pr-2">Пара</th>
                    <th className="py-1 pr-2">Сторона</th>
                    <th className="py-1 pr-2">Объём</th>
                    <th className="py-1 pr-2">Вход</th>
                    <th className="py-1 pr-2">Марк</th>
                    <th className="py-1 pr-2">SL / TP / Liq</th>
                    <th className="py-1 pr-2">Маржа</th>
                    <th className="py-1 pr-2">Нереал. PnL</th>
                    <th className="py-1 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((pos) => (
                    <tr
                      key={pos.id}
                      className="border-b border-slate-200/40 dark:border-white/5"
                    >
                      <td className="py-1.5 pr-2 font-semibold">{pos.symbol}</td>
                      <td
                        className={`py-1.5 pr-2 font-bold ${
                          pos.side === 'LONG' ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {pos.side} {pos.leverage}x
                      </td>
                      <td className="py-1.5 pr-2">{pos.quantity}</td>
                      <td className="py-1.5 pr-2">{pos.entryPrice.toFixed(pricePrecision)}</td>
                      <td className="py-1.5 pr-2">{pos.markPrice.toFixed(pricePrecision)}</td>
                      <td className="py-1.5 pr-2 text-[10px]">
                        <span className="text-rose-500">
                          {pos.stopLossPrice ? pos.stopLossPrice.toFixed(pricePrecision) : '—'}
                        </span>
                        {' / '}
                        <span className="text-emerald-500">
                          {pos.takeProfitPrice ? pos.takeProfitPrice.toFixed(pricePrecision) : '—'}
                        </span>
                        {' / '}
                        <span className="text-amber-500">
                          {pos.liquidationPrice ? pos.liquidationPrice.toFixed(pricePrecision) : '—'}
                        </span>
                      </td>
                      <td className="py-1.5 pr-2">${pos.marginUsed.toFixed(2)}</td>
                      <td
                        className={`py-1.5 pr-2 font-semibold ${
                          pos.unrealizedPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)}
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onClosePosition(pos.symbol)}
                          className="rounded-md bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300"
                        >
                          Закрыть
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : null}

          {tab === 'orders' ? (
            orders.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                История DEMO-ордеров пока пуста.
              </div>
            ) : (
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                    <th className="py-1 pr-2">Время</th>
                    <th className="py-1 pr-2">Пара</th>
                    <th className="py-1 pr-2">Сторона</th>
                    <th className="py-1 pr-2">Статус</th>
                    <th className="py-1 pr-2">Исполнено</th>
                    <th className="py-1 pr-2">Цена</th>
                    <th className="py-1 pr-2">Комиссия</th>
                    <th className="py-1">Причина</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.slice(0, 30).map((ord) => (
                    <tr
                      key={ord.id}
                      className="border-b border-slate-200/40 dark:border-white/5"
                    >
                      <td className="py-1 pr-2 text-slate-500">{formatIsoShort(ord.createdAt)}</td>
                      <td className="py-1 pr-2">{ord.symbol}</td>
                      <td
                        className={`py-1 pr-2 font-semibold ${
                          ord.side === 'BUY' ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {ord.side}
                      </td>
                      <td className="py-1 pr-2">
                        <span
                          className={`rounded px-1 py-0.5 text-[10px] ${
                            ord.status === 'FILLED'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                              : ord.status === 'REJECTED'
                                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td className="py-1 pr-2">
                        {ord.filledQty} / {ord.requestedQty}
                      </td>
                      <td className="py-1 pr-2">
                        {ord.avgFillPrice !== null ? ord.avgFillPrice.toFixed(pricePrecision) : '—'}
                      </td>
                      <td className="py-1 pr-2">${ord.feePaid.toFixed(4)}</td>
                      <td className="max-w-xs truncate py-1 font-sans text-[11px] text-slate-600 dark:text-slate-300">
                        {ord.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : null}

          {tab === 'trades' ? (
            trades.length === 0 ? (
              <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                Завершённых DEMO-сделок пока нет.
              </div>
            ) : (
              <table className="w-full border-collapse text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                    <th className="py-1 pr-2">Сторона</th>
                    <th className="py-1 pr-2">Вход → Выход</th>
                    <th className="py-1 pr-2">Объём</th>
                    <th className="py-1 pr-2">Комиссии</th>
                    <th className="py-1 pr-2">Фандинг</th>
                    <th className="py-1 pr-2">Net PnL</th>
                    <th className="py-1">Причина выхода</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice(0, 30).map((t) => (
                    <tr
                      key={t.id}
                      className="border-b border-slate-200/40 dark:border-white/5"
                    >
                      <td
                        className={`py-1 pr-2 font-semibold ${
                          t.side === 'LONG' ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {t.side}
                      </td>
                      <td className="py-1 pr-2">
                        {t.entryPrice.toFixed(pricePrecision)} → {t.exitPrice.toFixed(pricePrecision)}
                      </td>
                      <td className="py-1 pr-2">{t.quantity}</td>
                      <td className="py-1 pr-2">-${t.feesPaid.toFixed(4)}</td>
                      <td className="py-1 pr-2">${(-t.fundingPaid).toFixed(4)}</td>
                      <td
                        className={`py-1 pr-2 font-semibold ${
                          t.netPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {t.netPnl >= 0 ? '+' : ''}${t.netPnl.toFixed(2)} ({t.returnPct}%)
                      </td>
                      <td className="max-w-xs truncate py-1 font-sans text-[11px] text-slate-600 dark:text-slate-300">
                        {t.exitReason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : null}

          {tab === 'ledger' ? (
            <table className="w-full border-collapse text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                  <th className="py-1 pr-2">#</th>
                  <th className="py-1 pr-2">Время</th>
                  <th className="py-1 pr-2">Тип</th>
                  <th className="py-1 pr-2">Сумма</th>
                  <th className="py-1 pr-2">Баланс</th>
                  <th className="py-1">Описание</th>
                </tr>
              </thead>
              <tbody>
                {ledger.slice(0, 50).map((entry) => (
                  <tr
                    key={entry.id}
                    className="border-b border-slate-200/40 dark:border-white/5"
                  >
                    <td className="py-1 pr-2 text-slate-400">{entry.seq}</td>
                    <td className="py-1 pr-2 text-slate-500">{formatIsoShort(entry.time)}</td>
                    <td className="py-1 pr-2 font-semibold">{entry.type}</td>
                    <td
                      className={`py-1 pr-2 font-semibold ${
                        entry.amount >= 0 ? 'text-emerald-500' : 'text-rose-500'
                      }`}
                    >
                      {entry.amount >= 0 ? '+' : ''}${entry.amount.toFixed(4)}
                    </td>
                    <td className="py-1 pr-2">${entry.balanceAfter.toFixed(4)}</td>
                    <td className="py-1 font-sans text-[11px] text-slate-600 dark:text-slate-300">
                      {entry.note}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}

          {tab === 'assumptions' ? (
            <div className="space-y-2">
              {riskRejections.length > 0 ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2">
                  <div className="mb-1 flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-300">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Отклонения Risk Manager ({riskRejections.length})</span>
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-rose-700 dark:text-rose-200">
                    {riskRejections.slice(0, 10).map((r, idx) => (
                      <li key={`${r.time}-${idx}`}>
                        [{r.action}] {r.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <ul className="list-disc space-y-1 pl-4 text-[11px] text-slate-600 dark:text-slate-300">
                {assumptions.map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
