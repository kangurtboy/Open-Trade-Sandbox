---
name: strategy-logic-verification
description: >-
  Verify algorithmic trading strategies, backtesting engines, paper trading
  simulators, and risk managers for determinism, zero look-ahead bias, accurate
  fee/funding/slippage/precision accounting, and edge-case resilience.
---

# Strategy & Trading Logic Verification Skill

Use this skill whenever implementing, modifying, or auditing any strategy, indicator, backtest engine, execution simulator, or risk manager (Phase 2–4+).

## Mandatory Verification Invariants

### 1. Zero Look-Ahead Bias
- At candle index `i`, a strategy may ONLY read candles `0..i` (and only closed candle fields if configured on close).
- Signals generated on candle `i` close MUST NOT execute at candle `i`'s open/high/low; execution must occur at candle `i+1` open (or an explicitly documented intrabar model).
- Write a dedicated **prefix-invariance test**: running the strategy on `candles.slice(0, k)` must produce identical intents for index `0..k-1` as running on the full `candles` array.

### 2. Determinism & Reproducibility
- Running a strategy or backtest twice with identical candles, parameters, and execution model snapshot MUST produce byte-identical intents, fills, equity curve, and metrics.
- Ban `Math.random()` and wall-clock `Date.now()` inside deterministic strategy/backtest loops.

### 3. Realistic Execution Math
Every backtest and paper-trading test suite MUST verify:
- **Maker/Taker fees** are explicitly deducted from PnL (never silently `0` unless explicitly configured and labeled as an assumption).
- **Funding payments** for linear perpetuals are applied at funding intervals based on position size and funding rate.
- **Tick size / Step size / Min qty / Min notional** rounding and rejection rules match `SymbolInfo`.
- **Slippage & spread** move fill prices adversely (worse for buys and sells).

### 4. Risk Manager Enforcement
- Test that oversized orders, excessive leverage, daily loss limit breaches, or stale market data are **blocked** by the Risk Manager regardless of strategy intent.
- Verify strategies only emit intents and never hold exchange credentials or invoke network calls.

### 5. Edge Cases
Always include unit tests for:
- Empty candle arrays and insufficient warmup history.
- Timestamp gaps and duplicate candles.
- Flat price series (`open === high === low === close`, zero volatility).
- Extreme price spikes / sudden drawdowns (stop-loss & liquidation checks).
- State serialization/deserialization round-trip without losing open position tracking.
