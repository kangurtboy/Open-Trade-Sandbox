import type { Candle, MarketId, Timeframe } from '@ots/shared';
import type { WatchlistItem } from '../features/terminal/types';

const DB_NAME = 'open-trade-sandbox';
const DB_VERSION = 1;
const CANDLES_STORE = 'candles_cache';
const WATCHLIST_STORE = 'watchlist';
const MAX_CACHED_SERIES = 25;
const MAX_CANDLES_PER_SERIES = 500;

export interface CachedCandlesEntry {
  key: string; // `${market}:${symbol}:${timeframe}`
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  savedAt: number;
}

const DEFAULT_WATCHLIST: WatchlistItem[] = [
  { id: 'binance-futures:BTCUSDT', market: 'binance-futures', symbol: 'BTCUSDT', addedAt: 1 },
  { id: 'binance-futures:ETHUSDT', market: 'binance-futures', symbol: 'ETHUSDT', addedAt: 2 },
  { id: 'binance-futures:SOLUSDT', market: 'binance-futures', symbol: 'SOLUSDT', addedAt: 3 },
  { id: 'bybit-futures:BTCUSDT', market: 'bybit-futures', symbol: 'BTCUSDT', addedAt: 4 },
  { id: 'bybit-futures:ETHUSDT', market: 'bybit-futures', symbol: 'ETHUSDT', addedAt: 5 },
];

const WATCHLIST_FALLBACK_KEY = 'ots:v1:watchlist-fallback';

function isIndexedDbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CANDLES_STORE)) {
        const store = db.createObjectStore(CANDLES_STORE, { keyPath: 'key' });
        store.createIndex('savedAt', 'savedAt');
      }
      if (!db.objectStoreNames.contains(WATCHLIST_STORE)) {
        db.createObjectStore(WATCHLIST_STORE, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

export function makeCandleCacheKey(market: MarketId, symbol: string, timeframe: Timeframe): string {
  return `${market}:${symbol.toUpperCase()}:${timeframe}`;
}

export async function getCachedCandles(
  market: MarketId,
  symbol: string,
  timeframe: Timeframe,
): Promise<CachedCandlesEntry | null> {
  if (!isIndexedDbAvailable()) return null;

  try {
    const db = await openDb();
    const key = makeCandleCacheKey(market, symbol, timeframe);
    return await new Promise<CachedCandlesEntry | null>((resolve, reject) => {
      const tx = db.transaction(CANDLES_STORE, 'readonly');
      const req = tx.objectStore(CANDLES_STORE).get(key);
      req.onsuccess = () => resolve((req.result as CachedCandlesEntry | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveCachedCandles(
  market: MarketId,
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
): Promise<void> {
  if (!isIndexedDbAvailable() || candles.length === 0) return;

  try {
    const db = await openDb();
    const entry: CachedCandlesEntry = {
      key: makeCandleCacheKey(market, symbol, timeframe),
      market,
      symbol: symbol.toUpperCase(),
      timeframe,
      candles: candles.slice(-MAX_CANDLES_PER_SERIES),
      savedAt: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CANDLES_STORE, 'readwrite');
      const store = tx.objectStore(CANDLES_STORE);
      store.put(entry);

      // Evict oldest entries if cache grows beyond MAX_CACHED_SERIES
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const items = (allReq.result as CachedCandlesEntry[]).sort(
          (a, b) => b.savedAt - a.savedAt,
        );
        for (const staleItem of items.slice(MAX_CACHED_SERIES)) {
          store.delete(staleItem.key);
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Cache failures are non-fatal
  }
}

export async function loadWatchlist(): Promise<WatchlistItem[]> {
  if (!isIndexedDbAvailable()) {
    try {
      const raw = window.localStorage.getItem(WATCHLIST_FALLBACK_KEY);
      if (raw) return JSON.parse(raw) as WatchlistItem[];
    } catch {
      // ignore
    }
    return DEFAULT_WATCHLIST;
  }

  try {
    const db = await openDb();
    const items = await new Promise<WatchlistItem[]>((resolve, reject) => {
      const tx = db.transaction(WATCHLIST_STORE, 'readonly');
      const req = tx.objectStore(WATCHLIST_STORE).getAll();
      req.onsuccess = () => resolve((req.result as WatchlistItem[]) ?? []);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });

    if (items.length === 0) {
      await saveWatchlist(DEFAULT_WATCHLIST);
      return DEFAULT_WATCHLIST;
    }

    return items.sort((a, b) => a.addedAt - b.addedAt);
  } catch {
    return DEFAULT_WATCHLIST;
  }
}

export async function saveWatchlist(items: WatchlistItem[]): Promise<void> {
  if (!isIndexedDbAvailable()) {
    try {
      window.localStorage.setItem(WATCHLIST_FALLBACK_KEY, JSON.stringify(items));
    } catch {
      // ignore
    }
    return;
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WATCHLIST_STORE, 'readwrite');
      const store = tx.objectStore(WATCHLIST_STORE);
      store.clear();
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Non-fatal
  }
}
