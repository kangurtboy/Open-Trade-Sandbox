import { TIMEFRAMES, type Candle, type MarketId, type Timeframe } from '@ots/shared';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchCandles } from '../../../services/api/marketApi';
import type { ChartSettings, ResolvedTheme } from '../types';
import { CandlestickChart } from './CandlestickChart';

interface SecondaryChartPaneProps {
  market: MarketId;
  symbol: string;
  timeframe: Timeframe;
  settings: ChartSettings;
  resolvedTheme: ResolvedTheme;
  onChangeSymbol: (symbol: string) => void;
  onChangeTimeframe: (tf: Timeframe) => void;
  onClose: () => void;
}

const QUICK_SYMBOLS = ['ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

export function SecondaryChartPane({
  market,
  symbol,
  timeframe,
  settings,
  resolvedTheme,
  onChangeSymbol,
  onChangeTimeframe,
  onClose,
}: SecondaryChartPaneProps) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void fetchCandles({ market, symbol, timeframe, limit: 250, signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCandles(res.candles);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as { name?: string })?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Ошибка загрузки свечей');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [market, symbol, timeframe]);

  const lastPrice = candles.length > 0 ? candles[candles.length - 1]!.close : null;

  return (
    <section
      aria-label="Второй график"
      data-testid="secondary-chart-pane"
      className="glass-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border"
    >
      <div className="flex h-10 flex-nowrap items-center justify-between gap-2 border-b border-white/40 bg-white/30 px-2.5 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.03]">
        <div className="flex items-center gap-2">
          <select
            aria-label="Пара второго графика"
            value={symbol}
            onChange={(e) => onChangeSymbol(e.target.value)}
            className="glass-control rounded-lg px-2 py-1 font-mono text-xs font-bold text-slate-900 dark:bg-slate-900 dark:text-white"
          >
            {Array.from(new Set([symbol, ...QUICK_SYMBOLS])).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Таймфрейм второго графика"
            value={timeframe}
            onChange={(e) => onChangeTimeframe(e.target.value as Timeframe)}
            className="glass-control rounded-lg px-2 py-1 font-mono text-xs text-slate-800 dark:bg-slate-900 dark:text-slate-200"
          >
            {TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>
                {tf}
              </option>
            ))}
          </select>

          {lastPrice !== null ? (
            <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
              {lastPrice.toFixed(2)}
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть второй график"
          className="glass-control rounded-lg p-1 text-slate-600 dark:text-slate-300"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        {loading && candles.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-500">
            Загрузка {symbol} ({timeframe})…
          </div>
        ) : error && candles.length === 0 ? (
          <div className="flex h-full items-center justify-center p-4 text-xs text-rose-500">
            {error}
          </div>
        ) : (
          <CandlestickChart
            candles={candles}
            settings={settings}
            resolvedTheme={resolvedTheme}
            pricePrecision={2}
            activeTool="pointer"
            horizontalLevels={[]}
            strategyOverlays={[]}
            strategyIntents={[]}
            strategyPriceLines={[]}
            fitTrigger={0}
            onAddHorizontalLevel={() => {}}
            onMeasureChange={() => {}}
          />
        )}
      </div>
    </section>
  );
}
