import type {
  StrategyDefinitionMeta,
  StrategyIntent,
  StrategyLifecycleState,
  StrategyValidationError,
} from '@ots/shared';
import {
  Activity,
  ChevronRight,
  Code2,
  Download,
  Eye,
  EyeOff,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import { useRef } from 'react';
import { exportStrategyConfigJson } from '../../services/exportUtils';

interface StrategyPanelProps {
  strategy: StrategyDefinitionMeta | null;
  params: Record<string, number | string | boolean>;
  lifecycle: StrategyLifecycleState;
  validationErrors: StrategyValidationError[];
  intents: StrategyIntent[];
  showOnChart: boolean;
  isEvaluating: boolean;
  evalError: string | null;
  pricePrecision: number;
  onOpenPicker: () => void;
  onOpenLab: () => void;
  onGoToBacktest?: () => void;
  onChangeParam: (key: string, value: number | string | boolean) => void;
  onApplyPreset: (params: Record<string, number | string | boolean>) => void;
  onResetDefaults: () => void;
  onStart: () => void;
  onPause: () => void;
  onStop: () => void;
  onToggleShowOnChart: () => void;
}

const LIFECYCLE_LABELS: Record<StrategyLifecycleState, { label: string; style: string }> = {
  draft: {
    label: 'Черновик',
    style: 'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  },
  validated: {
    label: 'Готова',
    style: 'border-sky-400/35 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  running: {
    label: 'Активна',
    style: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  paused: {
    label: 'Пауза',
    style: 'border-amber-400/35 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  stopping: {
    label: 'Остановка…',
    style: 'border-amber-400/35 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  stopped: {
    label: 'Остановлена',
    style: 'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  },
  error: {
    label: 'Ошибка',
    style: 'border-rose-400/35 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  },
};

function formatSignalTime(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function StrategyPanel({
  strategy,
  params,
  lifecycle,
  validationErrors,
  intents,
  showOnChart,
  isEvaluating,
  evalError,
  pricePrecision,
  onOpenPicker,
  onOpenLab,
  onGoToBacktest,
  onChangeParam,
  onApplyPreset,
  onResetDefaults,
  onStart,
  onPause,
  onStop,
  onToggleShowOnChart,
}: StrategyPanelProps) {
  const statusBadge = LIFECYCLE_LABELS[lifecycle];
  const hasErrors = validationErrors.length > 0;
  const recentIntents = [...intents].reverse().slice(0, 20);
  const decimals = Math.min(Math.max(pricePrecision, 0), 5);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      try {
        const parsed = JSON.parse(text) as { params?: Record<string, number | string | boolean> };
        if (parsed.params && typeof parsed.params === 'object') {
          onApplyPreset(parsed.params);
        }
      } catch {
        // Ignore invalid JSON file
      }
    });
    e.target.value = '';
  };

  if (!strategy) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
        <Activity className="h-7 w-7 text-slate-400" />
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Выберите алгоритм из библиотеки, чтобы настроить параметры и увидеть сигналы на графике.
        </p>
        <button
          type="button"
          onClick={onOpenPicker}
          className="glass-active-pill rounded-xl px-3.5 py-2 text-xs font-medium"
        >
          Открыть библиотеку
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-2.5 text-xs">
      {/* Selected Strategy Header Card */}
      <button
        type="button"
        onClick={onOpenPicker}
        data-testid="strategy-picker-trigger"
        className="glass-control flex items-center justify-between rounded-xl px-3 py-2 text-left"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-slate-900 dark:text-white">
              {strategy.name}
            </span>
            <span className="font-mono text-[10px] text-slate-500">v{strategy.version}</span>
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            Нажмите, чтобы сменить стратегию
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {/* Lifecycle controls */}
      <div className="mt-2.5 flex items-center justify-between gap-1.5">
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusBadge.style}`}
          data-testid="strategy-lifecycle-badge"
        >
          {statusBadge.label}
        </span>

        <div className="flex items-center gap-1">
          {lifecycle !== 'running' ? (
            <button
              type="button"
              onClick={onStart}
              disabled={hasErrors || isEvaluating}
              title="Запустить расчёт стратегии на графике"
              className="glass-active-pill inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>Запуск</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onPause}
              title="Пауза"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-amber-600 dark:text-amber-300"
            >
              <Pause className="h-3 w-3" />
            </button>
          )}

          {lifecycle === 'running' || lifecycle === 'paused' ? (
            <button
              type="button"
              onClick={onStop}
              title="Остановить и скрыть сигналы"
              className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-400"
            >
              <Square className="h-3 w-3" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={onOpenLab}
            data-testid="open-strategy-lab-btn"
            title="Открыть Strategy Lab (написать свою стратегию)"
            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-violet-600 dark:text-violet-300"
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>Lab</span>
          </button>
        </div>
      </div>

      {/* Secondary strategy utility bar (decluttered) + 1-click Backtest handoff */}
      <div className="mt-2 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleShowOnChart}
            title={showOnChart ? 'Скрыть оверлеи на графике' : 'Показать оверлеи на графике'}
            aria-label="Переключить отображение на графике"
            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] text-slate-600 dark:text-slate-300"
          >
            {showOnChart ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>График</span>
          </button>

          <button
            type="button"
            onClick={() =>
              exportStrategyConfigJson({
                strategyId: strategy.id,
                strategyVersion: strategy.version,
                params,
              })
            }
            title="Экспортировать конфигурацию стратегии (JSON)"
            aria-label="Экспорт конфигурации стратегии"
            className="glass-control rounded-lg p-1.5 text-slate-600 dark:text-slate-300"
          >
            <Download className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            title="Импортировать конфигурацию стратегии (JSON)"
            aria-label="Импорт конфигурации стратегии"
            className="glass-control rounded-lg p-1.5 text-slate-600 dark:text-slate-300"
          >
            <Upload className="h-3 w-3" />
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        {onGoToBacktest ? (
          <button
            type="button"
            onClick={onGoToBacktest}
            data-testid="strategy-to-backtest-btn"
            className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300"
            title="Перейти к бэктесту с текущими параметрами"
          >
            <FlaskConical className="h-3 w-3" />
            <span>В Бэктест →</span>
          </button>
        ) : null}
      </div>

      {/* Presets */}
      {strategy.presets.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Пресеты
            </span>
            <button
              type="button"
              onClick={onResetDefaults}
              className="inline-flex items-center gap-1 text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              Сброс
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {strategy.presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset.params)}
                title={preset.description}
                className="glass-control rounded-lg px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200"
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Parameter Form */}
      <div className="mt-3 space-y-2.5 border-t border-white/40 pt-3 dark:border-white/10">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Параметры
        </div>

        {strategy.paramsSchema.map((field) => {
          const val = params[field.key] ?? field.defaultValue;
          const fieldError = validationErrors.find((e) => e.field === field.key);

          return (
            <div key={field.key} className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`param-${field.key}`}
                  className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
                >
                  {field.label}
                </label>
                {field.min !== undefined && field.max !== undefined ? (
                  <span className="font-mono text-[10px] text-slate-400">
                    {field.min}–{field.max}
                  </span>
                ) : null}
              </div>

              {field.type === 'number' ? (
                <input
                  id={`param-${field.key}`}
                  type="number"
                  min={field.min}
                  max={field.max}
                  step={field.step ?? 1}
                  value={Number(val)}
                  onChange={(e) => onChangeParam(field.key, Number(e.target.value))}
                  className="glass-control w-full rounded-lg px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none dark:text-white"
                />
              ) : field.type === 'select' && field.options ? (
                <select
                  id={`param-${field.key}`}
                  value={String(val)}
                  onChange={(e) => onChangeParam(field.key, e.target.value)}
                  className="glass-control w-full rounded-lg px-2.5 py-1.5 text-xs text-slate-900 outline-none dark:bg-slate-900 dark:text-white"
                >
                  {field.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : null}

              {fieldError ? (
                <p className="text-[10px] text-rose-500">{fieldError.message}</p>
              ) : null}
            </div>
          );
        })}
      </div>

      {evalError ? (
        <div className="mt-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-600 dark:text-rose-300">
          {evalError}
        </div>
      ) : null}

      {/* Signal / Event Log */}
      <div className="mt-3 flex-1 border-t border-white/40 pt-3 dark:border-white/10">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Сигналы ({intents.length})
          </span>
          {isEvaluating ? (
            <span className="text-[10px] text-slate-400">Расчёт…</span>
          ) : null}
        </div>

        {recentIntents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300/60 p-3 text-center text-[11px] text-slate-500 dark:border-white/10">
            {lifecycle === 'running'
              ? 'Нет пересечений на загруженных свечах.'
              : 'Нажмите «Запуск», чтобы рассчитать сигналы и показать EMA на графике.'}
          </div>
        ) : (
          <ul className="space-y-1.5" data-testid="strategy-signals-list">
            {recentIntents.map((intent) => {
              const isLong = intent.action === 'ENTER_LONG';
              const isShort = intent.action === 'ENTER_SHORT';
              const badgeColor = isLong
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : isShort
                  ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                  : 'bg-slate-500/15 text-slate-600 dark:text-slate-300';
              const badgeText = isLong
                ? 'LONG ▲'
                : isShort
                  ? 'SHORT ▼'
                  : intent.action === 'EXIT_LONG'
                    ? 'EXIT L'
                    : 'EXIT S';

              return (
                <li
                  key={intent.id}
                  className="rounded-xl border border-slate-900/5 bg-white/40 p-2 dark:border-white/5 dark:bg-white/[0.03]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badgeColor}`}>
                      {badgeText}
                    </span>
                    <span className="font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">
                      {intent.price.toFixed(decimals)}
                    </span>
                  </div>
                  <div className="mt-1 text-[10px] leading-snug text-slate-600 dark:text-slate-400">
                    {intent.reason}
                  </div>
                  <div className="mt-0.5 font-mono text-[9px] text-slate-400">
                    {formatSignalTime(intent.candleTime)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
