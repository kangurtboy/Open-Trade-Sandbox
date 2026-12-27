import { RotateCcw, X } from 'lucide-react';
import { DEFAULT_CHART_SETTINGS, type ChartSettings } from '../types';

interface ChartSettingsModalProps {
  isOpen: boolean;
  settings: ChartSettings;
  onChange: (next: ChartSettings) => void;
  onClose: () => void;
}

export function ChartSettingsModal({
  isOpen,
  settings,
  onChange,
  onClose,
}: ChartSettingsModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Настройки графика"
    >
      <div
        className="glass-modal w-full max-w-md rounded-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Настройки графика
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Theme */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-700 dark:text-slate-300">Тема оформления</span>
            <div className="glass-control inline-flex rounded-xl p-0.5">
              {(
                [
                  { id: 'system', label: 'Система' },
                  { id: 'dark', label: 'Тёмная' },
                  { id: 'light', label: 'Светлая' },
                ] as const
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onChange({ ...settings, theme: mode.id })}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                    settings.theme === mode.id
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          {/* Candle colors */}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span className="text-xs text-slate-600 dark:text-slate-400">Рост (Up)</span>
              <input
                type="color"
                value={settings.upColor}
                onChange={(e) => onChange({ ...settings, upColor: e.target.value })}
                className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
              <span className="text-xs text-slate-600 dark:text-slate-400">Падение (Down)</span>
              <input
                type="color"
                value={settings.downColor}
                onChange={(e) => onChange({ ...settings, downColor: e.target.value })}
                className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent"
              />
            </label>
          </div>

          {/* Toggles */}
          <label className="flex cursor-pointer items-center justify-between">
            <span className="text-slate-700 dark:text-slate-300">Координатная сетка</span>
            <input
              type="checkbox"
              checked={settings.showGrid}
              onChange={(e) => onChange({ ...settings, showGrid: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between">
            <span className="text-slate-700 dark:text-slate-300">Гистограмма объёмов</span>
            <input
              type="checkbox"
              checked={settings.showVolume}
              onChange={(e) => onChange({ ...settings, showVolume: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          {/* Scale mode */}
          <div className="flex items-center justify-between">
            <span className="text-slate-700 dark:text-slate-300">Ценовая шкала</span>
            <div className="glass-control inline-flex rounded-xl p-0.5">
              {(['normal', 'logarithmic'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChange({ ...settings, priceScaleMode: mode })}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-all ${
                    settings.priceScaleMode === mode
                      ? 'glass-active-pill'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {mode === 'normal' ? 'Обычная' : 'Логарифм.'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-white/40 pt-4 dark:border-white/10">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_CHART_SETTINGS)}
            className="glass-control inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Сбросить
          </button>
          <button
            type="button"
            onClick={onClose}
            className="glass-active-pill rounded-xl px-4 py-1.5 text-xs font-medium"
          >
            Готово
          </button>
        </div>
      </div>
    </div>
  );
}
