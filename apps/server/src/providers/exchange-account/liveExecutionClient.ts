import crypto from 'node:crypto';
import type { MarketId } from '@ots/shared';
import { AppError } from '../../shared/errors.js';

export interface LiveOrderRequest {
  market: MarketId;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  clientOrderId: string;
  apiKey: string;
  apiSecret: string;
  liveTradingEnabled: boolean;
  killSwitchEngaged: boolean;
}

export interface LiveOrderSubmissionResult {
  clientOrderId: string;
  exchangeOrderId: string;
  status: string;
  submittedAt: string;
}

/**
 * Generates a deterministic idempotency key for exchange order submission.
 * Re-submitting the same (jobId, candleTime, side) will always produce the same key.
 */
export function buildIdempotentClientOrderId(
  jobId: string,
  candleTime: number,
  side: 'BUY' | 'SELL',
): string {
  const cleanJob = jobId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  return `ots_${cleanJob}_${candleTime}_${side}`.slice(0, 36);
}

function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Idempotent Live Order Execution Adapter (isolated in apps/server/src/providers/).
 * Hard-gated by both OTS_ENABLE_LIVE_TRADING=true and disengaged Kill Switch.
 */
export async function submitLiveOrderIdempotent(
  req: LiveOrderRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<LiveOrderSubmissionResult> {
  if (!req.liveTradingEnabled) {
    throw new AppError(
      'BAD_REQUEST',
      'Live trading is disabled on this server (set OTS_ENABLE_LIVE_TRADING=true to explicitly authorize)',
    );
  }
  if (req.killSwitchEngaged) {
    throw new AppError('BAD_REQUEST', 'Kill Switch is engaged: live order submission blocked');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    if (req.market === 'binance-futures') {
      const timestamp = Date.now();
      const query = [
        `symbol=${encodeURIComponent(req.symbol)}`,
        `side=${req.side}`,
        'type=MARKET',
        `quantity=${req.quantity}`,
        `newClientOrderId=${encodeURIComponent(req.clientOrderId)}`,
        `timestamp=${timestamp}`,
        'recvWindow=5000',
      ].join('&');
      const signature = hmacSha256Hex(req.apiSecret, query);
      const res = await fetchImpl(
        `https://fapi.binance.com/fapi/v1/order?${query}&signature=${signature}`,
        {
          method: 'POST',
          headers: { 'X-MBX-APIKEY': req.apiKey, Accept: 'application/json' },
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        throw new AppError('UPSTREAM_ERROR', `Binance live order rejected (HTTP ${res.status})`);
      }
      const json = (await res.json()) as { orderId?: number | string; status?: string };
      return {
        clientOrderId: req.clientOrderId,
        exchangeOrderId: String(json.orderId ?? req.clientOrderId),
        status: json.status ?? 'SUBMITTED',
        submittedAt: new Date().toISOString(),
      };
    }

    // Bybit V5 Linear Futures
    const timestamp = String(Date.now());
    const recvWindow = '5000';
    const body = JSON.stringify({
      category: 'linear',
      symbol: req.symbol,
      side: req.side === 'BUY' ? 'Buy' : 'Sell',
      orderType: 'Market',
      qty: String(req.quantity),
      orderLinkId: req.clientOrderId,
    });
    const sig = hmacSha256Hex(req.apiSecret, `${timestamp}${req.apiKey}${recvWindow}${body}`);
    const res = await fetchImpl('https://api.bybit.com/v5/order/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BAPI-API-KEY': req.apiKey,
        'X-BAPI-TIMESTAMP': timestamp,
        'X-BAPI-RECV-WINDOW': recvWindow,
        'X-BAPI-SIGN': sig,
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new AppError('UPSTREAM_ERROR', `Bybit live order rejected (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {
      retCode?: number;
      retMsg?: string;
      result?: { orderId?: string };
    };
    if (json.retCode && json.retCode !== 0) {
      throw new AppError('UPSTREAM_ERROR', `Bybit live order error: ${json.retMsg ?? 'Rejected'}`);
    }
    return {
      clientOrderId: req.clientOrderId,
      exchangeOrderId: json.result?.orderId ?? req.clientOrderId,
      status: 'SUBMITTED',
      submittedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
