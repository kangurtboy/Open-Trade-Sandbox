import type { Candle, MarketId, Timeframe } from '@ots/shared';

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

/**
 * Subscribes to live exchange public WebSocket kline streams directly from the browser
 * for sub-second real-time candlestick updates ("в прямом эфире").
 * Automatically reconnects on disconnect and falls back gracefully if blocked.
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
  // Skip live external WebSockets inside unit test jsdom environment
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return () => {};
  }

  let disposed = false;
  let ws: WebSocket | null = null;
  let pingTimer: number | null = null;
  let reconnectTimer: number | null = null;
  let attempt = 0;

  const cleanTimers = () => {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (disposed) return;

    const upperSym = symbol.trim().toUpperCase();
    const url =
      market === 'binance-futures'
        ? `wss://fstream.binance.com/ws/${upperSym.toLowerCase()}@kline_${timeframe}`
        : 'wss://stream.bybit.com/v5/public/linear';

    try {
      ws = new window.WebSocket(url);
    } catch {
      handlers.onStatusChange?.(false);
      return;
    }

    ws.onopen = () => {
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
            handlers.onCandle(candle, Boolean(k.x));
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
          handlers.onCandle(candle, Boolean(row.confirm));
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
      const delay = Math.min(15_000, 1_500 * Math.pow(1.6, attempt));
      attempt += 1;
      reconnectTimer = window.setTimeout(connect, delay);
    };
  };

  connect();

  return () => {
    disposed = true;
    cleanTimers();
    if (ws) {
      try {
        ws.onclose = null;
        ws.close();
      } catch {
        // Ignore close errors
      }
      ws = null;
    }
  };
}
