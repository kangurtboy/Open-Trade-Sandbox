# Product Requirements and Technical Specification

## 1. Product definition

Open Trade Sandbox is an automation-first algorithmic trading terminal and strategy sandbox. Users primarily configure and run strategies; manual buy/sell order entry is not the central interaction model.

## 2. Product modes

### Backtest
Runs a strategy over historical market data using a deterministic simulation model. User chooses market, symbol, interval, historical range, starting capital, fee schedule, funding assumptions (where relevant), slippage, and other supported execution assumptions. Results are visualized on the chart and in reports.

### Demo / Paper
Runs a strategy using current market data and a virtual account. It simulates order lifecycle, fills, balances, positions, fees, and (where applicable) funding. It should use the same strategy engine and canonical order/risk model as backtesting and future live mode.

### Live (future phase only)
Runs a strategy against a connected real exchange account. Requires separate security architecture, explicit user approval, risk limits, auditability, and staged release. Not part of MVP.

## 3. Functional requirements

### FR-01: PWA terminal
- Responsive desktop/mobile layout and installable PWA.
- Interactive chart with symbol and timeframe selection.
- Chart theme, colors, grid, scale, and display settings.
- Fullscreen chart/workspace mode.
- Basic drawing tools and indicators are planned; MVP may stage advanced tools.
- Watchlist and local preferences.

### FR-02: Market data
- Node backend retrieves public market data through provider adapters.
- Normalize OHLCV, timestamps, symbol metadata, and relevant market rules.
- Display data freshness and connection state.
- REST-first; add WebSocket for live updates when justified.
- Handle rate limits, outages, invalid data, and intermittent connectivity.

### FR-03: Strategy library (post-terminal MVP milestone)
- Provide built-in, documented algorithm templates and parameter presets.
- Initial candidate strategies: EMA crossover/trend-following, RSI-based strategy, MACD signal strategy, and grid strategy.
- Each strategy declares supported markets, intervals, parameters, required data, risk characteristics, and limitations.
- Presets are editable copies; users can restore defaults.
- No strategy is described as profitable or safe by default.

### FR-04: Strategy configuration and lifecycle
- User selects strategy, symbol, timeframe, parameters, capital, and risk constraints.
- Validate parameter ranges and incompatible combinations before start.
- Strategy lifecycle states: draft, validated, running, paused, stopping, stopped, error.
- Show active strategy, configuration snapshot, start time, and current status.
- Strategy must not silently continue with invalid/stale market data.
- User can pause/stop a strategy; safe shutdown behavior must be defined per order type.

### FR-05: Backtesting
- Select historical date/time range and data interval.
- Configure starting balance, fees, funding (where applicable), slippage, and execution assumptions.
- Use deterministic event processing and avoid look-ahead bias.
- Show trades, entries/exits, grid levels, equity curve, drawdown, and key performance metrics.
- Chart should allow visual inspection/replay of strategy actions over historical candles.
- Report data gaps and assumptions.

### FR-06: Demo / Paper account
- Virtual account with balance, equity, positions, open orders, closed trades, fees, and history.
- Simulate order states and partial fills only to the degree supported by the chosen execution model.
- Apply selected exchange's symbol precision, tick/lot sizes, minimum order values, fee schedule, and funding assumptions where available.
- Same strategy logic and risk checks as backtest; future live adapter should share the same canonical interfaces.
- Prominently label all simulated balances and orders as DEMO/PAPER.

### FR-07: Execution model and exchange parity
- Maintain a versioned execution model for each provider/product type.
- Model maker/taker fees, funding rates/intervals for derivatives, spread/slippage, precision, minimum sizes, and order constraints where applicable.
- Fetch exchange fee/funding metadata where public and available; otherwise require explicit user-configured assumptions and label them.
- Record the source and timestamp of each fee/funding/rule snapshot used by a backtest or paper session.
- Do not claim exact real-vs-demo parity. Explain unavoidable differences: latency, liquidity, order-book queue priority, partial fills, market impact, and exchange conditions.

### FR-08: Strategy development (later phase)
- Provide a documented strategy interface and versioned configuration.
- Support user-created strategies in a safe, constrained execution environment.
- Validate inputs, data requirements, and resource usage.
- Do not execute arbitrary user code inside the main API process without isolation and a security review.

### FR-09: Visual analysis
- Candlesticks and volume.
- Indicators and overlays.
- Drawing tools such as trend lines, horizontal/vertical lines, rectangles, and measurement tools.
- Strategy event markers: signal, entry, exit, stop, take-profit, grid level, order/fill.
- Backtest range highlighting and optional replay.
- Customizable chart colors and layout.
- Fullscreen chart mode.

## 4. MVP v0.1 scope

The first implementation milestone remains the **Terminal Foundation**:
- responsive PWA shell;
- chart and market/pair selection;
- timeframe controls;
- OHLCV and volume;
- chart theme/colors and core interactions;
- public market data via Node backend;
- watchlist/preferences;
- loading, offline, stale, and error states.

This milestone is a foundation for the strategy-driven product, not the completed product. It does not include strategy execution, backtesting, paper account, or live trading yet.

## 5. Non-functional requirements

- TypeScript strict mode.
- Clear boundaries between UI, strategy domain, execution model, provider adapters, persistence, and API.
- Deterministic, testable strategy and simulation logic.
- No secrets in browser/client bundle.
- Bounded CPU/memory/network usage.
- Resilient behavior on unstable networks.
- Accessibility and responsive layout.
- Reproducible backtest inputs and outputs.
- Audit trail for strategy configuration and execution events.
- Tests for data normalization, order lifecycle, fee/funding calculations, risk checks, and no-look-ahead behavior as those modules are introduced.

## 6. Long-term acceptance criteria

A full automation-first release must demonstrate:
1. Built-in strategies can be selected and configured without coding.
2. Strategy parameters are validated before execution.
3. Backtest can run over a selected historical range and render strategy actions on the chart.
4. Paper account simulates orders, balances, positions, fees, and applicable funding.
5. Same strategy definition and canonical order/risk interfaces are used across backtest and paper modes.
6. Fee/funding assumptions are explicit, versioned, and traceable.
7. Demo mode is clearly separated from real account mode.
8. Live trading, if ever approved, is disabled by default and protected by independent risk/security controls.

## 7. MVP exclusions

No real order execution, API-key entry, withdrawals, autonomous live trading, or AI-directed execution in v0.1.
