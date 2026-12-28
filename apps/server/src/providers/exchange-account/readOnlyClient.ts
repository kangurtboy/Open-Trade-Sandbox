import crypto from 'node:crypto';
import type { MarketId, ReadOnlyBalance, ReadOnlyPosition } from '@ots/shared';
import { AppError } from '../../shared/errors.js';

export interface ReadOnlyCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface ReadOnlyAccountSnapshot {
  balances: ReadOnlyBalance[];
  positions: ReadOnlyPosition[];
}

function hmacSha256Hex(secret: string, payload: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Strictly READ-ONLY (HTTP GET only) exchange account snapshot client.
 * Isolated inside apps/server/src/providers/ per Provider Isolation rules.
 * Never submits, cancels, or modifies orders.
 */
export async function fetchReadOnlyAccountSnapshot(
  market: MarketId,
  creds: ReadOnlyCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<ReadOnlyAccountSnapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    if (market === 'binance-futures') {
      const timestamp = Date.now();
      const query = `timestamp=${timestamp}&recvWindow=5000`;
      const signature = hmacSha256Hex(creds.apiSecret, query);
      const url = `https://fapi.binance.com/fapi/v2/account?${query}&signature=${signature}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'X-MBX-APIKEY': creds.apiKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new AppError(
          'UPSTREAM_ERROR',
          `Binance Futures read-only запрос отклонён (HTTP ${res.status})`,
        );
      }

      const data = (await res.json()) as {
        assets?: {
          asset: string;
          walletBalance: string;
          availableBalance: string;
          unrealizedProfit: string;
        }[];
        positions?: {
          symbol: string;
          positionAmt: string;
          entryPrice: string;
          markPrice?: string;
          unrealizedProfit: string;
          leverage: string;
        }[];
      };

      const balances: ReadOnlyBalance[] = (data.assets ?? [])
        .map((a) => ({
          asset: a.asset,
          walletBalance: Number(a.walletBalance),
          availableBalance: Number(a.availableBalance),
          unrealizedPnl: Number(a.unrealizedProfit),
        }))
        .filter((b) => b.walletBalance > 0 || Math.abs(b.unrealizedPnl) > 0);

      const positions: ReadOnlyPosition[] = (data.positions ?? [])
        .map((p) => {
          const amt = Number(p.positionAmt);
          return {
            symbol: p.symbol,
            side: (amt >= 0 ? 'LONG' : 'SHORT') as 'LONG' | 'SHORT',
            quantity: Math.abs(amt),
            entryPrice: Number(p.entryPrice),
            markPrice: Number(p.markPrice ?? p.entryPrice),
            unrealizedPnl: Number(p.unrealizedProfit),
            leverage: Number(p.leverage) || 1,
          };
        })
        .filter((p) => p.quantity > 0);

      return { balances, positions };
    }

    // Bybit Linear Futures V5 (strictly GET read-only)
    const timestamp = String(Date.now());
    const recvWindow = '5000';
    const walletQuery = 'accountType=UNIFIED';
    const walletSig = hmacSha256Hex(
      creds.apiSecret,
      `${timestamp}${creds.apiKey}${recvWindow}${walletQuery}`,
    );

    const walletRes = await fetchImpl(
      `https://api.bybit.com/v5/account/wallet-balance?${walletQuery}`,
      {
        method: 'GET',
        headers: {
          'X-BAPI-API-KEY': creds.apiKey,
          'X-BAPI-TIMESTAMP': timestamp,
          'X-BAPI-RECV-WINDOW': recvWindow,
          'X-BAPI-SIGN': walletSig,
          Accept: 'application/json',
        },
        signal: controller.signal,
      },
    );

    if (!walletRes.ok) {
      throw new AppError(
        'UPSTREAM_ERROR',
        `Bybit read-only запрос баланса отклонён (HTTP ${walletRes.status})`,
      );
    }

    const walletJson = (await walletRes.json()) as {
      retCode?: number;
      retMsg?: string;
      result?: {
        list?: {
          coin?: {
            coin: string;
            walletBalance: string;
            availableToWithdraw?: string;
            unrealisedPnl?: string;
          }[];
        }[];
      };
    };

    if (walletJson.retCode && walletJson.retCode !== 0) {
      throw new AppError('UPSTREAM_ERROR', `Bybit API: ${walletJson.retMsg ?? 'Auth error'}`);
    }

    const coins = walletJson.result?.list?.[0]?.coin ?? [];
    const balances: ReadOnlyBalance[] = coins
      .map((c) => ({
        asset: c.coin,
        walletBalance: Number(c.walletBalance),
        availableBalance: Number(c.availableToWithdraw ?? c.walletBalance),
        unrealizedPnl: Number(c.unrealisedPnl ?? 0),
      }))
      .filter((b) => b.walletBalance > 0 || Math.abs(b.unrealizedPnl) > 0);

    return { balances, positions: [] };
  } finally {
    clearTimeout(timer);
  }
}
