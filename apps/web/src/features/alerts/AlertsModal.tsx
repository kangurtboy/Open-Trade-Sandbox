import type { MarketId } from '@ots/shared';
import { Bell, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PriceAlert } from '../../storage/localSettings';

interface AlertsModalProps {
  isOpen: boolean;
  market: MarketId;
  symbol: string;
  currentPrice: number | null;
  alerts: PriceAlert[];
  onAddAlert: (alert: Omit<PriceAlert, 'id' | 'triggered' | 'createdAt'>) => void;
  onDeleteAlert: (id: string) => void;
  onClose: () => void;
}

export function AlertsModal({
  isOpen,
  market,
  symbol,
  currentPrice,
  alerts,
  onAddAlert,
  onDeleteAlert,
  onClose,
}: AlertsModalProps) {
  const [condition, setCondition] = useState<'above' | 'below'>('above');
  const [targetPrice, setTargetPrice] = useState<string>('');

  useEffect(() => {
    if (isOpen && currentPrice !== null) {
      setTargetPrice((currentPrice * 1.01).toFixed(2));
    }
  }, [isOpen, currentPrice, symbol]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(targetPrice);
    if (!Number.isFinite(numeric) || numeric <= 0) return;
    onAddAlert({
      market,
      symbol,
      condition,
      targetPrice: numeric,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Алерты цены"
      data-testid="alerts-modal"
    >
      <div className="glass-panel flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border">
        <div className="flex items-center justify-between border-b border-white/30 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Рыночные алерты ({symbol})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть алерты"
            className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5 border-b border-white/30 p-4 text-xs dark:border-white/10">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Текущая цена {symbol}:{' '}
            <strong className="font-mono text-slate-900 dark:text-white">
              {currentPrice !== null ? currentPrice.toFixed(2) : '—'}
            </strong>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Условие алерта"
              value={condition}
              onChange={(e) => setCondition(e.target.value as 'above' | 'below')}
              className="glass-control rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:bg-slate-900 dark:text-white"
            >
              <option value="above">Цена выше (≥)</option>
              <option value="below">Цена ниже (≤)</option>
            </select>

            <input
              type="number"
              step="any"
              required
              aria-label="Целевая цена"
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              placeholder="Цена"
              className="glass-control rounded-xl px-2.5 py-2 font-mono text-xs text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            data-testid="add-alert-btn"
            className="glass-active-pill flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Создать алерт</span>
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-4 text-xs">
          {alerts.length === 0 ? (
            <div className="py-6 text-center text-slate-500 dark:text-slate-400">
              Активных алертов пока нет.
            </div>
          ) : (
            <ul className="space-y-2">
              {alerts.map((a) => (
                <li
                  key={a.id}
                  className="glass-control flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-900 dark:text-white">
                      <span>{a.symbol}</span>
                      <span className="text-slate-400">{a.condition === 'above' ? '≥' : '≤'}</span>
                      <span>{a.targetPrice}</span>
                      {a.triggered ? (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-sans text-[10px] text-emerald-600 dark:text-emerald-300">
                          Сработал
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[10px] text-slate-500">{a.market}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteAlert(a.id)}
                    aria-label="Удалить алерт"
                    className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
