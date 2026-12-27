import { Maximize2, Minus, MousePointer, Ruler, Trash2 } from 'lucide-react';
import type { DrawingTool } from '../types';

interface ChartToolbarProps {
  activeTool: DrawingTool;
  levelsCount: number;
  measureSummary: string | null;
  onSelectTool: (tool: DrawingTool) => void;
  onClearLevels: () => void;
  onFitContent: () => void;
}

export function ChartToolbar({
  activeTool,
  levelsCount,
  measureSummary,
  onSelectTool,
  onClearLevels,
  onFitContent,
}: ChartToolbarProps) {
  const btn = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium transition-all ${
      active
        ? 'glass-active-pill'
        : 'text-slate-600 hover:bg-white/55 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
    }`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 bg-white/30 px-3 py-2 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.03]">
      <div className="flex items-center gap-1" role="toolbar" aria-label="Инструменты графика">
        <button
          type="button"
          onClick={() => onSelectTool('pointer')}
          aria-pressed={activeTool === 'pointer'}
          className={btn(activeTool === 'pointer')}
          title="Курсор (Esc)"
        >
          <MousePointer className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Курсор</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('horizontal-line')}
          aria-pressed={activeTool === 'horizontal-line'}
          className={btn(activeTool === 'horizontal-line')}
          title="Кликните по графику, чтобы поставить горизонтальный уровень (инструмент остаётся активным)"
        >
          <Minus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Уровень</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('measure')}
          aria-pressed={activeTool === 'measure'}
          className={btn(activeTool === 'measure')}
          title="Кликните две точки на графике для измерения изменения цены"
        >
          <Ruler className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Линейка</span>
        </button>

        {levelsCount > 0 ? (
          <button
            type="button"
            onClick={onClearLevels}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-500/15 dark:text-rose-400"
            title="Удалить все уровни для этой пары"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>({levelsCount})</span>
          </button>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        {measureSummary ? (
          <span className="glass-control rounded-xl px-2.5 py-0.5 font-mono text-xs font-medium text-slate-800 dark:text-slate-100">
            {measureSummary}
          </span>
        ) : null}

        <button
          type="button"
          onClick={onFitContent}
          className="glass-control inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200"
          title="Подогнать график по ширине"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Подогнать</span>
        </button>
      </div>
    </div>
  );
}
