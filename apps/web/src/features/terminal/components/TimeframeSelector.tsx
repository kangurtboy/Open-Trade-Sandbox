import { TIMEFRAMES, type Timeframe } from '@ots/shared';

interface TimeframeSelectorProps {
  value: Timeframe;
  onChange: (tf: Timeframe) => void;
}

export function TimeframeSelector({ value, onChange }: TimeframeSelectorProps) {
  return (
    <div
      className="glass-control inline-flex items-center gap-0.5 rounded-xl p-0.5"
      role="group"
      aria-label="Выбор таймфрейма"
    >
      {TIMEFRAMES.map((tf) => {
        const active = tf === value;
        return (
          <button
            key={tf}
            type="button"
            onClick={() => onChange(tf)}
            aria-pressed={active}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
              active
                ? 'glass-active-pill'
                : 'text-slate-600 hover:bg-white/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
            }`}
          >
            {tf}
          </button>
        );
      })}
    </div>
  );
}
