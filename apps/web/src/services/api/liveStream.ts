import type { Candle, MarketId, Timeframe } from '@ots/shared';
import { pushCandlesToBackendCache } from './marketApi';

export interface LiveKlineHandlers {
  onCandle: (candle: Candle, isClosed: boolean) => void;
  onStatusChange?: (connected: boolean) => void;
}

const BYBIT_WS_INTERVAL: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

const BYBIT_WS_URLS = [
  'wss://stream.bytick.com/v5/public/linear',
  'wss://stream.bybit.com/v5/public/linear',
] as const;

const BINANCE_WS_BASES = [
  'wss://fstream.binance.com/ws',
  'wss://fstream-auth.binance.com/ws',
] as const;

/**
 * Subscribes to live exchange public WebSocket kline streams directly from the browser
 * for sub-second real-time candlestick updates ("в прямом эфире").
 * Automatically rotates official mirror endpoints on handshake timeout and syncs live
 * ticks into the local backend cache so DEMO Paper Trading receives real-time prices.
 */
export function subscribeLiveKlines(
  market: MarketId,
  symbol: string,
  timeframe: Timeframe,
  handlers: LiveKlineHandlers,
): () => void {
  if (typeof window === 'undefined' || typeof window.WebSocket !== 'function') {
    return () => {};
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let initTimer: number | null = null;
  let pingTimer: number | null = null;
  let handshakeTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let attempt = 0;
  let mirrorIdx = 0;
  let lastBackendSyncMs = 0;

  const cleanTimers = () => {
    if (initTimer !== null) {
      window.clearTimeout(initTimer);
      initTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (handshakeTimer !== null) {
      window.clearTimeout(handshakeTimer);
      handshakeTimer = null;
    }
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const syncTickToBackend = (candle: Candle, isClosed: boolean) => {
    const now = Date.now();
    if (!isClosed && now - lastBackendSyncMs < 3_500) {
      return;
    }
    lastBackendSyncMs = now;
    void pushCandlesToBackendCache({
      market,
      symbol: symbol.trim().toUpperCase(),
      timeframe,
      candles: [candle],
      source: 'Live WebSocket Stream',
    });
  };

  const connect = () => {
    if (disposed) return;

    const upperSym = symbol.trim().toUpperCase();
    const url =
      market === 'binance-futures'
        ? `${BINANCE_WS_BASES[mirrorIdx % BINANCE_WS_BASES.length]}/${upperSym.toLowerCase()}@kline_${timeframe}`
        : BYBIT_WS_URLS[mirrorIdx % BYBIT_WS_URLS.length]!;

    try {
      ws = new window.WebSocket(url);
    } catch {
      handlers.onStatusChange?.(false);
      return;
    }

    // 6-second handshake watchdog: if ISP stalls WS handshake, rotate mirror immediately
    handshakeTimer = window.setTimeout(() => {
      if (ws && ws.readyState === WebSocket.CONNECTING) {
        mirrorIdx += 1;
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
    }, 6_000);

    ws.onopen = () => {
      if (handshakeTimer !== null) {
        window.clearTimeout(handshakeTimer);
        handshakeTimer = null;
      }
      if (disposed || !ws) return;
      attempt = 0;
      handlers.onStatusChange?.(true);

      if (market === 'bybit-futures') {
        const topic = `kline.${BYBIT_WS_INTERVAL[timeframe]}.${upperSym}`;
        ws.send(JSON.stringify({ op: 'subscribe', args: [topic] }));
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'ping' }));
          }
        }, 20_000);
      }
    };

    ws.onmessage = (event) => {
      if (disposed) return;
      try {
        const msg = JSON.parse(String(event.data)) as Record<string, unknown>;

        if (market === 'binance-futures') {
          const k = msg.k as
            | {
                t?: number;
                o?: string;
                h?: string;
                l?: string;
                c?: string;
                v?: string;
                x?: boolean;
              }
            | undefined;
          if (!k || typeof k.t !== 'number') return;
          const candle: Candle = {
            time: Math.floor(k.t / 1000),
            open: Number(k.o),
            high: Number(k.h),
            low: Number(k.l),
            close: Number(k.c),
            volume: Number(k.v),
          };
          if (
            Number.isFinite(candle.open) &&
            Number.isFinite(candle.close) &&
            candle.open > 0 &&
            candle.close > 0
          ) {
            const isClosed = Boolean(k.x);
            handlers.onCandle(candle, isClosed);
            syncTickToBackend(candle, isClosed);
          }
          return;
        }

        // Bybit V5 kline message
        const dataList = msg.data as
          | {
              start?: number;
              open?: string;
              high?: string;
              low?: string;
              close?: string;
              volume?: string;
              confirm?: boolean;
            }[]
          | undefined;
        const row = Array.isArray(dataList) ? dataList[0] : undefined;
        if (!row || typeof row.start !== 'number') return;
        const candle: Candle = {
          time: Math.floor(row.start / 1000),
          open: Number(row.open),
          high: Number(row.high),
          low: Number(row.low),
          close: Number(row.close),
          volume: Number(row.volume),
        };
        if (
          Number.isFinite(candle.open) &&
          Number.isFinite(candle.close) &&
          candle.open > 0 &&
          candle.close > 0
        ) {
          const isClosed = Boolean(row.confirm);
          handlers.onCandle(candle, isClosed);
          syncTickToBackend(candle, isClosed);
        }
      } catch {
        // Ignore non-JSON or heartbeat messages
      }
    };

    ws.onerror = () => {
      handlers.onStatusChange?.(false);
    };

    ws.onclose = () => {
      cleanTimers();
      handlers.onStatusChange?.(false);
      if (disposed) return;
      mirrorIdx += 1;
      const delay = Math.min(12_000, 1_000 * Math.pow(1.5, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };
  };

  // Short 80ms debounce avoids opening & aborting duplicate sockets under React StrictMode
  initTimer = window.setTimeout(connect, 80);

  return () => {
    disposed = true;
    cleanTimers();
    if (ws) {
      const closingWs = ws;
      ws = null;
      closingWs.onmessage = null;
      closingWs.onerror = null;
      closingWs.onclose = null;
      if (closingWs.readyState === WebSocket.CONNECTING) {
        closingWs.onopen = () => {
          try {
            closingWs.close();
          } catch {
            // Ignore close errors
          }
        };
      } else if (closingWs.readyState === WebSocket.OPEN) {
        try {
          closingWs.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  };
}
