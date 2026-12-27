import type { MarketId, SymbolInfo } from '@ots/shared';
import { Plus, Trash2 } from 'lucide-react';
import type { WatchlistItem } from '../terminal/types';

interface WatchlistPanelProps {
  items: WatchlistItem[];
  activeMarket: MarketId;
  activeSymbol: string;
  symbolLookup: Map<string, SymbolInfo>;
  onSelect: (market: MarketId, symbol: string) => void;
  onRemove: (market: MarketId, symbol: string) => void;
  onOpenAdd: () => void;
  onCloseMobile: () => void;
}

const MARKET_SHORT: Record<MarketId, string> = {
  'binance-futures': 'BINANCE',
  'bybit-futures': 'BYBIT',
};

export function WatchlistPanel({
  items,
  activeMarket,
  activeSymbol,
  symbolLookup,
  onSelect,
  onRemove,
  onOpenAdd,
  onCloseMobile,
}: WatchlistPanelProps) {
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Избранные пары ({items.length})
        </span>
        <button
          type="button"
          onClick={onOpenAdd}
          title="Добавить пару"
          aria-label="Добавить пару в вотчлист"
          className="glass-control inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Добавить</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {items.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-500">
            Список пуст. Нажмите «Добавить», чтобы выбрать фьючерсные контракты.
          </div>
        ) : (
          <ul className="space-y-1.5">
            {items.map((item) => {
              const isActive =
                item.market === activeMarket && item.symbol === activeSymbol;
              const info = symbolLookup.get(`${item.market}:${item.symbol}`);
              const pct = info?.priceChangePercent24h;

              return (
                <li
                  key={item.id}
                  className={`group flex items-center justify-between rounded-xl border px-2.5 py-2 transition-all ${
                    isActive
                      ? 'border-slate-900/20 bg-slate-900/10 shadow-xs dark:border-white/20 dark:bg-white/10'
                      : 'border-transparent bg-white/35 hover:border-slate-900/10 hover:bg-white/65 dark:bg-white/[0.025] dark:hover:border-white/10 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(item.market, item.symbol);
                      onCloseMobile();
                    }}
                    className="flex flex-1 items-center justify-between gap-2 text-left"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {item.symbol}
                      </div>
                      <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        {MARKET_SHORT[item.market]}
                      </div>
                    </div>

                    {info?.lastPrice !== undefined ? (
                      <div className="text-right font-mono text-xs">
                        <div className="text-slate-800 dark:text-slate-100">
                          {info.lastPrice.toFixed(Math.min(info.pricePrecision, 5))}
                        </div>
                        {pct !== undefined ? (
                          <div
                            className={`text-[10px] ${
                              pct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {pct >= 0 ? '+' : ''}
                            {pct.toFixed(2)}%
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemove(item.market, item.symbol)}
                    title="Удалить из вотчлиста"
                    aria-label={`Удалить ${item.symbol}`}
                    className="ml-1.5 rounded-lg p-1 text-slate-400 opacity-0 transition-opacity hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
