# Roadmap

## Phase 0 — Foundation
- [x] Approve project name, PWA, MIT, Node backend.
- [x] Clarify automation-first product identity.
- [x] Define terminal, strategy, backtest, paper, and future live modes.
- [x] Define simulation-parity principles and limitations.
- [ ] Create GitHub repository and finalize MIT copyright details.
- [ ] Select first market-data provider.

## Phase 1 — Terminal Foundation v0.1
- [ ] React/TypeScript/Vite PWA shell.
- [ ] Node.js API scaffold and health endpoint.
- [ ] One public market-data provider adapter.
- [ ] Normalized OHLCV and symbol metadata.
- [ ] Pair and timeframe selector.
- [ ] Candlestick chart and volume.
- [ ] Chart settings: colors/theme, grid, scale, fullscreen.
- [ ] Basic drawing tools and chart interactions (stage according to effort).
- [ ] Watchlist and local preferences.
- [ ] Loading, offline, stale, timeout, and error states.
- [ ] CI, tests, setup docs, v0.1 acceptance review.

## Phase 2 — Strategy Library and Strategy Lab
- [ ] Define deterministic strategy interface and configuration schema.
- [ ] Strategy catalog with documentation and risk notes.
- [ ] Initial built-ins: EMA crossover, RSI-based, MACD-based, grid.
- [ ] Presets and editable parameter sets.
- [ ] Validate parameter ranges and market/timeframe compatibility.
- [ ] Strategy lifecycle UI: configure, validate, start, pause, stop.
- [ ] Strategy event markers on chart.
- [ ] Safe custom-strategy development approach and isolation review.

## Phase 3 — Backtesting Engine
- [ ] Historical candle/data retrieval and gap handling.
- [ ] Deterministic event-driven simulation.
- [ ] Same strategy interface as paper mode.
- [ ] Configurable starting capital, maker/taker fees, funding, spread/slippage.
- [ ] Precision, lot/tick size, minimum order rules.
- [ ] Avoid look-ahead bias and document candle execution assumptions.
- [ ] Trades, equity curve, drawdown, fees, performance report.
- [ ] Chart overlays and historical playback/replay.
- [ ] Reproducibility: store strategy version, parameters, data range, and execution-model snapshot.

## Phase 4 — Demo / Paper Trading
- [ ] Virtual account ledger, balances, positions, and order history.
- [ ] Simulated order lifecycle and fills.
- [ ] Run built-in and custom strategies on live market data.
- [ ] Reuse strategy contracts and canonical order/risk model from backtesting.
- [ ] Apply exchange-specific fee/rule/funding snapshots where available.
- [ ] Pause/stop and safe shutdown behavior.
- [ ] Clearly distinguish simulated from real account values.
- [ ] Explain differences from real execution.

## Phase 5 — Advanced terminal and research
- [ ] More indicators and drawing tools.
- [ ] Multi-chart layouts and templates.
- [ ] Strategy comparison and parameter sweeps.
- [ ] Alerts and notifications.
- [ ] Export/import strategy configurations and reports.

## Phase 6 — AI research assistant (optional)
- [ ] Provider-agnostic model interface.
- [ ] Strategy explanation and code/config drafting.
- [ ] Backtest report interpretation with uncertainty.
- [ ] Human approval before any strategy change.
- [ ] AI is not in the deterministic execution loop.

## Phase 7 — Exchange account connectivity and live algorithms (separate approval)
- [ ] Threat model and security review.
- [ ] Read-only account connection first.
- [ ] Protected server-side secret storage.
- [ ] Account-specific fee tiers and permissions.
- [ ] Live execution adapter with idempotency and reconciliation.
- [ ] Hard risk limits, kill switch, audit log, explicit confirmation.
- [ ] Extensive paper-vs-live validation.
- [ ] Persistent server-side/agent runtime independent of browser lifecycle.

Live trading is not automatically authorized by this roadmap. It requires a separate product and security approval.
