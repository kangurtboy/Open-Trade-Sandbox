# Strategy Engine — Future Module Specification

## Purpose
Run deterministic algorithms against normalized market events and emit strategy intents. Strategies do not place exchange orders directly.

## Built-in strategy candidates
- EMA crossover / trend following.
- RSI threshold or mean-reversion strategy.
- MACD signal strategy.
- Grid strategy.
- Additional strategies only after their behavior, risk, and configuration are documented.

These are implementation candidates, not recommendations or claims of profitability.

## Strategy definition
Each strategy must provide:
- unique ID, semantic version, name, description;
- supported market types and intervals;
- parameter schema, defaults, validation, and constraints;
- required data inputs;
- deterministic event/candle handler;
- serializable state if needed;
- emitted signal/intent types;
- documented limitations and risk characteristics.

## Lifecycle
`draft -> validated -> running -> paused -> stopping -> stopped`
An `error` state is available from any active state.

## Separation of concerns
Strategy produces an intent. The execution layer validates it against risk rules, converts it to a canonical order, and routes it to the selected simulator or (future) live adapter.

## Reproducibility
Persist strategy ID/version, full parameter snapshot, market, interval, data range, execution-model version, fee/funding snapshot, and run timestamps with every backtest/paper session.

## Safety
- No direct network access from strategy code.
- No direct access to exchange credentials.
- Custom code must be isolated and resource-limited before being enabled.
- Validate all strategy outputs before execution.
- A strategy error must not bypass risk controls.
