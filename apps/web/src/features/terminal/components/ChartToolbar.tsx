import {
  ChevronDown,
  Columns2,
  LineChart,
  Maximize2,
  Minus,
  MousePointer,
  Ruler,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AVAILABLE_INDICATORS, type IndicatorId } from '../indicators';
import type { DrawingTool } from '../types';

interface ChartToolbarProps {
  activeTool: DrawingTool;
  levelsCount: number;
  measureSummary: string | null;
  enabledIndicators: IndicatorId[];
  isSplitView: boolean;
  onSelectTool: (tool: DrawingTool) => void;
  onToggleIndicator: (id: IndicatorId) => void;
  onToggleSplitView: () => void;
  onClearLevels: () => void;
  onFitContent: () => void;
}

export function ChartToolbar({
  activeTool,
  levelsCount,
  measureSummary,
  enabledIndicators,
  isSplitView,
  onSelectTool,
  onToggleIndicator,
  onToggleSplitView,
  onClearLevels,
  onFitContent,
}: ChartToolbarProps) {
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!indicatorsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIndicatorsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [indicatorsOpen]);

  const btn = (active: boolean) =>
    `inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium transition-all ${
      active
        ? 'glass-active-pill'
        : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
    }`;

  return (
    <div className="relative z-20 flex h-10 flex-nowrap items-center justify-between gap-2 border-b border-white/40 bg-white/30 px-2.5 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.03]">
      <div className="flex min-w-0 items-center gap-1" role="toolbar" aria-label="Инструменты графика">
        <button
          type="button"
          onClick={() => onSelectTool('pointer')}
          aria-pressed={activeTool === 'pointer'}
          className={btn(activeTool === 'pointer')}
          title="Курсор (Esc)"
        >
          <MousePointer className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Курсор</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('horizontal-line')}
          aria-pressed={activeTool === 'horizontal-line'}
          className={btn(activeTool === 'horizontal-line')}
          title="Горизонтальный уровень (остаётся активным до нажатия Esc)"
        >
          <Minus className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Уровень</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('measure')}
          aria-pressed={activeTool === 'measure'}
          className={btn(activeTool === 'measure')}
          title="Линейка измерения цены"
        >
          <Ruler className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Линейка</span>
        </button>

        {levelsCount > 0 ? (
          <button
            type="button"
            onClick={onClearLevels}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/15 dark:text-rose-400"
            title="Удалить все уровни"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>({levelsCount})</span>
          </button>
        ) : null}

        <div className="mx-0.5 hidden h-4 w-px bg-slate-300/70 sm:block dark:bg-white/15" />

        {/* Compact Indicators Dropdown (prevents 2-row wrapping in 1x2 split mode) */}
        <div ref={dropdownRef} className="relative">
          <button
            type="button"
            data-testid="indicators-menu-trigger"
            onClick={() => setIndicatorsOpen((v) => !v)}
            aria-expanded={indicatorsOpen}
            className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium transition-all ${
              enabledIndicators.length > 0
                ? 'glass-active-pill'
                : 'text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
            }`}
            title="Технические индикаторы на графике"
          >
            <LineChart className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Индикаторы</span>
            {enabledIndicators.length > 0 ? (
              <span className="rounded-md bg-white/20 px-1 font-mono text-[10px]">
                {enabledIndicators.length}
              </span>
            ) : null}
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {indicatorsOpen ? (
            <div
              role="menu"
              aria-label="Список технических индикаторов"
              className="glass-modal absolute left-0 top-full z-40 mt-1.5 w-56 rounded-2xl p-1.5 shadow-xl"
            >
              {AVAILABLE_INDICATORS.map((ind) => {
                const active = enabledIndicators.includes(ind.id);
                return (
                  <button
                    key={ind.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={active}
                    data-testid={`indicator-toggle-${ind.id}`}
                    onClick={() => onToggleIndicator(ind.id)}
                    className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                      active
                        ? 'bg-slate-900/10 font-semibold text-slate-900 dark:bg-white/10 dark:text-white'
                        : 'text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: ind.color }}
                      />
                      <span>{ind.label}</span>
                    </span>
                    <span
                      className={`font-mono text-[10px] ${
                        active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {active ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {measureSummary ? (
          <span className="glass-control hidden rounded-xl px-2 py-0.5 font-mono text-[11px] font-medium text-slate-800 md:inline dark:text-slate-100">
            {measureSummary}
          </span>
        ) : null}

        <button
          type="button"
          onClick={onToggleSplitView}
          aria-pressed={isSplitView}
          data-testid="toggle-split-chart"
          className={`hidden shrink-0 items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium transition-all lg:inline-flex ${
            isSplitView ? 'glass-active-pill' : 'glass-control text-slate-700 dark:text-slate-200'
          }`}
          title="Мульти-график (1×2)"
        >
          <Columns2 className="h-3.5 w-3.5" />
          <span>1×2</span>
        </button>

        <button
          type="button"
          onClick={onFitContent}
          className="glass-control inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200"
          title="Подогнать график по ширине"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Подогнать</span>
        </button>
      </div>
    </div>
  );
}
