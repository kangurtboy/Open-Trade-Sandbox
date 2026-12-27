import type { MarketId, Timeframe } from '@ots/shared';

export type ThemeMode = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';
export type PriceScaleMode = 'normal' | 'logarithmic';
export type DrawingTool = 'pointer' | 'horizontal-line' | 'measure';

export interface ChartSettings {
  theme: ThemeMode;
  upColor: string;
  downColor: string;
  showGrid: boolean;
  showVolume: boolean;
  priceScaleMode: PriceScaleMode;
}

export interface HorizontalLevel {
  id: string;
  price: number;
  color: string;
  label?: string;
}

export interface TerminalPreferences {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  chartSettings: ChartSettings;
}

export interface WatchlistItem {
  id: string; // `${market}:${symbol}`
  market: MarketId;
  symbol: string;
  addedAt: number;
}

export type ConnectionStatus = 'online' | 'loading' | 'stale' | 'offline' | 'error';

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  theme: 'system',
  upColor: '#26a69a',
  downColor: '#ef5350',
  showGrid: true,
  showVolume: true,
  priceScaleMode: 'normal',
};

export const DEFAULT_PREFERENCES: TerminalPreferences = {
  market: 'binance-futures',
  symbol: 'BTCUSDT',
  timeframe: '1h',
  chartSettings: DEFAULT_CHART_SETTINGS,
};
