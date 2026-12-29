import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES } from '../features/terminal/types';
import {
  DEFAULT_EXECUTION_CONFIG,
  loadActiveSessionUi,
  loadHorizontalLevels,
  loadPreferences,
  saveActiveSessionUi,
  saveHorizontalLevels,
  savePreferences,
} from './localSettings';

describe('localSettings storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns defaults when localStorage is empty or corrupted', () => {
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    window.localStorage.setItem('ots:v1:terminal-preferences', '{broken json');
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it('persists and restores valid terminal preferences', () => {
    const custom = {
      ...DEFAULT_PREFERENCES,
      market: 'bybit-futures' as const,
      symbol: 'ETHUSDT',
      timeframe: '15m' as const,
      chartSettings: {
        ...DEFAULT_PREFERENCES.chartSettings,
        theme: 'light' as const,
        showGrid: false,
      },
    };
    savePreferences(custom);
    expect(loadPreferences()).toEqual(custom);
  });

  it('persists horizontal levels per market and symbol', () => {
    saveHorizontalLevels('binance-futures', 'BTCUSDT', [
      { id: 'lvl-1', price: 95000, color: '#3b82f6' },
    ]);
    expect(loadHorizontalLevels('binance-futures', 'BTCUSDT')).toHaveLength(1);
    expect(loadHorizontalLevels('bybit-futures', 'BTCUSDT')).toHaveLength(0);
  });

  it('persists active strategy, backtest config, and DEMO UI state across browser reloads', () => {
    saveActiveSessionUi({
      sidebarTab: 'paper',
      selectedStrategyId: 'rsi-mean-reversion',
      strategyParams: { period: 14, oversold: 30, overbought: 70, direction: 'both' },
      strategyLifecycle: 'running',
      showStrategyOnChart: true,
      backtestLimit: 500,
      backtestConfig: { ...DEFAULT_EXECUTION_CONFIG, initialCapital: 250 },
      backtestReport: null,
      paperStopBehavior: 'KEEP_POSITIONS',
      showPaperMonitor: true,
    });

    const restored = loadActiveSessionUi();
    expect(restored?.sidebarTab).toBe('paper');
    expect(restored?.selectedStrategyId).toBe('rsi-mean-reversion');
    expect(restored?.strategyLifecycle).toBe('running');
    expect(restored?.backtestConfig.initialCapital).toBe(250);
    expect(restored?.paperStopBehavior).toBe('KEEP_POSITIONS');
    expect(restored?.showPaperMonitor).toBe(true);
  });
});
