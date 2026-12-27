import type { MarketId, Timeframe } from '@ots/shared';
import {
  ChevronDown,
  Maximize,
  Minimize,
  PanelRight,
  Settings,
  Star,
} from 'lucide-react';
import type { ConnectionStatus } from '../types';
import { MarketDataStatus } from './MarketDataStatus';
import { TimeframeSelector } from './TimeframeSelector';

interface TerminalHeaderProps {
  market: MarketId;
  marketLabel: string;
  symbol: string;
  timeframe: Timeframe;
  lastPrice: number | null;
  pricePrecision: number;
  isFavorite: boolean;
  status: ConnectionStatus;
  lastUpdatedAt: number | null;
  errorMessage: string | null;
  isFullscreen: boolean;
  onOpenMarketSelector: () => void;
  onToggleFavorite: () => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  onToggleFullscreen: () => void;
  onToggleWatchlist: () => void;
}

export function TerminalHeader({
  market,
  marketLabel,
  symbol,
  timeframe,
  lastPrice,
  pricePrecision,
  isFavorite,
  status,
  lastUpdatedAt,
  errorMessage,
  isFullscreen,
  onOpenMarketSelector,
  onToggleFavorite,
  onChangeTimeframe,
  onRetry,
  onOpenSettings,
  onToggleFullscreen,
  onToggleWatchlist,
}: TerminalHeaderProps) {
  return (
    <header className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Brand mark */}
        <div className="mr-1 hidden items-center gap-2 lg:flex">
          <div className="glass-active-pill flex h-8 w-8 items-center justify-center rounded-xl text-xs font-bold tracking-tight">
            OTS
          </div>
          <span className="text-xs font-semibold tracking-wider text-slate-600 dark:text-slate-300">
            SANDBOX
          </span>
        </div>

        {/* Market + Symbol picker button */}
        <button
          type="button"
          onClick={onOpenMarketSelector}
          data-testid="symbol-selector-trigger"
          className="glass-control inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-left"
        >
          <div className="flex flex-col leading-tight">
            <span className="text-sm font-bold text-slate-900 dark:text-white">
              {symbol}
            </span>
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {marketLabel}
            </span>
          </div>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </button>

        {/* Favorite toggle */}
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-label={isFavorite ? 'Удалить из избранного' : 'Добавить в избранное'}
          title={isFavorite ? 'Удалить из избранного' : 'Добавить в избранное'}
          className="glass-control rounded-xl p-2 text-slate-500 dark:text-slate-300"
        >
          <Star className={`h-4 w-4 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
        </button>

        {/* Live last price */}
        {lastPrice !== null ? (
          <div
            className="glass-control hidden flex-col rounded-xl px-3 py-1 leading-tight sm:flex"
            data-market={market}
          >
            <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
              {lastPrice.toFixed(Math.min(pricePrecision, 6))}
            </span>
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
              USDT PERP
            </span>
          </div>
        ) : null}

        <TimeframeSelector value={timeframe} onChange={onChangeTimeframe} />
      </div>

      <div className="flex items-center gap-1.5">
        <MarketDataStatus
          status={status}
          lastUpdatedAt={lastUpdatedAt}
          errorMessage={errorMessage}
          onRetry={onRetry}
        />

        <button
          type="button"
          onClick={onOpenSettings}
          title="Настройки графика"
          aria-label="Настройки графика"
          className="glass-control rounded-xl p-2 text-slate-600 dark:text-slate-300"
        >
          <Settings className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим'}
          aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим'}
          className="glass-control hidden rounded-xl p-2 text-slate-600 sm:inline-flex dark:text-slate-300"
        >
          {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={onToggleWatchlist}
          title="Панель избранного (вотчлист)"
          aria-label="Панель избранного"
          className="glass-control rounded-xl p-2 text-slate-600 dark:text-slate-300"
        >
          <PanelRight className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
