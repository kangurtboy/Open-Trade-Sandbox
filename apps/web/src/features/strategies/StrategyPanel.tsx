import type {
  StrategyDefinitionMeta,
  StrategyIntent,
  StrategyValidationError,
} from '@ots/shared';
import {
  Activity,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FlaskConical,
  Info,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { GlassSelect } from '../../components/GlassSelect';
import { exportStrategyConfigJson } from '../../services/exportUtils';

interface StrategyPanelProps {
  strategy: StrategyDefinitionMeta | null;
  strategies?: StrategyDefinitionMeta[];
  params: Record<string, number | string | boolean>;
  validationErrors: StrategyValidationError[];
  intents: StrategyIntent[];
  showOnChart: boolean;
  isEvaluating: boolean;
  evalError: string | null;
  pricePrecision: number;
  onSelectStrategy?: (strategy: StrategyDefinitionMeta) => void;
  onOpenPicker: () => void;
  onOpenLab: () => void;
  onGoToBacktest?: () => void;
  onChangeParam: (key: string, value: number | string | boolean) => void;
  onApplyPreset: (params: Record<string, number | string | boolean>) => void;
  onResetDefaults: () => void;
  onToggleShowOnChart: () => void;
}

interface CustomPreset {
  id: string;
  name: string;
  params: Record<string, number | string | boolean>;
}

const STRATEGY_RULES: Record<
  string,
  { market: string; entry: string; exit: string }
> = {
  'ema-crossover': {
    market: 'Тренд',
    entry: 'Пересечение быстрой и медленной EMA на закрытой свече (+ фильтры EMA 200 / ADX)',
    exit: 'Обратное пересечение EMA, либо SL / TP / Trailing Stop в Тесте и Демо',
  },
  'rsi-mean-reversion': {
    market: 'Боковик / Контртренд',
    entry: 'Лонг при выходе RSI из перепроданности, Шорт — из перекупленности',
    exit: 'Возврат RSI к центральной зоне, обратный сигнал или SL / TP',
  },
  'bollinger-breakout': {
    market: 'Импульс / Тренд',
    entry: 'Пробой верхней (Long) или нижней (Short) границы полос Боллинджера',
    exit: 'Возврат цены к средней линии (SMA) или SL / TP',
  },
  'grid-trading': {
    market: 'Боковик (диапазон)',
    entry: 'Уровни сетки в заданном ценовом коридоре',
    exit: 'Фиксация прибыли по шагам сетки или выход за границы коридора',
  },
};

function loadCustomPresets(strategyId: string): CustomPreset[] {
  try {
    const raw = window.localStorage.getItem(`ots.customPresets.${strategyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is CustomPreset =>
        typeof p === 'object' &&
        p !== null &&
        typeof (p as CustomPreset).id === 'string' &&
        typeof (p as CustomPreset).name === 'string' &&
        typeof (p as CustomPreset).params === 'object',
    );
  } catch {
    return [];
  }
}

function saveCustomPresets(strategyId: string, list: CustomPreset[]): void {
  try {
    window.localStorage.setItem(`ots.customPresets.${strategyId}`, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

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
  strategies = [],
  params,
  validationErrors,
  intents,
  showOnChart,
  isEvaluating,
  evalError,
  pricePrecision,
  onSelectStrategy,
  onOpenPicker,
  onOpenLab,
  onGoToBacktest,
  onChangeParam,
  onApplyPreset,
  onResetDefaults,
  onToggleShowOnChart,
}: StrategyPanelProps) {
  const [rulesOpen, setRulesOpen] = useState(false);
  const [signalsOpen, setSignalsOpen] = useState(false);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!strategy) {
      setCustomPresets([]);
      return;
    }
    setCustomPresets(loadCustomPresets(strategy.id));
    setIsSavingPreset(false);
    setNewPresetName('');
  }, [strategy]);

  const hasErrors = validationErrors.length > 0;
  const decimals = Math.min(Math.max(pricePrecision, 0), 5);

  const signalSummary = useMemo(() => {
    let longs = 0;
    let shorts = 0;
    for (const it of intents) {
      if (it.action === 'ENTER_LONG') longs += 1;
      else if (it.action === 'ENTER_SHORT') shorts += 1;
    }
    return {
      total: intents.length,
      longs,
      shorts,
      recent: [...intents].reverse().slice(0, 20),
    };
  }, [intents]);

  const handleSaveCustomPreset = () => {
    if (!strategy) return;
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const next: CustomPreset[] = [
      ...customPresets,
      {
        id: `custom-${Date.now().toString(36)}`,
        name: trimmed.slice(0, 28),
        params: { ...params },
      },
    ];
    setCustomPresets(next);
    saveCustomPresets(strategy.id, next);
    setNewPresetName('');
    setIsSavingPreset(false);
  };

  const handleDeleteCustomPreset = (id: string) => {
    if (!strategy) return;
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    saveCustomPresets(strategy.id, next);
  };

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

  const rules = STRATEGY_RULES[strategy.id];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto p-2.5 text-xs">
      {/* Top row: Strategy Selector + "+ Своя (Lab)" */}
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          {strategies.length > 0 && onSelectStrategy ? (
            <GlassSelect
              value={strategy.id}
              onChange={(id) => {
                const found = strategies.find((s) => s.id === id);
                if (found) onSelectStrategy(found);
              }}
              options={strategies.map((s) => ({
                value: s.id,
                label: s.name,
              }))}
              className="w-full rounded-xl font-semibold"
            />
          ) : (
            <button
              type="button"
              onClick={onOpenPicker}
              data-testid="strategy-picker-trigger"
              className="glass-control flex w-full items-center justify-between rounded-xl px-3 py-1.5 text-left font-semibold text-slate-900 dark:text-white"
            >
              <span className="truncate">{strategy.name}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenLab}
          data-testid="open-strategy-lab-btn"
          title="Открыть Strategy Lab — написать свою стратегию"
          className="glass-control inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold text-violet-600 dark:text-violet-300"
        >
          <Code2 className="h-3.5 w-3.5" />
          <span>Lab</span>
        </button>
      </div>

      {/* Single clean live chart preview toggle */}
      <div className="glass-control mt-2 flex items-center justify-between rounded-xl px-2.5 py-1.5">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
            Показать на графике
          </span>
          {isEvaluating ? (
            <span className="font-mono text-[10px] text-sky-500">Расчёт…</span>
          ) : null}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={showOnChart}
          data-testid="strategy-chart-preview-toggle"
          onClick={onToggleShowOnChart}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            showOnChart
              ? 'bg-emerald-500'
              : 'bg-slate-300 dark:bg-white/20'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              showOnChart ? 'translate-x-4' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {/* Collapsible Strategy Rules Card */}
      <div className="mt-2 rounded-xl border border-slate-900/10 bg-white/35 dark:border-white/10 dark:bg-white/[0.03]">
        <button
          type="button"
          onClick={() => setRulesOpen((v) => !v)}
          data-testid="strategy-rules-toggle"
          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 dark:text-slate-300"
        >
          <span className="inline-flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5 text-sky-500" />
            <span>Правила стратегии</span>
            {rules ? (
              <span className="rounded-md bg-slate-900/5 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500 dark:bg-white/10 dark:text-slate-400">
                {rules.market}
              </span>
            ) : null}
          </span>
          {rulesOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
        </button>
        {rulesOpen ? (
          <div className="space-y-1 border-t border-slate-900/10 px-2.5 py-2 text-[11px] leading-snug text-slate-600 dark:border-white/10 dark:text-slate-300">
            {rules ? (
              <>
                <div>
                  <strong className="text-slate-800 dark:text-slate-100">Рынок:</strong>{' '}
                  {rules.market}
                </div>
                <div>
                  <strong className="text-slate-800 dark:text-slate-100">Вход:</strong>{' '}
                  {rules.entry}
                </div>
                <div>
                  <strong className="text-slate-800 dark:text-slate-100">Выход:</strong>{' '}
                  {rules.exit}
                </div>
              </>
            ) : (
              <div>{strategy.logicDescription || strategy.summary}</div>
            )}
          </div>
        ) : null}
      </div>

      {/* Compact Presets (built-in + custom saved) + Reset & JSON import/export */}
      <div className="mt-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Пресеты
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsSavingPreset((v) => !v)}
              data-testid="save-preset-trigger"
              title="Сохранить текущие параметры как свой пресет"
              className="inline-flex items-center gap-0.5 text-[10px] font-medium text-sky-600 hover:underline dark:text-sky-400"
            >
              <BookmarkPlus className="h-3 w-3" />
              <span>Сохранить</span>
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
              title="Экспорт конфига (JSON)"
              aria-label="Экспорт конфигурации стратегии"
              className="text-slate-400 hover:text-slate-800 dark:hover:text-white"
            >
              <Download className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              title="Импорт конфига (JSON)"
              aria-label="Импорт конфигурации стратегии"
              className="text-slate-400 hover:text-slate-800 dark:hover:text-white"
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
            <button
              type="button"
              onClick={onResetDefaults}
              title="Сбросить параметры по умолчанию"
              className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Сброс</span>
            </button>
          </div>
        </div>

        {isSavingPreset ? (
          <div className="mb-1.5 flex items-center gap-1">
            <input
              type="text"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveCustomPreset();
                if (e.key === 'Escape') setIsSavingPreset(false);
              }}
              placeholder="Название пресета…"
              autoFocus
              className="glass-control min-w-0 flex-1 rounded-lg px-2 py-1 text-[11px] text-slate-900 outline-none dark:text-white"
            />
            <button
              type="button"
              onClick={handleSaveCustomPreset}
              disabled={!newPresetName.trim()}
              className="glass-active-pill rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40"
            >
              OK
            </button>
          </div>
        ) : null}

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
          {customPresets.map((preset) => (
            <span
              key={preset.id}
              className="glass-control inline-flex items-center gap-1 rounded-lg border-sky-500/30 px-2 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300"
            >
              <button
                type="button"
                onClick={() => onApplyPreset(preset.params)}
                className="hover:underline"
              >
                {preset.name}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteCustomPreset(preset.id)}
                title="Удалить свой пресет"
                className="text-slate-400 hover:text-rose-500"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      </div>

      {/* Parameter Form */}
      <div className="mt-3 space-y-2.5 border-t border-white/40 pt-2.5 dark:border-white/10">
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
                <GlassSelect
                  id={`param-${field.key}`}
                  value={String(val)}
                  onChange={(v) => onChangeParam(field.key, v)}
                  options={field.options}
                  className="w-full rounded-lg"
                />
              ) : field.type === 'boolean' ? (
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-900/10 bg-white/35 px-2.5 py-1.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    {val ? 'Включено' : 'Выключено'}
                  </span>
                  <input
                    id={`param-${field.key}`}
                    type="checkbox"
                    checked={Boolean(val)}
                    onChange={(e) => onChangeParam(field.key, e.target.checked)}
                    className="h-4 w-4 accent-slate-700 dark:accent-slate-300"
                  />
                </label>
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

      {/* Primary action button */}
      {onGoToBacktest ? (
        <button
          type="button"
          onClick={onGoToBacktest}
          disabled={hasErrors}
          data-testid="strategy-to-backtest-btn"
          className="glass-active-pill mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-40"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          <span>Проверить в Тесте →</span>
        </button>
      ) : null}

      {/* Collapsible Signals Section with L/S summary */}
      <div className="mt-3 border-t border-white/40 pt-2.5 dark:border-white/10">
        <button
          type="button"
          onClick={() => setSignalsOpen((v) => !v)}
          data-testid="strategy-signals-toggle"
          className="flex w-full items-center justify-between text-left"
        >
          <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Сигналы: {signalSummary.total}</span>
            {signalSummary.longs > 0 || signalSummary.shorts > 0 ? (
              <span className="font-mono normal-case">
                (<span className="text-emerald-500">{signalSummary.longs}L</span> /{' '}
                <span className="text-rose-500">{signalSummary.shorts}S</span>)
              </span>
            ) : null}
          </span>
          {signalsOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
        </button>

        {signalsOpen ? (
          <div className="mt-2">
            {signalSummary.recent.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300/60 p-2.5 text-center text-[11px] text-slate-500 dark:border-white/10">
                {showOnChart
                  ? 'Нет сигналов на текущих свечах.'
                  : 'Включите «Показать на графике», чтобы увидеть сигналы.'}
              </div>
            ) : (
              <ul className="space-y-1.5" data-testid="strategy-signals-list">
                {signalSummary.recent.map((intent) => {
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
                        <span
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badgeColor}`}
                        >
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
        ) : null}
      </div>
    </div>
  );
}
