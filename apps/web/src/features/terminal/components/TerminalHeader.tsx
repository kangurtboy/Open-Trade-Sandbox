import type { MarketId, Timeframe } from '@ots/shared';
import {
  Bell,
  ChevronDown,
  FlaskConical,
  Maximize,
  Minimize,
  PanelRight,
  Settings,
  Shield,
  Sparkles,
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
  isLiveStream?: boolean;
  lastUpdatedAt: number | null;
  errorMessage: string | null;
  isFullscreen: boolean;
  paperStatus?: 'idle' | 'running' | 'paused' | 'stopped' | 'error' | null;
  paperEquity?: number | null;
  activeAlertsCount?: number;
  killSwitchEngaged?: boolean;
  appMode?: 'terminal' | 'research-lab';
  onChangeAppMode?: (mode: 'terminal' | 'research-lab') => void;
  onOpenMarketSelector: () => void;
  onToggleFavorite: () => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  onOpenAlerts?: () => void;
  onOpenAiAssistant?: () => void;
  onOpenSecurity?: () => void;
  onToggleFullscreen: () => void;
  onToggleWatchlist: () => void;
  onOpenPaperTab?: () => void;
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
  isLiveStream = false,
  lastUpdatedAt,
  errorMessage,
  isFullscreen,
  paperStatus,
  paperEquity,
  activeAlertsCount = 0,
  killSwitchEngaged = false,
  appMode = 'terminal',
  onChangeAppMode,
  onOpenMarketSelector,
  onToggleFavorite,
  onChangeTimeframe,
  onRetry,
  onOpenSettings,
  onOpenAlerts,
  onOpenAiAssistant,
  onOpenSecurity,
  onToggleFullscreen,
  onToggleWatchlist,
  onOpenPaperTab,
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

        {/* Top-level Workspace Mode Switcher: Terminal | Research Lab */}
        {onChangeAppMode ? (
          <div className="glass-control inline-flex items-center rounded-xl p-0.5 text-[11px]">
            <button
              type="button"
              data-testid="mode-terminal-btn"
              onClick={() => onChangeAppMode('terminal')}
              className={`rounded-lg px-2.5 py-1 font-semibold transition-all ${
                appMode === 'terminal'
                  ? 'glass-active-pill'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              Терминал
            </button>
            <button
              type="button"
              data-testid="mode-research-lab-btn"
              onClick={() => onChangeAppMode('research-lab')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition-all ${
                appMode === 'research-lab'
                  ? 'glass-active-pill'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <FlaskConical className="h-3 w-3" />
              <span>Research Lab</span>
            </button>
          </div>
        ) : null}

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
        {paperStatus === 'running' || paperStatus === 'paused' ? (
          <button
            type="button"
            onClick={onOpenPaperTab}
            data-testid="header-demo-badge"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-bold tracking-wide transition-colors ${
              paperStatus === 'running'
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                : 'border-slate-400/40 bg-slate-500/15 text-slate-700 dark:text-slate-200'
            }`}
            title="Активна виртуальная DEMO-сессия"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                paperStatus === 'running' ? 'animate-pulse bg-emerald-500' : 'bg-amber-400'
              }`}
            />
            <span>DEMO {paperStatus === 'running' ? 'LIVE' : 'PAUSED'}</span>
            {paperEquity !== null && paperEquity !== undefined ? (
              <span className="hidden font-mono sm:inline">${paperEquity.toFixed(2)}</span>
            ) : null}
          </button>
        ) : null}

        <MarketDataStatus
          status={status}
          isLiveStream={isLiveStream}
          lastUpdatedAt={lastUpdatedAt}
          errorMessage={errorMessage}
          onRetry={onRetry}
        />

        {/* Grouped Research & Safety tools */}
        <div className="glass-control flex items-center gap-0.5 rounded-xl p-0.5">
          {onOpenSecurity ? (
            <button
              type="button"
              onClick={onOpenSecurity}
              data-testid="open-security-btn"
              title="Безопасность, Read-Only API, Раннер 24/7 и Kill Switch"
              aria-label="Безопасность и Kill Switch"
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                killSwitchEngaged
                  ? 'bg-rose-500/20 text-rose-600 dark:text-rose-300'
                  : 'text-emerald-600 hover:bg-slate-900/5 dark:text-emerald-400 dark:hover:bg-white/10'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              {killSwitchEngaged ? (
                <span className="hidden font-bold sm:inline">KILL SWITCH</span>
              ) : (
                <span className="hidden xl:inline">Защита</span>
              )}
            </button>
          ) : null}

          {onOpenAiAssistant ? (
            <button
              type="button"
              onClick={onOpenAiAssistant}
              data-testid="open-ai-assistant-btn"
              title="Опциональный ИИ-ассистент исследований"
              aria-label="ИИ-ассистент"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-sky-600 transition-colors hover:bg-slate-900/5 dark:text-sky-300 dark:hover:bg-white/10"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">ИИ</span>
            </button>
          ) : null}

          {onOpenAlerts ? (
            <button
              type="button"
              onClick={onOpenAlerts}
              data-testid="open-alerts-btn"
              title="Рыночные алерты"
              aria-label="Рыночные алерты"
              className="relative inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/10"
            >
              <Bell className="h-3.5 w-3.5" />
              {activeAlertsCount > 0 ? (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold text-slate-950">
                  {activeAlertsCount}
                </span>
              ) : null}
            </button>
          ) : null}
        </div>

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
