# Project Vision

## Product identity

Open Trade Sandbox is an **automation-first algorithmic trading terminal and strategy laboratory**. It is not primarily a manual trading terminal with buy/sell buttons. The central user action is selecting, configuring, testing, and running an algorithm.

## Core experience

A user chooses:
- market and trading pair;
- strategy or algorithm (built-in preset or custom);
- timeframe and strategy parameters;
- capital, risk limits, and execution assumptions;
- operating mode: backtest, demo/paper, or future live mode.

The platform then executes the strategy lifecycle automatically, displays its decisions and simulated/real orders, and visualizes entries, exits, positions, grid levels, and performance on the chart.

## Vision

Create a flexible sandbox where users can:
- use popular built-in algorithms without writing code;
- adjust presets and test parameter combinations;
- create, modify, and validate their own strategies;
- backtest strategies over selected historical ranges;
- run strategies on a demo account;
- later connect real exchange accounts and run approved algorithms;
- understand every action through chart overlays, event history, and performance metrics.

## Product principles

1. **Automation-first:** strategy configuration and execution are the primary workflow.
2. **One strategy definition:** the same strategy logic should be reusable across backtest and paper modes, and designed for future live mode.
3. **Execution-model parity:** fees, funding, precision, minimum sizes, order behavior, and risk rules should be shared/configured consistently across modes.
4. **Honest simulation:** never claim paper fills are identical to live fills. Real liquidity, latency, queue position, partial fills, and market impact can differ.
5. **Visual explainability:** every strategy signal and simulated order should be inspectable on the chart and in an event log.
6. **Sandbox freedom:** support presets and user-created algorithms with clear validation and isolation.
7. **Lightweight core, expandable architecture:** avoid premature infrastructure.
8. **Safety by default:** backtest and paper before live execution; risk limits are mandatory in any future live mode.
9. **Provider independence:** isolate exchange-specific APIs and market rules.
10. **AI is optional:** AI may assist strategy research or authoring, but execution must be deterministic, testable, and independent of an AI provider.

## Main product areas

- **Terminal:** interactive chart, market selection, indicators, drawing tools, layouts, visual settings.
- **Strategy Library:** built-in algorithms, presets, descriptions, parameters, supported markets/modes.
- **Strategy Lab:** create, edit, validate, version, and test custom strategies.
- **Backtesting:** select historical range, starting capital, fees, funding, slippage, and run simulation with chart playback and metrics.
- **Demo/Paper Trading:** run algorithms against live market data using virtual balance and exchange-like rules.
- **Exchange Connections:** future authenticated account connection and real execution.
- **AI Assistant:** optional research and strategy-development support.

## Backtest / demo / live parity

The goal is to use the same strategy engine, canonical order model, risk checks, and configurable market rules across modes. Backtest and demo should use the same fee schedule and funding assumptions as the selected exchange/product where data is available.

However, exact equivalence with a real account is impossible to guarantee: live execution is affected by latency, liquidity, spread, order-book queue position, partial fills, market impact, exchange outages, and changing fees/funding. The platform must show which assumptions are simulated and which values are fetched from the exchange.

## Non-goals for the first release

- Manual order entry as the main workflow.
- Real order execution, withdrawals, or authenticated account access.
- AI-controlled autonomous live trading.
- Guaranteed profitability or guaranteed match between simulated and real fills.
- Multi-user cloud accounts, social feeds, or a paid signals marketplace.

## Success criteria

The long-term product succeeds when a user can select a documented strategy, configure it, backtest it over a chosen range, inspect its actions visually, run it on a demo account with exchange-specific fee/rule settings, and later move it to a connected real account only through explicit, protected steps.
