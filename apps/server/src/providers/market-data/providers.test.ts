import { describe, expect, it } from 'vitest';
import { AppError } from '../../shared/errors.js';
import { BinanceFuturesProvider } from './binanceFuturesProvider.js';
import { BybitFuturesProvider } from './bybitFuturesProvider.js';

function createMockFetch(handler: (url: string) => { status?: number; body: unknown }): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const { status = 200, body } = handler(url);
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('BinanceFuturesProvider', () => {
  it('filters to USDT perpetual trading symbols and enriches with 24h ticker', async () => {
    const mockFetch = createMockFetch((url) => {
      if (url.includes('/fapi/v1/exchangeInfo')) {
        return {
          body: {
            symbols: [
              {
                symbol: 'BTCUSDT',
                contractType: 'PERPETUAL',
                status: 'TRADING',
                baseAsset: 'BTC',
                quoteAsset: 'USDT',
                filters: [
                  { filterType: 'PRICE_FILTER', tickSize: '0.10' },
                  { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001' },
                  { filterType: 'MIN_NOTIONAL', notional: '5' },
                ],
              },
              {
                symbol: 'BTCUSDT_260626',
                contractType: 'CURRENT_QUARTER',
                status: 'TRADING',
                baseAsset: 'BTC',
                quoteAsset: 'USDT',
                filters: [],
              },
            ],
          },
        };
      }
      return {
        body: [
          {
            symbol: 'BTCUSDT',
            lastPrice: '95123.4',
            priceChangePercent: '2.45',
            quoteVolume: '1234567890',
          },
        ],
      };
    });

    const provider = new BinanceFuturesProvider({
      baseUrl: 'https://fapi.binance.com',
      timeoutMs: 2000,
      fetchImpl: mockFetch,
    });

    const symbols = await provider.fetchSymbols();
    expect(symbols).toHaveLength(1);
    expect(symbols[0]).toMatchObject({
      market: 'binance-futures',
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      tickSize: 0.1,
      stepSize: 0.001,
      pricePrecision: 1,
      quantityPrecision: 3,
      minNotional: 5,
      lastPrice: 95123.4,
      priceChangePercent24h: 2.45,
    });
  });

  it('normalizes Binance klines into ascending UTCTimestamp candles', async () => {
    const mockFetch = createMockFetch(() => ({
      body: [
        [1700003600000, '101', '105', '100', '104', '50.5'],
        [1700000000000, '100', '102', '99', '101', '40.2'],
      ],
    }));

    const provider = new BinanceFuturesProvider({
      baseUrl: 'https://fapi.binance.com',
      timeoutMs: 2000,
      fetchImpl: mockFetch,
    });

    const candles = await provider.fetchCandles({
      symbol: 'btcusdt',
      timeframe: '1h',
      limit: 2,
    });

    expect(candles).toEqual([
      { time: 1700000000, open: 100, high: 102, low: 99, close: 101, volume: 40.2 },
      { time: 1700003600, open: 101, high: 105, low: 100, close: 104, volume: 50.5 },
    ]);
  });
});

describe('BybitFuturesProvider', () => {
  it('parses LinearPerpetual instruments and reverses Bybit klines to ascending order', async () => {
    const mockFetch = createMockFetch((url) => {
      if (url.includes('/v5/market/instruments-info')) {
        return {
          body: {
            retCode: 0,
            result: {
              list: [
                {
                  symbol: 'ETHUSDT',
                  contractType: 'LinearPerpetual',
                  status: 'Trading',
                  baseCoin: 'ETH',
                  quoteCoin: 'USDT',
                  priceFilter: { tickSize: '0.01' },
                  lotSizeFilter: { qtyStep: '0.01', minOrderQty: '0.01', minNotionalValue: '5' },
                },
                {
                  symbol: 'ETHUSDC',
                  contractType: 'LinearPerpetual',
                  status: 'Trading',
                  baseCoin: 'ETH',
                  quoteCoin: 'USDC',
                },
              ],
            },
          },
        };
      }
      if (url.includes('/v5/market/tickers')) {
        return {
          body: {
            retCode: 0,
            result: {
              list: [
                {
                  symbol: 'ETHUSDT',
                  lastPrice: '3450.25',
                  price24hPcnt: '-0.015',
                  turnover24h: '500000000',
                },
              ],
            },
          },
        };
      }
      // Bybit returns newest candle first
      return {
        body: {
          retCode: 0,
          result: {
            list: [
              ['1700003600000', '3450', '3460', '3440', '3455', '120'],
              ['1700000000000', '3440', '3455', '3430', '3450', '95'],
            ],
          },
        },
      };
    });

    const provider = new BybitFuturesProvider({
      baseUrl: 'https://api.bybit.com',
      timeoutMs: 2000,
      fetchImpl: mockFetch,
    });

    const symbols = await provider.fetchSymbols();
    expect(symbols).toHaveLength(1);
    expect(symbols[0]?.symbol).toBe('ETHUSDT');
    expect(symbols[0]?.priceChangePercent24h).toBeCloseTo(-1.5, 5);

    const candles = await provider.fetchCandles({
      symbol: 'ETHUSDT',
      timeframe: '1h',
      limit: 2,
    });
    expect(candles).toHaveLength(2);
    expect(candles[0]?.time).toBe(1700000000);
    expect(candles[1]?.time).toBe(1700003600);
  });

  it('throws SYMBOL_NOT_FOUND when Bybit returns retCode 10001', async () => {
    const mockFetch = createMockFetch(() => ({
      body: { retCode: 10001, retMsg: 'invalid symbol' },
    }));

    const provider = new BybitFuturesProvider({
      baseUrl: 'https://api.bybit.com',
      timeoutMs: 2000,
      fetchImpl: mockFetch,
    });

    await expect(
      provider.fetchCandles({ symbol: 'INVALIDUSDT', timeframe: '1h', limit: 10 }),
    ).rejects.toMatchObject<Partial<AppError>>({
      code: 'SYMBOL_NOT_FOUND',
      statusCode: 404,
    });
  });
});
