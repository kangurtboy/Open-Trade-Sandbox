import dns from 'node:dns';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runBacktest } from '../apps/server/dist/modules/backtesting/engine.js';
import { StrategyRegistry } from '../apps/server/dist/modules/strategy-catalog/registry.js';

dns.setDefaultResultOrder('ipv4first');

const REPORT_DIR = resolve(process.cwd(), 'qa-reports');
const REPORT_PATH = resolve(REPORT_DIR, 'pro-trading-report.json');

const BASE_FEES = {
  makerFeeBps: 2,
  takerFeeBps: 5,
  source: 'Binance Futures Public Base Tier (Audit)',
  isPublicBaseTier: true,
};

const SYMBOL_RULES = {
  tickSize: 0.1,
  stepSize: 0.001,
  minQty: 0.001,
  minNotional: 5,
};

const BASE_EXECUTION = {
  initialCapital: 100,
  positionSizePct: 50,
  leverage: 5,
  slippageBps: 2,
  executionDelayCandles: 0,
  useExchangeFunding: false,
  riskLimits: {
    maxLeverage: 20,
    maxPositionSizePct: 100,
    maxDrawdownPct: 50,
  },
};

function generateRegimeCandles(regime, count = 300) {
  const start = 1_700_000_000;
  const step = 3600; // 1h
  const candles = [];
  let price = 50_000;

  for (let i = 0; i < count; i++) {
    let time = start + i * step;
    if (regime === 'flat-and-gaps' && i > 60) {
      time += step * 4; // 4-candle gap
    }

    const open = price;
    let close = price;
    let high = price * 1.003;
    let low = price * 0.997;

    if (regime === 'trend-up') {
      const wave = Math.sin(i / 9) * 350;
      close = Math.max(1000, open + 95 + wave * 0.25);
      high = Math.max(open, close) * 1.006;
      low = Math.min(open, close) * 0.994;
    } else if (regime === 'trend-down') {
      const wave = Math.cos(i / 8) * 300;
      close = Math.max(5000, open - 85 + wave * 0.25);
      high = Math.max(open, close) * 1.006;
      low = Math.min(open, close) * 0.994;
    } else if (regime === 'sideways-chop') {
      const target = 50_000 + Math.sin(i / 4) * 1_600 + Math.cos(i / 11) * 700;
      close = target;
      high = Math.max(open, close) + 280;
      low = Math.min(open, close) - 280;
    } else if (regime === 'flash-crash-wick') {
      close = open + Math.sin(i / 7) * 450 + 35;
      high = Math.max(open, close) * 1.006;
      low = Math.min(open, close) * 0.994;
      if (i === Math.floor(count * 0.6)) {
        // Sudden -25% flash crash wick that recovers by close
        low = open * 0.75;
        high = open * 1.02;
        close = open * 0.99;
      }
    } else if (regime === 'flat-and-gaps') {
      close = i >= 20 && i <= 55 ? open : open + Math.sin(i / 5) * 180;
      high = Math.max(open, close);
      low = Math.min(open, close);
    }

    candles.push({
      time,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 100 + (i % 7) * 25,
    });
    price = close;
  }
  return candles;
}

function getDefaultParams(strategy) {
  return Object.fromEntries(strategy.meta.paramsSchema.map((p) => [p.key, p.defaultValue]));
}

