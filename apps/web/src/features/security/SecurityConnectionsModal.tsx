import type {
  ExchangeAccountSnapshotResponse,
  MarketId,
  RunnerStatusResponse,
  SecurityStatusResponse,
} from '@ots/shared';
import {
  FileText,
  KeyRound,
  Lock,
  OctagonAlert,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  connectReadOnlyExchangeApi,
  engageKillSwitchApi,
  fetchExchangeSnapshotApi,
  fetchRunnerStatus,
  fetchSecurityStatus,
  reconcileRunnerApi,
  resetKillSwitchApi,
  revokeExchangeConnectionApi,
  stopRunnerJobApi,
} from '../../services/api/securityApi';

interface SecurityConnectionsModalProps {
  isOpen: boolean;
  onStatusChange?: (status: SecurityStatusResponse) => void;
  onClose: () => void;
}

export function SecurityConnectionsModal({
  isOpen,
  onStatusChange,
  onClose,
}: SecurityConnectionsModalProps) {
  const [tab, setTab] = useState<'connections' | 'kill-switch' | 'runner' | 'audit'>('connections');
  const [status, setStatus] = useState<SecurityStatusResponse | null>(null);
  const [runnerStatus, setRunnerStatus] = useState<RunnerStatusResponse | null>(null);
  const [market, setMarket] = useState<MarketId>('binance-futures');
  const [label, setLabel] = useState('Мой портфель (Read-Only)');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [snapshot, setSnapshot] = useState<ExchangeAccountSnapshotResponse | null>(null);
  const [killReason, setKillReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = () => {
    void fetchSecurityStatus()
      .then((res) => {
        setStatus(res);
        onStatusChange?.(res);
      })
      .catch(() => {});
    void fetchRunnerStatus()
      .then(setRunnerStatus)
      .catch(() => {});
  };

  useEffect(() => {
    if (isOpen) {
      loadStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    void connectReadOnlyExchangeApi({ market, label, apiKey, apiSecret })
      .then(() => {
        setApiKey('');
        setApiSecret('');
        loadStatus();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Ошибка добавления ключа');
      })
      .finally(() => setBusy(false));
  };

  const handleSync = (id: string) => {
    setBusy(true);
    setError(null);
    void fetchExchangeSnapshotApi(id)
      .then((snap) => {
        setSnapshot(snap);
        loadStatus();
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Ошибка read-only синхронизации');
        loadStatus();
      })
      .finally(() => setBusy(false));
  };

  const handleRevoke = (id: string) => {
    setBusy(true);
    void revokeExchangeConnectionApi(id)
      .then(() => {
        if (snapshot?.connection.id === id) setSnapshot(null);
        loadStatus();
      })
      .finally(() => setBusy(false));
  };

  const handleEngageKillSwitch = () => {
    setBusy(true);
    setError(null);
    void engageKillSwitchApi({ reason: killReason.trim() || undefined })
      .then((res) => {
        setStatus(res);
        onStatusChange?.(res);
        setKillReason('');
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Ошибка Kill Switch'))
      .finally(() => setBusy(false));
  };

  const handleResetKillSwitch = () => {
    setBusy(true);
    setError(null);
    void resetKillSwitchApi()
      .then((res) => {
        setStatus(res);
        onStatusChange?.(res);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Ошибка снятия Kill Switch'))
      .finally(() => setBusy(false));
  };

  const ksEngaged = status?.killSwitch.engaged ?? false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Безопасность, Read-Only ключи и Kill Switch"
      data-testid="security-modal"
    >
      <div className="glass-panel flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/30 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Безопасность · Read-Only API · Kill Switch
            </h2>
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              <Lock className="h-3 w-3" />
              AES-256-GCM · READ-ONLY
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель безопасности"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/25 px-4 py-2 dark:border-white/10">
          <div className="glass-control inline-flex rounded-xl p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('connections')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'connections' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Ключи Read-Only ({status?.connections.length ?? 0})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('kill-switch')}
              data-testid="security-tab-kill-switch"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'kill-switch' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <OctagonAlert className="h-3.5 w-3.5" />
              <span>Kill Switch {ksEngaged ? '(АКТИВЕН)' : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('runner')}
              data-testid="security-tab-runner"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'runner' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              <span>Раннер 24/7 ({runnerStatus?.jobs.length ?? 0})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              data-testid="security-tab-audit"
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                tab === 'audit' ? 'glass-active-pill' : 'text-slate-500 dark:text-slate-300'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Журнал аудита ({status?.auditLog.length ?? 0})</span>
            </button>
          </div>

          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            Vault: {status?.vaultMode ?? '—'} · Live Trading: OFF
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-600 dark:text-rose-300">
              {error}
            </div>
          ) : null}

          {tab === 'connections' ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
                <strong className="font-semibold">Только чтение (READ-ONLY):</strong> добавляйте
                исключительно API-ключи без прав на торговлю и вывод средств. Ключи шифруются на
                сервере алгоритмом AES-256-GCM и никогда не возвращаются в браузер.
              </div>

              <form onSubmit={handleConnect} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  aria-label="Биржа"
                  value={market}
                  onChange={(e) => setMarket(e.target.value as MarketId)}
                  className="glass-control rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
                >
                  <option value="binance-futures">Binance USDT-M Futures (Read-Only)</option>
                  <option value="bybit-futures">Bybit Linear Futures (Read-Only)</option>
                </select>
                <input
                  type="text"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Название подключения"
                  className="glass-control rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="API Key (Read-Only)"
                  data-testid="security-apikey-input"
                  className="glass-control rounded-xl px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-white"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder="API Secret"
                  data-testid="security-apisecret-input"
                  className="glass-control rounded-xl px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="security-connect-btn"
                  className="glass-active-pill inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold sm:col-span-2 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>Зашифровать и добавить READ-ONLY ключ</span>
                </button>
              </form>

              {status && status.connections.length > 0 ? (
                <div className="space-y-2">
                  {status.connections.map((conn) => (
                    <div
                      key={conn.id}
                      data-testid="security-connection-item"
                      className="glass-control flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
                    >
                      <div>
                        <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                          <span>{conn.label}</span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                            {conn.permissionMode}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {conn.market} · {conn.apiKeyMasked}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSync(conn.id)}
                          className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Синхр.</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRevoke(conn.id)}
                          aria-label="Удалить ключ"
                          className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              {snapshot ? (
                <div className="rounded-xl border border-slate-900/10 bg-white/35 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="mb-1.5 font-semibold text-slate-900 dark:text-white">
                    Read-Only снимок ({snapshot.connection.label})
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    Балансов: {snapshot.balances.length} · Позиций: {snapshot.positions.length}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'kill-switch' ? (
            <div className="space-y-3">
              <div
                className={`rounded-xl border p-4 ${
                  ksEngaged
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-bold">
                  <ShieldAlert className="h-5 w-5" />
                  <span>
                    {ksEngaged
                      ? 'KILL SWITCH АКТИВЕН — ВСЕ СЕССИИ ОСТАНОВЛЕНЫ'
                      : 'Kill Switch в дежурном режиме (не активирован)'}
                  </span>
                </div>
                <p className="mt-1 text-xs opacity-90">
                  Активация Kill Switch мгновенно останавливает активные DEMO-сессии, закрывает
                  открытые виртуальные позиции и блокирует запуск любых новых алгоритмов до ручного
                  снятия блокировки.
                </p>
              </div>

              {!ksEngaged ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={killReason}
                    onChange={(e) => setKillReason(e.target.value)}
                    placeholder="Причина экстренной остановки (опционально)"
                    className="glass-control flex-1 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleEngageKillSwitch}
                    data-testid="engage-kill-switch-btn"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    <OctagonAlert className="h-4 w-4" />
                    <span>Активировать Kill Switch</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleResetKillSwitch}
                  data-testid="reset-kill-switch-btn"
                  className="glass-active-pill inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Снять Kill Switch и разрешить запуск сессий</span>
                </button>
              )}
            </div>
          ) : null}

          {tab === 'runner' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-900/10 bg-white/35 p-3 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="space-y-0.5 text-[11px]">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Автономный серверный раннер стратегий (Phase 7B)
                  </div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    Live Execution: {runnerStatus?.liveTradingEnabled ? 'AUTHORIZED' : 'LOCKED (OTS_ENABLE_LIVE_TRADING=false)'}{' '}
                    · Персистентность: {runnerStatus?.persistenceEnabled ? 'ON' : 'MEMORY'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    void reconcileRunnerApi()
                      .then((res) => {
                        setRunnerStatus(res);
                        loadStatus();
                      })
                      .finally(() => setBusy(false));
                  }}
                  className="glass-control inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Сверить состояние</span>
                </button>
              </div>

              {(runnerStatus?.jobs.length ?? 0) === 0 ? (
                <div className="py-4 text-center text-slate-500 dark:text-slate-400">
                  Активных фоновых серверных задач нет. Автономные задачи работают на сервере
                  независимо от браузера и подчиняются Kill Switch.
                </div>
              ) : (
                <div className="space-y-2">
                  {runnerStatus!.jobs.map((job) => (
                    <div
                      key={job.id}
                      className="glass-control flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                    >
                      <div className="font-mono text-[11px]">
                        <div className="font-sans font-semibold text-slate-900 dark:text-white">
                          {job.strategyName} · {job.symbol} ({job.timeframe}) [{job.mode}]
                        </div>
                        <div className="text-slate-500">
                          Статус: {job.status} · Тиков: {job.ticksProcessed} · Ордеров:{' '}
                          {job.ordersSubmitted}
                        </div>
                      </div>
                      {job.status === 'running' ? (
                        <button
                          type="button"
                          onClick={() => {
                            void stopRunnerJobApi(job.id).then(loadStatus);
                          }}
                          className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-rose-500"
                        >
                          <Square className="h-3 w-3" />
                          <span>Стоп</span>
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {tab === 'audit' ? (
            <table className="w-full border-collapse text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-slate-200/60 text-slate-500 dark:border-white/10">
                  <th className="py-1 pr-2">#</th>
                  <th className="py-1 pr-2">Категория</th>
                  <th className="py-1 pr-2">Событие</th>
                  <th className="py-1">Детали</th>
                </tr>
              </thead>
              <tbody>
                {(status?.auditLog ?? []).map((entry) => (
                  <tr
                    key={entry.id}
                    className="border-b border-slate-200/40 dark:border-white/5"
                  >
                    <td className="py-1.5 pr-2 text-slate-400">{entry.seq}</td>
                    <td className="py-1.5 pr-2 font-semibold">{entry.category}</td>
                    <td
                      className={`py-1.5 pr-2 font-semibold ${
                        entry.severity === 'critical'
                          ? 'text-rose-500'
                          : entry.severity === 'warning'
                            ? 'text-amber-500'
                            : 'text-emerald-500'
                      }`}
                    >
                      {entry.action}
                    </td>
                    <td className="py-1.5 font-sans text-[11px] text-slate-600 dark:text-slate-300">
                      {entry.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
    </div>
  );
}
