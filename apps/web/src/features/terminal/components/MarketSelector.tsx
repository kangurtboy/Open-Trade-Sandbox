import type { MarketId, MarketInfo, SymbolInfo } from '@ots/shared';
import { ArrowDown, ArrowUp, Search, Star, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

type SortField = 'volume' | 'change' | 'price' | 'name';
type SortDirection = 'desc' | 'asc';

interface MarketSelectorProps {
  isOpen: boolean;
  markets: MarketInfo[];
  selectedMarket: MarketId;
  selectedSymbol: string;
  symbols: SymbolInfo[];
  symbolsLoading: boolean;
  symbolsError: string | null;
  watchlistIds: Set<string>;
  onSelectMarket: (market: MarketId) => void;
  onSelectSymbol: (market: MarketId, symbol: string) => void;
  onToggleWatchlist: (market: MarketId, symbol: string) => void;
  onClose: () => void;
}

function formatCompactVolume(vol: number | undefined): string {
  if (vol === undefined || !Number.isFinite(vol) || vol <= 0) return '—';
  if (vol >= 1_000_000_000) return `$${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `$${(vol / 1_000_000).toFixed(1)}M`;
  if (vol >= 1_000) return `$${(vol / 1_000).toFixed(0)}K`;
  return `$${vol.toFixed(0)}`;
}

const SORT_OPTIONS: { id: SortField; label: string; defaultDir: SortDirection }[] = [
  { id: 'volume', label: 'Объём 24ч', defaultDir: 'desc' },
  { id: 'change', label: 'Изм. 24ч', defaultDir: 'desc' },
  { id: 'price', label: 'Цена', defaultDir: 'desc' },
  { id: 'name', label: 'Имя', defaultDir: 'asc' },
];

export function MarketSelector({
  isOpen,
  markets,
  selectedMarket,
  selectedSymbol,
  symbols,
  symbolsLoading,
  symbolsError,
  watchlistIds,
  onSelectMarket,
  onSelectSymbol,
  onToggleWatchlist,
  onClose,
}: MarketSelectorProps) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('volume');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim().toUpperCase()), 150);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setDebouncedQuery('');
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleSortClick = (field: SortField, defaultDir: SortDirection) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(defaultDir);
    }
  };

  const filtered = useMemo(() => {
    const list = symbols.filter((s) => {
      if (onlyFavorites && !watchlistIds.has(`${s.market}:${s.symbol}`)) {
        return false;
      }
      if (!debouncedQuery) return true;
      return (
        s.symbol.includes(debouncedQuery) ||
        s.baseAsset.toUpperCase().includes(debouncedQuery)
      );
    });

    const dir = sortDir === 'asc' ? 1 : -1;

    return [...list]
      .sort((a, b) => {
        switch (sortField) {
          case 'name':
            return a.symbol.localeCompare(b.symbol) * dir;
          case 'price':
            return ((a.lastPrice ?? -Infinity) - (b.lastPrice ?? -Infinity)) * dir;
          case 'change':
            return (
              ((a.priceChangePercent24h ?? -Infinity) -
                (b.priceChangePercent24h ?? -Infinity)) *
              dir
            );
          case 'volume':
          default:
            return ((a.volume24h ?? -Infinity) - (b.volume24h ?? -Infinity)) * dir;
        }
      })
      .slice(0, 150);
  }, [symbols, debouncedQuery, sortField, sortDir, onlyFavorites, watchlistIds]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 p-4 pt-12 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Выбор фьючерсной пары"
    >
      <div
        className="glass-modal flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/40 px-4 py-3 dark:border-white/10">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Выбор рынка и фьючерсной пары
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="glass-control rounded-xl p-1 text-slate-500 dark:text-slate-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Exchange tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 px-4 py-2.5 dark:border-white/10">
          <div className="flex gap-2">
            {markets.map((m) => {
              const active = m.id === selectedMarket;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMarket(m.id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'glass-active-pill'
                      : 'glass-control text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {m.name}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setOnlyFavorites((v) => !v)}
            aria-pressed={onlyFavorites}
            className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-all ${
              onlyFavorites
                ? 'glass-active-pill'
                : 'glass-control text-slate-600 dark:text-slate-300'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${onlyFavorites ? 'fill-amber-400 text-amber-400' : ''}`} />
            <span>Избранное</span>
          </button>
        </div>

        {/* Search + Sort bar */}
        <div className="space-y-2 border-b border-white/40 px-4 py-2.5 dark:border-white/10">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск контракта (например, BTCUSDT, ETH, SOL)…"
              className="glass-control w-full rounded-xl py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-slate-500 dark:text-white"
            />
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-1.5"
            role="group"
            aria-label="Сортировка списка монет"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Сортировка:
              </span>
              {SORT_OPTIONS.map((opt) => {
                const active = sortField === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSortClick(opt.id, opt.defaultDir)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-all ${
                      active
                        ? 'glass-active-pill'
                        : 'glass-control text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active ? (
                      sortDir === 'desc' ? (
                        <ArrowDown className="h-3 w-3" />
                      ) : (
                        <ArrowUp className="h-3 w-3" />
                      )
                    ) : null}
                  </button>
                );
              })}
            </div>

            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Показано: {filtered.length}
            </span>
          </div>
        </div>

        {/* Symbol list */}
        <div className="flex-1 overflow-y-auto p-2">
          {symbolsLoading && symbols.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">Загрузка списка пар…</div>
          ) : symbolsError && symbols.length === 0 ? (
            <div className="py-10 text-center text-sm text-rose-500">{symbolsError}</div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              {onlyFavorites
                ? 'Нет избранных пар для этой биржи'
                : `Ничего не найдено по запросу «${query}»`}
            </div>
          ) : (
            <ul className="space-y-0.5">
              {filtered.map((item) => {
                const isSelected =
                  item.market === selectedMarket && item.symbol === selectedSymbol;
                const isFav = watchlistIds.has(`${item.market}:${item.symbol}`);
                const pct = item.priceChangePercent24h;
                return (
                  <li
                    key={item.symbol}
                    className={`flex items-center justify-between rounded-xl px-2.5 py-2 text-sm transition-colors ${
                      isSelected
                        ? 'bg-slate-900/10 dark:bg-white/10'
                        : 'hover:bg-slate-900/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSymbol(item.market, item.symbol);
                        onClose();
                      }}
                      className="flex flex-1 items-center justify-between gap-3 text-left"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {item.symbol}
                        </span>
                        <span className="ml-2 rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-600 dark:bg-white/10 dark:text-slate-400">
                          PERP
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-xs">
                        <span className="hidden w-16 text-right text-slate-500 sm:inline dark:text-slate-400">
                          {formatCompactVolume(item.volume24h)}
                        </span>
                        {item.lastPrice !== undefined ? (
                          <span className="w-20 text-right text-slate-800 dark:text-slate-200">
                            {item.lastPrice.toFixed(Math.min(item.pricePrecision, 6))}
                          </span>
                        ) : null}
                        {pct !== undefined ? (
                          <span
                            className={`w-16 text-right font-medium ${
                              pct >= 0 ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {pct >= 0 ? '+' : ''}
                            {pct.toFixed(2)}%
                          </span>
                        ) : null}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleWatchlist(item.market, item.symbol)}
                      title={isFav ? 'Удалить из избранного' : 'Добавить в избранное'}
                      aria-label={isFav ? 'Удалить из избранного' : 'Добавить в избранное'}
                      className="ml-2 rounded-lg p-1 text-slate-400 hover:bg-slate-200/70 hover:text-amber-500 dark:hover:bg-white/10"
                    >
                      <Star
                        className={`h-4 w-4 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
