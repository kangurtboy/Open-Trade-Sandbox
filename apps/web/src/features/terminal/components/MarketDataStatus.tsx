import { AlertTriangle, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { ConnectionStatus } from '../types';

interface MarketDataStatusProps {
  status: ConnectionStatus;
  isLiveStream?: boolean;
  lastUpdatedAt: number | null;
  errorMessage: string | null;
  onRetry: () => void;
}

function formatTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function MarketDataStatus({
  status,
  isLiveStream = false,
  lastUpdatedAt,
  errorMessage,
  onRetry,
}: MarketDataStatusProps) {
  const badgeStyles: Record<ConnectionStatus, string> = {
    online:
      'border-emerald-400/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    loading:
      'border-sky-400/35 bg-sky-500/15 text-sky-700 dark:text-sky-300',
    stale:
      'border-amber-400/35 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    offline:
      'border-slate-400/35 bg-slate-500/15 text-slate-600 dark:text-slate-300',
    error:
      'border-rose-400/35 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  };

  const labels: Record<ConnectionStatus, string> = {
    online: 'Актуально',
    loading: 'Обновление…',
    stale: 'Устарело',
    offline: 'Офлайн',
    error: 'Ошибка API',
  };

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium backdrop-blur-md ${badgeStyles[status]}`}
        title={errorMessage ?? `Обновлено: ${formatTime(lastUpdatedAt)}`}
        data-testid="market-data-status"
      >
        {status === 'offline' ? (
          <WifiOff className="h-3.5 w-3.5" />
        ) : status === 'stale' || status === 'error' ? (
          <AlertTriangle className="h-3.5 w-3.5" />
        ) : (
          <Wifi className="h-3.5 w-3.5" />
        )}
        <span>{status === 'online' && isLiveStream ? 'Актуально · WS' : labels[status]}</span>
        {lastUpdatedAt ? (
          <span className="hidden text-[11px] opacity-80 sm:inline">
            {formatTime(lastUpdatedAt)}
          </span>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onRetry}
        title="Обновить данные"
        aria-label="Обновить данные"
        className="glass-control inline-flex items-center justify-center rounded-xl p-2 text-slate-600 dark:text-slate-300"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${status === 'loading' ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
}
