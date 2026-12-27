import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalPage } from './TerminalPage';

let clickHandler: ((param: { point?: { x: number; y: number } }) => void) | null = null;

// Mock lightweight-charts for jsdom environment
vi.mock('lightweight-charts', () => ({
  ColorType: { Solid: 'solid' },
  CrosshairMode: { Normal: 0 },
  PriceScaleMode: { Normal: 0, Logarithmic: 1 },
  createChart: () => ({
    applyOptions: vi.fn(),
    remove: vi.fn(),
    subscribeCrosshairMove: vi.fn(),
    unsubscribeCrosshairMove: vi.fn(),
    subscribeClick: vi.fn((fn) => {
      clickHandler = fn;
    }),
    unsubscribeClick: vi.fn(() => {
      clickHandler = null;
    }),
    timeScale: () => ({
      fitContent: vi.fn(),
      timeToCoordinate: vi.fn(() => 120),
      subscribeVisibleLogicalRangeChange: vi.fn(),
      unsubscribeVisibleLogicalRangeChange: vi.fn(),
    }),
    addCandlestickSeries: () => ({
      setData: vi.fn(),
      applyOptions: vi.fn(),
      createPriceLine: vi.fn(() => ({})),
      removePriceLine: vi.fn(),
      setMarkers: vi.fn(),
      coordinateToPrice: vi.fn(() => 95000),
      priceToCoordinate: vi.fn(() => 160),
    }),
    addHistogramSeries: () => ({
      setData: vi.fn(),
      applyOptions: vi.fn(),
      priceScale: () => ({ applyOptions: vi.fn() }),
    }),
    addLineSeries: () => ({
      setData: vi.fn(),
      applyOptions: vi.fn(),
    }),
    removeSeries: vi.fn(),
  }),
}));

class ResizeObserverMock {
  observe() {}
  disconnect() {}
}

describe('TerminalPage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
  });

  it('loads candles, displays online status, and allows switching timeframe', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/market-specs')) {
        return new Response(
          JSON.stringify({
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            fees: { makerFeeBps: 2, takerFeeBps: 5, source: 'Binance VIP 0', isPublicBaseTier: true },
            latestFundingRate: { time: 1700000000, rate: 0.0001 },
            tickSize: 0.1,
            stepSize: 0.001,
            minQty: 0.001,
            fetchedAt: new Date().toISOString(),
          }),
          { status: 200 },
        );
      }

      if (url.includes('/api/v1/strategies')) {
        return new Response(JSON.stringify({ strategies: [], valid: true, errors: [] }), {
          status: 200,
        });
      }

      if (url.includes('/api/v1/markets')) {
        return new Response(
          JSON.stringify({
            markets: [
              {
                id: 'binance-futures',
                exchange: 'binance',
                name: 'Binance USDT-M Futures',
                marketType: 'futures',
                contractType: 'linear-perpetual',
                supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
                defaultSymbol: 'BTCUSDT',
                status: 'active',
              },
              {
                id: 'bybit-futures',
                exchange: 'bybit',
                name: 'Bybit Linear Futures',
                marketType: 'futures',
                contractType: 'linear-perpetual',
                supportedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
                defaultSymbol: 'BTCUSDT',
                status: 'active',
              },
            ],
            fetchedAt: new Date().toISOString(),
          }),
          { status: 200 },
        );
      }

      if (url.includes('/api/v1/symbols')) {
        return new Response(
          JSON.stringify({
            market: 'binance-futures',
            symbols: [
              {
                market: 'binance-futures',
                symbol: 'BTCUSDT',
                baseAsset: 'BTC',
                quoteAsset: 'USDT',
                status: 'TRADING',
                pricePrecision: 1,
                quantityPrecision: 3,
                tickSize: 0.1,
                stepSize: 0.001,
                minQty: 0.001,
                lastPrice: 95000,
              },
            ],
            fetchedAt: new Date().toISOString(),
            cached: false,
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: url.includes('timeframe=4h') ? '4h' : '1h',
          candles: [
            {
              time: 1700000000,
              open: 94500,
              high: 95200,
              low: 94200,
              close: 95000,
              volume: 250,
            },
          ],
          fetchedAt: new Date().toISOString(),
          source: 'Binance USDT-M Futures',
        }),
        { status: 200 },
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<TerminalPage />);

    await waitFor(() => {
      expect(screen.getByTestId('market-data-status')).toHaveTextContent('Актуально');
    });
    expect(screen.getByTestId('candlestick-chart')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '4h' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('timeframe=4h'),
        expect.anything(),
      );
    });

    // Horizontal level tool should stay active after placing a level
    const levelBtn = screen.getByRole('button', { name: 'Уровень' });
    fireEvent.click(levelBtn);
    expect(levelBtn).toHaveAttribute('aria-pressed', 'true');

    act(() => {
      clickHandler?.({ point: { x: 100, y: 120 } });
    });

    await waitFor(() => {
      expect(screen.getByText('(1)')).toBeInTheDocument();
    });
    expect(levelBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows error state with retry button when candles request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/market-specs')) {
        return new Response(
          JSON.stringify({
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            fees: { makerFeeBps: 2, takerFeeBps: 5, source: 'Binance VIP 0', isPublicBaseTier: true },
            latestFundingRate: { time: 1700000000, rate: 0.0001 },
            tickSize: 0.1,
            stepSize: 0.001,
            minQty: 0.001,
            fetchedAt: new Date().toISOString(),
          }),
          { status: 200 },
        );
      }

      if (url.includes('/api/v1/strategies')) {
          return new Response(JSON.stringify({ strategies: [], valid: true, errors: [] }), {
            status: 200,
          });
        }
        if (url.includes('/api/v1/candles')) {
          return new Response(
            JSON.stringify({
              error: { code: 'UPSTREAM_ERROR', message: 'Биржа временно недоступна' },
            }),
            { status: 502 },
          );
        }
        return new Response(JSON.stringify({ markets: [], symbols: [], fetchedAt: '' }), {
          status: 200,
        });
      }),
    );

    render(<TerminalPage />);

    await waitFor(() => {
      expect(screen.getByText('Биржа временно недоступна')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Повторить запрос' })).toBeInTheDocument();
  });
});
