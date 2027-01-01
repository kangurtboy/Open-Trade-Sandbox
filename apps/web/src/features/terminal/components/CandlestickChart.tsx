import type {
  Candle,
  StrategyIntent,
  StrategyOverlaySeries,
  StrategyPriceLine,
} from '@ots/shared';
import {
  ColorType,
  CrosshairMode,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ChevronsRight, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChartSettings, DrawingTool, HorizontalLevel, ResolvedTheme } from '../types';

interface CandlestickChartProps {
  candles: Candle[];
  settings: ChartSettings;
  resolvedTheme: ResolvedTheme;
  pricePrecision: number;
  activeTool: DrawingTool;
  horizontalLevels: HorizontalLevel[];
  strategyOverlays?: StrategyOverlaySeries[];
  strategyIntents?: StrategyIntent[];
  strategyPriceLines?: StrategyPriceLine[];
  fitTrigger: number;
  focusRange?: { entryTime: number; exitTime: number; seq: number } | null;
  isLoadingMoreHistory?: boolean;
  hasMoreHistory?: boolean;
  onLoadMoreHistory?: () => void;
  onAddHorizontalLevel: (price: number) => void;
  onMeasureChange: (summary: string | null) => void;
}

interface LegendValues {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface CursorPriceInfo {
  x: number;
  y: number;
  width: number;
  height: number;
  price: number;
  pctFromCurrent: number;
}

interface PositionedBadge {
  id: string;
  kind: 'B' | 'S';
  x: number;
  y: number;
  scale: number;
  tooltip: string;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(34, 197, 94, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(34, 197, 94, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function CandlestickChart({
  candles,
  settings,
  resolvedTheme,
  pricePrecision,
  activeTool,
  horizontalLevels,
  strategyOverlays = [],
  strategyIntents = [],
  strategyPriceLines = [],
  fitTrigger,
  focusRange = null,
  isLoadingMoreHistory = false,
  hasMoreHistory = true,
  onLoadMoreHistory,
  onAddHorizontalLevel,
  onMeasureChange,
}: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const overlaySeriesRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const activeToolRef = useRef<DrawingTool>(activeTool);
  const precisionRef = useRef<number>(pricePrecision);
  const measureAnchorRef = useRef<number | null>(null);
  const onAddLevelRef = useRef(onAddHorizontalLevel);
  const onMeasureRef = useRef(onMeasureChange);
  const candlesByTimeRef = useRef<Map<number, Candle>>(new Map());
  const latestCloseRef = useRef<number | null>(null);
  const prevCandlesSigRef = useRef<{ firstTime: number; lastTime: number; len: number } | null>(
    null,
  );

  const [hovered, setHovered] = useState<LegendValues | null>(null);
  const [cursorInfo, setCursorInfo] = useState<CursorPriceInfo | null>(null);
  const [badges, setBadges] = useState<PositionedBadge[]>([]);
  const [seriesEpoch, setSeriesEpoch] = useState(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const intentsRef = useRef<StrategyIntent[]>(strategyIntents);
  intentsRef.current = strategyIntents;
  const onLoadMoreRef = useRef(onLoadMoreHistory);
  onLoadMoreRef.current = onLoadMoreHistory;
  const isLoadingMoreRef = useRef(isLoadingMoreHistory);
  isLoadingMoreRef.current = isLoadingMoreHistory;
  const hasMoreRef = useRef(hasMoreHistory);
  hasMoreRef.current = hasMoreHistory;
  const lastLoadMoreTriggerAtRef = useRef<number>(0);

  activeToolRef.current = activeTool;
  precisionRef.current = pricePrecision;
  onAddLevelRef.current = onAddHorizontalLevel;
  onMeasureRef.current = onMeasureChange;
  latestCloseRef.current = candles[candles.length - 1]?.close ?? null;

  const recomputeBadges = useCallback(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const container = containerRef.current;
    if (!chart || !candleSeries || !container) {
      setBadges([]);
      return;
    }

    const intents = intentsRef.current;
    if (intents.length === 0) {
      setBadges([]);
      return;
    }

    const plotWidth = Math.max(0, (container.clientWidth || 0) - 72);
    const plotHeight = Math.max(0, (container.clientHeight || 0) - 32);
    const timeScale = chart.timeScale();
    const decimals = Math.min(Math.max(precisionRef.current, 0), 5);

    // Compute adaptive pin scale from current zoom level (pixels per candle bar)
    const logicalRange =
      typeof timeScale.getVisibleLogicalRange === 'function'
        ? timeScale.getVisibleLogicalRange()
        : null;
    const visibleBars = logicalRange ? Math.max(1, logicalRange.to - logicalRange.from) : 120;
    const pxPerBar = plotWidth / visibleBars;
    const scale = Number(Math.max(0.48, Math.min(1.12, 0.42 + (pxPerBar / 14) * 0.65)).toFixed(2));
    const offsetY = Math.round(13 * scale + 3);
    const minSpacingX = Math.max(6, Math.round(14 * scale));
    const stackStepY = Math.max(8, Math.round(14 * scale));

    const next: PositionedBadge[] = [];

    for (const intent of intents) {
      const candle = candlesByTimeRef.current.get(intent.candleTime);
      if (!candle) continue;

      const x = timeScale.timeToCoordinate(intent.candleTime as UTCTimestamp);
      if (x === null || x < 10 || x > plotWidth - 10) continue;

      const isBuy = intent.action === 'ENTER_LONG' || intent.action === 'EXIT_SHORT';
      const kind: 'B' | 'S' = isBuy ? 'B' : 'S';
      const anchorPrice = isBuy ? candle.low : candle.high;
      const baseY = candleSeries.priceToCoordinate(anchorPrice);
      if (baseY === null) continue;

      let y = isBuy ? baseY + offsetY : baseY - offsetY;

      // Light vertical de-overlap when multiple pins cluster closely at zoomed-out scales
      let stackCount = 0;
      for (const prev of next) {
        if (prev.kind === kind && Math.abs(prev.x - x) < minSpacingX && Math.abs(prev.y - y) < stackStepY) {
          stackCount += 1;
        }
      }
      if (stackCount > 0) {
        y = isBuy ? y + stackCount * stackStepY : y - stackCount * stackStepY;
      }

      if (y < 10 || y > plotHeight - 10) continue;

      next.push({
        id: intent.id,
        kind,
        x,
        y,
        scale,
        tooltip: `${isBuy ? 'BUY' : 'SELL'} @ ${intent.price.toFixed(decimals)} — ${intent.reason}`,
      });
    }

    setBadges(next);
  }, []);

  useEffect(() => {
    if (activeTool !== 'measure') {
      measureAnchorRef.current = null;
      onMeasureRef.current(null);
    }
  }, [activeTool]);

  // Create chart instance once on mount; never recreate on React state updates.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const overlaySeriesMap = overlaySeriesRef.current;

    const chart = createChart(container, {
      width: container.clientWidth || 600,
      height: container.clientHeight || 400,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.12)', visible: true },
        horzLines: { color: 'rgba(148, 163, 184, 0.12)', visible: true },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.18)',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.18)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 5,
        barSpacing: 8,
        minBarSpacing: 1.5,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#22c55e',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#22c55e',
      wickDownColor: '#ef4444',
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    const handleCrosshairMove = (param: MouseEventParams) => {
      if (!param.point || param.point.x < 0 || param.point.y < 0) {
        setHovered(null);
        setCursorInfo(null);
        return;
      }

      const currentClose = latestCloseRef.current;
      const cursorPrice = candleSeries.coordinateToPrice(param.point.y);
      if (
        cursorPrice !== null &&
        Number.isFinite(cursorPrice) &&
        currentClose !== null &&
        currentClose > 0
      ) {
        const pctFromCurrent = ((cursorPrice - currentClose) / currentClose) * 100;
        setCursorInfo({
          x: param.point.x,
          y: param.point.y,
          width: container.clientWidth || 600,
          height: container.clientHeight || 400,
          price: cursorPrice,
          pctFromCurrent,
        });
      } else {
        setCursorInfo(null);
      }

      const ts = typeof param.time === 'number' ? param.time : null;
      if (ts === null) {
        setHovered(null);
        return;
      }
      const match = candlesByTimeRef.current.get(ts);
      if (match) {
        setHovered({
          open: match.open,
          high: match.high,
          low: match.low,
          close: match.close,
          volume: match.volume,
        });
      } else {
        setHovered(null);
      }
    };

    const handleClick = (param: MouseEventParams) => {
      if (!param.point) return;
      const price = candleSeries.coordinateToPrice(param.point.y);
      if (price === null || !Number.isFinite(price)) return;

      if (activeToolRef.current === 'horizontal-line') {
        onAddLevelRef.current(Number(price.toFixed(Math.min(precisionRef.current, 6))));
        return;
      }

      if (activeToolRef.current === 'measure') {
        if (measureAnchorRef.current === null) {
          measureAnchorRef.current = price;
          onMeasureRef.current(
            `От ${price.toFixed(Math.min(precisionRef.current, 4))} → выберите 2-ю точку`,
          );
        } else {
          const start = measureAnchorRef.current;
          const diff = price - start;
          const pct = start !== 0 ? (diff / start) * 100 : 0;
          const sign = diff >= 0 ? '+' : '';
          onMeasureRef.current(
            `${sign}${diff.toFixed(Math.min(precisionRef.current, 4))} (${sign}${pct.toFixed(2)}%)`,
          );
          measureAnchorRef.current = null;
        }
      }
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    chart.subscribeClick(handleClick);
    const handleRangeChange = () => {
      recomputeBadges();
      const ts = chart.timeScale();
      const range =
        typeof ts.getVisibleLogicalRange === 'function' ? ts.getVisibleLogicalRange() : null;
      const len = candlesByTimeRef.current.size;
      if (!range || len === 0) {
        setShowJumpToLatest(false);
        return;
      }

      // Show "Jump to Latest" button whenever user scrolled left away from the live candle
      setShowJumpToLatest(range.to < len - 6);

      // Infinite scroll left: pre-fetch older historical candles before reaching the left edge
      if (
        range.from < 40 &&
        len >= 30 &&
        hasMoreRef.current &&
        !isLoadingMoreRef.current &&
        onLoadMoreRef.current &&
        Date.now() - lastLoadMoreTriggerAtRef.current > 450
      ) {
        lastLoadMoreTriggerAtRef.current = Date.now();
        onLoadMoreRef.current();
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width: Math.floor(width), height: Math.floor(height) });
        recomputeBadges();
      }
    });
    resizeObserver.observe(container);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    // New empty series: force the next data sync to do a full setData() of the whole history
    prevCandlesSigRef.current = null;
    candlesByTimeRef.current = new Map();
    setSeriesEpoch((n) => n + 1);
    if (import.meta.env.DEV) {
      (window as unknown as { __otsChart?: IChartApi }).__otsChart = chart;
    }
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    return () => {
      resizeObserver.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.unsubscribeClick(handleClick);
      chart.remove();
      prevCandlesSigRef.current = null;
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      overlaySeriesMap.clear();
      priceLinesRef.current = [];
    };
  }, [recomputeBadges]);

