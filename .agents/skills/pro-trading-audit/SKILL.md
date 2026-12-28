---
name: pro-trading-audit
description: >-
  Conduct a professional quantitative trading audit of strategies, backtesting
  engines, and execution realism: latency degradation, slippage/fee sensitivity,
  walk-forward In-Sample/Out-of-Sample overfitting checks, ±10% parameter
  perturbation, synthetic market regimes, intrabar liquidation checks, and
  live exchange RTT / clock-skew probing.
---

# Professional Trading & Execution Audit Skill (`pro-trading-audit`)

Use this skill whenever auditing algorithmic strategies, backtesting results, or execution fidelity from a professional trading desk perspective.

## When to Use
- Before promoting a strategy from research/backtest to DEMO Paper Trading or autonomous 24/7 execution.
- After modifying `runBacktest`, `PaperTradingEngine`, or any built-in/custom strategy.
- When evaluating whether a backtest's reported PnL is robust or an artifact of curve-fitting, zero-latency assumptions, or ignored intrabar liquidation wicks.

## Mandatory Audit Blocks (Q1–Q6)

### Q1. Chronology & Look-Ahead Invariance
- Signals generated on candle `i` close MUST execute no earlier than candle `i + 1` open (`next-candle-open`).
- Verify **prefix-invariance**: `evaluate(candles.slice(0, k))` must emit byte-identical intents up to `candles[k-1].time` as `evaluate(candles)`.

### Q2. Execution Latency & Slippage Stress Matrix
- Re-run every strategy with `executionDelayCandles` set to `0`, `1`, and `2` candles.
- Re-run every strategy with slippage multiplied (`2 bps`, `5 bps`, `10 bps`).
- Compute **Cost Drag Ratio**: `(totalFees + max(0, totalFunding)) / max(grossPnl, 1e-6)`.
- Flag any strategy whose positive Net PnL collapses into deep loss under `+1` candle delay or `5 bps` slippage.

### Q3. Walk-Forward (In-Sample / Out-of-Sample) & ±10% Perturbation
- Split historical series `70%` In-Sample (IS) / `30%` Out-of-Sample (OOS).
- Compare Net PnL %, Profit Factor, and Max Drawdown between IS and OOS.
- Perturb each numeric strategy parameter by `±10%`: if small perturbations flip a profitable strategy into severe loss, flag **HIGH_OVERFIT_RISK**.

### Q4. Synthetic Market Regime Stress Suite
Every strategy MUST be tested on 5 deterministic synthetic regimes:
1. `trend-up` — sustained directional uptrend with pullbacks.
2. `trend-down` — sustained directional downtrend.
3. `sideways-chop` — oscillating range with false breakouts (tests whipsaw/fee bleed).
4. `flash-crash-wick` — sudden `-25%` intrabar wick recovery (tests **intrabar liquidation** and Risk Manager drawdown halt).
5. `flat-and-gaps` — zero-volatility segments + missing candle timestamp gaps (tests NaN/div-by-zero resilience).

### Q5. Intrabar Margin & Liquidation Integrity
- For leveraged positions (`leverage > 1`), verify that intrabar `candle.low` (for LONG) or `candle.high` (for SHORT) crossing isolated liquidation price triggers forced liquidation even if `candle.close` recovers.
- Verify `cashBalance` never turns silently corrupt and `liquidationsCount` is reported explicitly.

### Q6. Live Exchange Latency & Clock Skew Probe
- Measure round-trip time (RTT) to Binance Futures and Bybit Futures public endpoints.
- Measure clock skew (`|exchangeServerTime - localTime|`) — warn if skew exceeds `1000ms` (causes signed API `recvWindow` rejections and candle-close drift).

## Required Audit Dispositions
Every audited strategy MUST receive one of the following explicit verdicts:
- `PASS_DEMO_CANDIDATE` — passes chronology, regime stability, latency/slippage stress, and acceptable drawdown.
- `NEEDS_TUNING` — structurally valid and deterministic, but high fee drag, negative expectancy, or weak OOS performance under default parameters.
- `HIGH_OVERFIT_RISK` — sharp IS→OOS collapse or fragile under ±10% parameter perturbation.
- `INVALID_BACKTEST` — look-ahead bias, non-determinism, NaN corruption, or unhandled liquidation/risk bypass.

## Automated Execution Command
Run the automated stress-audit harness:
```bash
npm run qa:pro
```
Inspect `qa-reports/pro-trading-report.json` and remediate any `INVALID_BACKTEST` findings immediately.