async function probeExchangeLatency(name, url, extractServerTimeMs) {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const rttMs = Number((performance.now() - startedAt).toFixed(1));
    if (!res.ok) return { name, reachable: false, rttMs, error: `HTTP ${res.status}` };
    const json = await res.json();
    const serverTimeMs = extractServerTimeMs(json);
    const localMs = Date.now();
    const clockSkewMs = serverTimeMs ? Math.round(serverTimeMs - localMs) : null;
    return {
      name,
      reachable: true,
      rttMs,
      clockSkewMs,
      skewWarning: clockSkewMs !== null && Math.abs(clockSkewMs) > 1000,
    };
  } catch (err) {
    return {
      name,
      reachable: false,
      rttMs: Number((performance.now() - startedAt).toFixed(1)),
      error: err instanceof Error ? err.message : 'Timeout/Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

function auditStrategy(strategy, regimes) {
  const defaults = getDefaultParams(strategy);
  const issues = [];

  // Q1: Determinism & Prefix Invariance (Zero Look-Ahead)
  const sampleCandles = regimes['trend-up'];
  const eval1 = strategy.evaluate(sampleCandles, defaults);
  const eval2 = strategy.evaluate(sampleCandles, defaults);
  const deterministic = JSON.stringify(eval1.intents) === JSON.stringify(eval2.intents);
  if (!deterministic) issues.push('CRITICAL: Non-deterministic intent emission');

  const cutoffIdx = 180;
  const prefixCandles = sampleCandles.slice(0, cutoffIdx);
  const cutoffTime = prefixCandles[prefixCandles.length - 1].time;
  const evalPrefix = strategy.evaluate(prefixCandles, defaults);
  const fullUpToCutoff = eval1.intents.filter((i) => i.candleTime <= cutoffTime);
  const zeroLookAhead = JSON.stringify(evalPrefix.intents) === JSON.stringify(fullUpToCutoff);
  if (!zeroLookAhead) issues.push('CRITICAL: Prefix-invariance failed (potential look-ahead bias)');

  // Q4: 5 Synthetic Market Regimes
  const regimeResults = {};
  let hasNaN = false;
  for (const [regimeName, candles] of Object.entries(regimes)) {
    const exec =
      regimeName === 'flash-crash-wick'
        ? { ...BASE_EXECUTION, leverage: 10, riskLimits: { ...BASE_EXECUTION.riskLimits, maxDrawdownPct: 100 } }
        : BASE_EXECUTION;

    const bt = runBacktest({
      strategy,
      params: defaults,
      market: 'binance-futures',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      candles,
      fundingHistory: [],
      fundingSource: 'Synthetic 0%',
      fees: BASE_FEES,
      symbolRules: SYMBOL_RULES,
      execution: exec,
    });

    if (
      !Number.isFinite(bt.metrics.finalEquity) ||
      !Number.isFinite(bt.metrics.netPnl) ||
      !Number.isFinite(bt.metrics.maxDrawdownPct)
    ) {
      hasNaN = true;
      issues.push(`CRITICAL: NaN/Infinity metric in regime ${regimeName}`);
    }

    regimeResults[regimeName] = {
      netPnlPct: bt.metrics.netPnlPct,
      buyAndHoldPct: bt.metrics.buyAndHoldReturnPct,
      maxDrawdownPct: bt.metrics.maxDrawdownPct,
      trades: bt.metrics.totalTrades,
      winRatePct: bt.metrics.winRatePct,
      sharpe: bt.metrics.sharpeRatio,
      expectancy: bt.metrics.expectancy,
      liquidations: bt.metrics.liquidationsCount,
      dataGaps: bt.dataGaps.length,
    };
  }

  // Q2: Latency & Slippage Stress Matrix (on trend-up + sideways-chop composite)
  const compositeCandles = [...regimes['trend-up'], ...regimes['sideways-chop']].map((c, idx) => ({
    ...c,
    time: 1_700_000_000 + idx * 3600,
  }));

  const stressMatrix = [];
  for (const delay of [0, 1, 2]) {
    for (const slip of [2, 5, 10]) {
      const bt = runBacktest({
        strategy,
        params: defaults,
        market: 'binance-futures',
        symbol: 'BTCUSDT',
        timeframe: '1h',
        candles: compositeCandles,
        fundingHistory: [],
        fundingSource: 'Synthetic 0%',
        fees: BASE_FEES,
        symbolRules: SYMBOL_RULES,
        execution: {
          ...BASE_EXECUTION,
          slippageBps: slip,
          executionDelayCandles: delay,
        },
      });
      stressMatrix.push({
        delayCandles: delay,
        slippageBps: slip,
        netPnlPct: bt.metrics.netPnlPct,
        maxDrawdownPct: bt.metrics.maxDrawdownPct,
        totalFees: bt.metrics.totalFees,
        trades: bt.metrics.totalTrades,
      });
    }
  }

  // Q3: Walk-Forward In-Sample (70%) vs Out-of-Sample (30%)
  const splitIdx = Math.floor(compositeCandles.length * 0.7);
  const isBt = runBacktest({
    strategy,
    params: defaults,
    market: 'binance-futures',
    symbol: 'BTCUSDT',
    timeframe: '1h',
    candles: compositeCandles.slice(0, splitIdx),
    fundingHistory: [],
    fundingSource: 'Synthetic 0%',
    fees: BASE_FEES,
    symbolRules: SYMBOL_RULES,
    execution: BASE_EXECUTION,
  });
  const oosBt = runBacktest({
    strategy,
    params: defaults,
    market: 'binance-futures',
    symbol: 'BTCUSDT',
    timeframe: '1h',
    candles: compositeCandles.slice(splitIdx),
    fundingHistory: [],
    fundingSource: 'Synthetic 0%',
    fees: BASE_FEES,
    symbolRules: SYMBOL_RULES,
    execution: BASE_EXECUTION,
  });

  // Q3b: +-10% Parameter Perturbation on first numeric parameter
  const numericParam = strategy.meta.paramsSchema.find((p) => p.type === 'number');
  const perturbation = [];
  if (numericParam) {
    const baseVal = Number(defaults[numericParam.key]);
    for (const mult of [0.9, 1.0, 1.1]) {
      const candidateVal = Math.max(
        numericParam.min ?? 1,
        Math.min(numericParam.max ?? 1000, Math.round(baseVal * mult)),
      );
      const candidateParams = { ...defaults, [numericParam.key]: candidateVal };
      const valid = strategy.validateParams(candidateParams);
      if (valid.valid && valid.normalizedParams) {
        const bt = runBacktest({
          strategy,
          params: valid.normalizedParams,
          market: 'binance-futures',
          symbol: 'BTCUSDT',
          timeframe: '1h',
          candles: compositeCandles,
          fundingHistory: [],
          fundingSource: 'Synthetic 0%',
          fees: BASE_FEES,
          symbolRules: SYMBOL_RULES,
          execution: BASE_EXECUTION,
        });
        perturbation.push({
          param: numericParam.key,
          value: candidateVal,
          netPnlPct: bt.metrics.netPnlPct,
          trades: bt.metrics.totalTrades,
        });
      }
    }
  }

  // Disposition logic
  let disposition = 'PASS_DEMO_CANDIDATE';
  if (!deterministic || !zeroLookAhead || hasNaN) {
    disposition = 'INVALID_BACKTEST';
  } else if (isBt.metrics.netPnlPct > 10 && oosBt.metrics.netPnlPct < -15) {
    disposition = 'HIGH_OVERFIT_RISK';
    issues.push(`Walk-Forward degradation: IS=${isBt.metrics.netPnlPct}% -> OOS=${oosBt.metrics.netPnlPct}%`);
  } else if (stressMatrix[0].netPnlPct < 0 && oosBt.metrics.netPnlPct < 0) {
    disposition = 'NEEDS_TUNING';
  }

  return {
    strategyId: strategy.meta.id,
    strategyName: strategy.meta.name,
    disposition,
    deterministic,
    zeroLookAhead,
    issues,
    walkForward: {
      inSampleNetPnlPct: isBt.metrics.netPnlPct,
      outOfSampleNetPnlPct: oosBt.metrics.netPnlPct,
      inSampleTrades: isBt.metrics.totalTrades,
      outOfSampleTrades: oosBt.metrics.totalTrades,
    },
    perturbation,
    regimes: regimeResults,
    stressMatrix,
  };
}

async function main() {
  await mkdir(REPORT_DIR, { recursive: true });
  const registry = new StrategyRegistry();

  const regimes = {
    'trend-up': generateRegimeCandles('trend-up', 300),
    'trend-down': generateRegimeCandles('trend-down', 300),
    'sideways-chop': generateRegimeCandles('sideways-chop', 300),
    'flash-crash-wick': generateRegimeCandles('flash-crash-wick', 200),
    'flat-and-gaps': generateRegimeCandles('flat-and-gaps', 150),
  };

  const strategies = registry.listMeta().map((m) => registry.get(m.id));
  const strategyReports = strategies.map((s) => auditStrategy(s, regimes));

  const [binanceProbe, bybitProbe] = await Promise.all([
    probeExchangeLatency('Binance Futures', 'https://fapi.binance.com/fapi/v1/time', (j) => j.serverTime),
    probeExchangeLatency(
      'Bybit Futures',
      'https://api.bybit.com/v5/market/time',
      (j) => (j.result?.timeSecond ? Number(j.result.timeSecond) * 1000 : null),
    ),
  ]);

  const invalidCount = strategyReports.filter((r) => r.disposition === 'INVALID_BACKTEST').length;
  const report = {
    timestamp: new Date().toISOString(),
    summary: {
      totalStrategiesAudited: strategyReports.length,
      invalidBacktests: invalidCount,
      passDemoCandidates: strategyReports.filter((r) => r.disposition === 'PASS_DEMO_CANDIDATE').length,
      needsTuning: strategyReports.filter((r) => r.disposition === 'NEEDS_TUNING').length,
      highOverfitRisk: strategyReports.filter((r) => r.disposition === 'HIGH_OVERFIT_RISK').length,
    },
    exchangeProbes: [binanceProbe, bybitProbe],
    strategies: strategyReports,
  };

  await writeFile(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n=== PRO TRADING AUDIT REPORT (${REPORT_PATH}) ===`);
  for (const r of strategyReports) {
    const base = r.stressMatrix[0];
    const delay2 = r.stressMatrix.find((x) => x.delayCandles === 2 && x.slippageBps === 10);
    console.log(
      `  [${r.disposition}] ${r.strategyName}: lookAhead=${r.zeroLookAhead ? 'OK' : 'FAIL'}, det=${r.deterministic ? 'OK' : 'FAIL'}, base=${base.netPnlPct}% (${base.trades}t), stress(d2/10bps)=${delay2?.netPnlPct}%, IS/OOS=${r.walkForward.inSampleNetPnlPct}%/${r.walkForward.outOfSampleNetPnlPct}%, flashLiq=${r.regimes['flash-crash-wick'].liquidations}`,
    );
    for (const iss of r.issues) {
      console.log(`     -> ${iss}`);
    }
  }
  console.log('\nExchange Latency & Clock Skew:');
  for (const p of [binanceProbe, bybitProbe]) {
    console.log(
      `  ${p.name}: ${p.reachable ? `RTT=${p.rttMs}ms, skew=${p.clockSkewMs}ms${p.skewWarning ? ' [WARN]' : ''}` : `UNREACHABLE (${p.error})`}`,
    );
  }

  if (invalidCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