  // Apply visual settings dynamically without recreating chart
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const isDark = resolvedTheme === 'dark';
    const textColor = isDark ? '#9ca3af' : '#4b5563';
    const gridColor = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.06)';
    const borderColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.1)';

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor,
      },
      grid: {
        vertLines: { color: gridColor, visible: settings.showGrid },
        horzLines: { color: gridColor, visible: settings.showGrid },
      },
      rightPriceScale: {
        borderColor,
        mode:
          settings.priceScaleMode === 'logarithmic'
            ? PriceScaleMode.Logarithmic
            : PriceScaleMode.Normal,
      },
      timeScale: {
        borderColor,
      },
    });

    candleSeries.applyOptions({
      upColor: settings.upColor,
      downColor: settings.downColor,
      wickUpColor: settings.upColor,
      wickDownColor: settings.downColor,
      priceFormat: {
        type: 'price',
        precision: Math.min(Math.max(pricePrecision, 0), 8),
        minMove: 1 / Math.pow(10, Math.min(Math.max(pricePrecision, 0), 8)),
      },
    });

    volumeSeries.applyOptions({
      visible: settings.showVolume,
    });
  }, [settings, resolvedTheme, pricePrecision]);

  // Update candle and volume data (uses 60fps incremental .update() for live ticks, .setData() only on history switch)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries) return;

    if (candles.length === 0) {
      candlesByTimeRef.current = new Map();
      prevCandlesSigRef.current = null;
      candleSeries.setData([]);
      volumeSeries.setData([]);
      setBadges([]);
      return;
    }

    const firstTime = candles[0]!.time;
    const lastTime = candles[candles.length - 1]!.time;
    const prevSig = prevCandlesSigRef.current;

    // Only patch the tail when the live series already holds the same history we last pushed
    const canIncrementalUpdate =
      prevSig !== null &&
      candlesByTimeRef.current.size >= prevSig.len - 2 &&
      prevSig.firstTime === firstTime &&
      lastTime >= prevSig.lastTime &&
      candles.length >= prevSig.len &&
      candles.length <= prevSig.len + 2 &&
      candles.length >= 2;

    if (canIncrementalUpdate && prevSig) {
      try {
        // lightweight-charts requires update(bar) to satisfy bar.time >= currentLastTime!
        let currentLastTime = prevSig.lastTime;
        const startIdx = Math.max(0, candles.length - 3);
        let updatedAny = false;
        for (let i = startIdx; i < candles.length; i++) {
          const c = candles[i]!;
          if (c.time < currentLastTime) continue;
          candlesByTimeRef.current.set(c.time, c);
          candleSeries.update({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          });
          volumeSeries.update({
            time: c.time as UTCTimestamp,
            value: c.volume,
            color:
              c.close >= c.open
                ? hexToRgba(settings.upColor, 0.35)
                : hexToRgba(settings.downColor, 0.35),
          });
          currentLastTime = c.time;
          updatedAny = true;
        }
        if (updatedAny) {
          prevCandlesSigRef.current = { firstTime, lastTime: currentLastTime, len: candles.length };
          return;
        }
      } catch {
        // Fall through to full setData() if series history diverged
      }
    }

    const lookup = new Map<number, Candle>();
    const candleData = candles.map((c) => {
      lookup.set(c.time, c);
      return {
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      };
    });

    const volumeData = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color:
        c.close >= c.open
          ? hexToRgba(settings.upColor, 0.35)
          : hexToRgba(settings.downColor, 0.35),
    }));

    // Detect seamless left-prepend (Infinite Scroll loading older history):
    // preserve exact viewport position shifted by the number of prepended candles.
    const isPrependHistory =
      prevSig !== null && firstTime < prevSig.firstTime && lastTime >= prevSig.lastTime;
    const prevVisibleRange =
      isPrependHistory && typeof chartRef.current?.timeScale().getVisibleLogicalRange === 'function'
        ? chartRef.current.timeScale().getVisibleLogicalRange()
        : null;
    const addedLeftCount = isPrependHistory
      ? candles.findIndex((c) => c.time === prevSig.firstTime)
      : -1;

    candlesByTimeRef.current = lookup;
    prevCandlesSigRef.current = { firstTime, lastTime, len: candles.length };
    candleSeries.setData(candleData);
    volumeSeries.setData(volumeData);

    if (isPrependHistory && prevVisibleRange && addedLeftCount > 0) {
      const shiftedFrom = prevVisibleRange.from + addedLeftCount;
      const shiftedTo = prevVisibleRange.to + addedLeftCount;
      const raf = window.requestAnimationFrame(() => {
        const ts = chartRef.current?.timeScale();
        if (ts && typeof ts.setVisibleLogicalRange === 'function') {
          ts.setVisibleLogicalRange({ from: shiftedFrom, to: shiftedTo });
        }
        recomputeBadges();
      });
      return () => window.cancelAnimationFrame(raf);
    }

    const visibleBars = Math.min(candles.length, 120);
    const fromIdx = Math.max(0, candles.length - visibleBars);
    const toIdx = Math.max(fromIdx + 35, candles.length + 4);
    const raf = window.requestAnimationFrame(() => {
      const ts = chartRef.current?.timeScale();
      if (ts && typeof ts.setVisibleLogicalRange === 'function') {
        ts.setVisibleLogicalRange({ from: fromIdx, to: toIdx });
      } else {
        ts?.fitContent();
      }
      setShowJumpToLatest(false);
      recomputeBadges();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [candles, settings.upColor, settings.downColor, recomputeBadges, seriesEpoch]);

  // Sync horizontal price lines (user drawings + strategy price lines such as Grid levels)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const line of priceLinesRef.current) {
      candleSeries.removePriceLine(line);
    }

    const userLines = horizontalLevels.map((lvl) =>
      candleSeries.createPriceLine({
        price: lvl.price,
        color: lvl.color,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: lvl.label ?? '',
      }),
    );

    const stratLines = strategyPriceLines.map((lvl) =>
      candleSeries.createPriceLine({
        price: lvl.price,
        color: lvl.color,
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: lvl.label,
      }),
    );

    priceLinesRef.current = [...userLines, ...stratLines];
  }, [horizontalLevels, strategyPriceLines]);

  // Sync strategy overlay line series (e.g. EMA fast / EMA slow)
  // Clip overlay points strictly to the loaded candles time window so a deep
  // 5000-bar backtest overlay never extends the shared timeScale into empty space
  // before the first chart candle and never shifts logical bar indices off the candles.
  const firstCandleTime = candles.length > 0 ? candles[0]!.time : null;
  const lastCandleTime = candles.length > 0 ? candles[candles.length - 1]!.time : null;

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const currentMap = overlaySeriesRef.current;
    const incomingIds = new Set(strategyOverlays.map((o) => o.id));

    for (const [id, series] of currentMap.entries()) {
      if (!incomingIds.has(id)) {
        chart.removeSeries(series);
        currentMap.delete(id);
      }
    }

    for (const overlay of strategyOverlays) {
      let series = currentMap.get(overlay.id);
      if (!series) {
        series = chart.addLineSeries({
          color: overlay.color,
          lineWidth: overlay.lineWidth ?? 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        currentMap.set(overlay.id, series);
      } else {
        series.applyOptions({
          color: overlay.color,
          lineWidth: overlay.lineWidth ?? 2,
        });
      }

      const clippedPoints =
        firstCandleTime !== null && lastCandleTime !== null
          ? overlay.points.filter(
              (pt) => pt.time >= firstCandleTime && pt.time <= lastCandleTime,
            )
          : [];

      series.setData(
        clippedPoints.map((pt) => ({
          time: pt.time as UTCTimestamp,
          value: pt.value,
        })),
      );
    }
  }, [strategyOverlays, firstCandleTime, lastCandleTime]);

  // Sync Binance-style Liquid Glass B / S circular trade badges on candles
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (candleSeries) {
      candleSeries.setMarkers([]);
    }
    const raf = window.requestAnimationFrame(() => recomputeBadges());
    return () => window.cancelAnimationFrame(raf);
  }, [strategyIntents, candles, recomputeBadges]);

  // Trigger clean TradingView/Binance-style framing when requested or when symbol/timeframe changes
  useEffect(() => {
    if (fitTrigger > 0) {
      const raf = window.requestAnimationFrame(() => {
        const len = candlesByTimeRef.current.size;
        if (len === 0) return;
        const visibleBars = Math.min(len, 130);
        const fromIdx = Math.max(0, len - visibleBars);
        const toIdx = Math.max(fromIdx + 35, len + 5);
        const ts = chartRef.current?.timeScale();
        if (ts && typeof ts.setVisibleLogicalRange === 'function') {
          ts.setVisibleLogicalRange({ from: fromIdx, to: toIdx });
        } else {
          ts?.fitContent();
        }
        recomputeBadges();
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [fitTrigger, recomputeBadges]);

  // If user is still parked near the left edge right after a chunk finishes loading,
  // automatically fetch the next chunk without requiring another mouse drag.
  useEffect(() => {
    if (isLoadingMoreHistory || !hasMoreHistory || !onLoadMoreHistory) return;
    const ts = chartRef.current?.timeScale();
    const range =
      ts && typeof ts.getVisibleLogicalRange === 'function' ? ts.getVisibleLogicalRange() : null;
    const len = candlesByTimeRef.current.size;
    if (range && range.from < 25 && len >= 30 && Date.now() - lastLoadMoreTriggerAtRef.current > 450) {
      lastLoadMoreTriggerAtRef.current = Date.now();
      onLoadMoreHistory();
    }
  }, [isLoadingMoreHistory, hasMoreHistory, onLoadMoreHistory, candles.length]);

  // Smoothly scroll and center the chart viewport on a clicked backtest trade
  const appliedFocusSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusRange || candles.length === 0) return;
    if (appliedFocusSeqRef.current === focusRange.seq) return;

    const firstTime = candles[0]!.time;
    const lastTime = candles[candles.length - 1]!.time;
    // Wait until candles covering this trade are loaded (if a deep history fetch is in progress)
    if (focusRange.entryTime < firstTime && focusRange.exitTime < firstTime) return;
    if (focusRange.entryTime > lastTime && focusRange.exitTime > lastTime) return;

    const findNearestIdx = (targetTime: number): number => {
      let lo = 0;
      let hi = candles.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (candles[mid]!.time < targetTime) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };

    const entryIdx = findNearestIdx(focusRange.entryTime);
    const exitIdx = Math.max(entryIdx, findNearestIdx(focusRange.exitTime));
    const span = Math.max(1, exitIdx - entryIdx);
    const pad = Math.max(22, Math.min(80, Math.round(span * 0.7)));
    const fromIdx = Math.max(0, entryIdx - pad);
    const toIdx = Math.min(candles.length + 5, Math.max(exitIdx + pad, entryIdx + 44));

    appliedFocusSeqRef.current = focusRange.seq;
    const raf = window.requestAnimationFrame(() => {
      const ts = chartRef.current?.timeScale();
      if (ts && typeof ts.setVisibleLogicalRange === 'function') {
        ts.setVisibleLogicalRange({ from: fromIdx, to: toIdx });
      }
      setShowJumpToLatest(toIdx < candles.length - 4);
      recomputeBadges();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [focusRange, candles, recomputeBadges]);

  const handleJumpToLatest = useCallback(() => {
    const ts = chartRef.current?.timeScale();
    const len = candlesByTimeRef.current.size;
    if (!ts || len === 0) return;

    const current =
      typeof ts.getVisibleLogicalRange === 'function' ? ts.getVisibleLogicalRange() : null;
    const width = current ? Math.max(30, Math.min(250, current.to - current.from)) : Math.min(len, 120);
    const toIdx = len + 5;
    const fromIdx = Math.max(0, toIdx - width);
    if (typeof ts.setVisibleLogicalRange === 'function') {
      ts.setVisibleLogicalRange({ from: fromIdx, to: toIdx });
    } else if (typeof ts.scrollToRealTime === 'function') {
      ts.scrollToRealTime();
    }
    setShowJumpToLatest(false);
    window.requestAnimationFrame(() => recomputeBadges());
  }, [recomputeBadges]);

  const latest = candles[candles.length - 1];
  const legend = hovered ?? (latest ? latest : null);
  const decimals = Math.min(Math.max(pricePrecision, 0), 6);
  const candleChangePct =
    legend && legend.open > 0 ? ((legend.close - legend.open) / legend.open) * 100 : null;

  return (
    <div
      className={`relative h-full w-full select-none ${
        activeTool !== 'pointer' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* OHLCV Legend */}
      {legend ? (
        <div className="glass-control pointer-events-none absolute left-3 top-2.5 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl px-3 py-1.5 font-mono text-[11px]">
          <span className="text-slate-500">
            O <strong className="text-slate-900 dark:text-slate-100">{legend.open.toFixed(decimals)}</strong>
          </span>
          <span className="text-slate-500">
            H <strong className="text-emerald-500">{legend.high.toFixed(decimals)}</strong>
          </span>
          <span className="text-slate-500">
            L <strong className="text-rose-500">{legend.low.toFixed(decimals)}</strong>
          </span>
          <span className="text-slate-500">
            C <strong className="text-slate-900 dark:text-slate-100">{legend.close.toFixed(decimals)}</strong>
          </span>
          {candleChangePct !== null ? (
            <span
              className={`font-semibold ${
                candleChangePct >= 0 ? 'text-emerald-500' : 'text-rose-500'
              }`}
            >
              {candleChangePct >= 0 ? '+' : ''}
              {candleChangePct.toFixed(2)}%
            </span>
          ) : null}
          <span className="text-slate-500">
            V <strong className="text-slate-700 dark:text-slate-300">{legend.volume.toFixed(2)}</strong>
          </span>
          {cursorInfo ? (
            <span className="border-l border-slate-300/60 pl-2.5 text-slate-500 dark:border-white/15">
              От тек.{' '}
              <strong
                className={
                  cursorInfo.pctFromCurrent >= 0 ? 'text-emerald-500' : 'text-rose-500'
                }
              >
                {cursorInfo.pctFromCurrent >= 0 ? '+' : ''}
                {cursorInfo.pctFromCurrent.toFixed(2)}%
              </strong>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Binance-style crisp pointed B / S trade pins */}
      {badges.length > 0 ? (
        <div
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
          data-testid="trade-bs-badges"
        >
          {badges.map((b) => {
            const isBuy = b.kind === 'B';
            const pinW = Math.round(20 * b.scale);
            const pinH = Math.round(24 * b.scale);
            return (
              <div
                key={b.id}
                title={b.tooltip}
                style={{
                  left: `${b.x}px`,
                  top: `${b.y}px`,
                  transform: 'translate(-50%, -50%)',
                }}
                className="pointer-events-auto absolute cursor-default transition-transform hover:z-20 hover:scale-125"
              >
                {isBuy ? (
                  <svg
                    width={pinW}
                    height={pinH}
                    viewBox="0 0 20 24"
                    className="drop-shadow-[0_2px_5px_rgba(14,203,129,0.35)]"
                    aria-label="Buy"
                  >
                    <path
                      d="M10 1 L13.5 5.5 L16 5.5 Q19 5.5 19 8.5 L19 20 Q19 23 16 23 L4 23 Q1 23 1 20 L1 8.5 Q1 5.5 4 5.5 L6.5 5.5 Z"
                      fill="#0ecb81"
                    />
                    <text
                      x="10"
                      y="17.8"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      B
                    </text>
                  </svg>
                ) : (
                  <svg
                    width={pinW}
                    height={pinH}
                    viewBox="0 0 20 24"
                    className="drop-shadow-[0_2px_5px_rgba(246,70,93,0.35)]"
                    aria-label="Sell"
                  >
                    <path
                      d="M4 1 L16 1 Q19 1 19 4 L19 15.5 Q19 18.5 16 18.5 L13.5 18.5 L10 23 L6.5 18.5 L4 18.5 Q1 18.5 1 15.5 L1 4 Q1 1 4 1 Z"
                      fill="#f6465d"
                    />
                    <text
                      x="10"
                      y="13.5"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      S
                    </text>
                  </svg>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      <div
        ref={containerRef}
        className="h-full w-full"
        data-testid="candlestick-chart"
        data-candle-count={candles.length}
      />

      {/* Infinite-scroll left history loading pill */}
      {isLoadingMoreHistory ? (
        <div
          data-testid="chart-loading-history"
          className="glass-panel pointer-events-none absolute left-3 top-12 z-20 inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200"
        >
          <Loader2 className="h-3 w-3 animate-spin text-sky-500" />
          <span>Загрузка истории…</span>
        </div>
      ) : null}

      {/* Exchange-style Jump-to-Latest Candle floating button (bottom-right) */}
      {showJumpToLatest ? (
        <button
          type="button"
          onClick={handleJumpToLatest}
          data-testid="chart-jump-latest-btn"
          title="Перейти к последней свече"
          aria-label="Перейти к последней свече"
          className="glass-panel absolute bottom-10 right-[76px] z-20 flex h-9 w-9 items-center justify-center rounded-full border text-slate-700 shadow-lg transition-transform hover:scale-105 hover:text-slate-950 active:scale-95 dark:text-slate-200 dark:hover:text-white"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}
