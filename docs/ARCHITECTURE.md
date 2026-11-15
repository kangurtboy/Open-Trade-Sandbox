# Architecture

## 1. Architectural style

Use a modular monolith: one PWA frontend and one Node.js backend, with explicit internal domain modules. Do not start with microservices, a database cluster, or orchestration.

The architecture must support a later algorithmic execution lifecycle without forcing the MVP to implement all of it immediately.

## 2. High-level architecture

```text
PWA / Browser
  ├── Terminal UI and chart
  ├── Strategy Library / Strategy Lab (later)
  ├── Backtest UI (later)
  ├── Demo Account UI (later)
  └── Local preferences / bounded cache
           |
           | REST / WebSocket
           v
Node.js Backend (modular monolith)
  ├── Market Data Service
  │    └── Provider Adapters
  ├── Strategy Catalog and Validation (later)
  ├── Strategy Runtime / Scheduler (later)
  ├── Backtest Engine (later)
  ├── Paper Execution Simulator (later)
  ├── Risk Manager (later; mandatory before live)
  ├── Exchange Execution Adapters (future live phase)
  └── Audit / Event History
```

## 3. Target repository structure

```text
apps/
  web/
    src/
      app/
      features/
        terminal/
        watchlist/
        strategies/          # Add in strategy milestone
        backtesting/         # Add in backtest milestone
        paper-trading/       # Add in paper milestone
      components/
      services/api/
      storage/
      styles/
  server/
    src/
      app/
      modules/
        market-data/
        strategy-catalog/    # Later
        strategy-runtime/    # Later
        backtesting/         # Later
        paper-execution/     # Later
        risk/                # Later
        audit/               # Later
      providers/
        market-data/
        execution/           # Future live phase
      shared/
      config/
packages/
  shared/                     # Only when real shared contracts justify it
docs/
```

Do not create empty future modules in the first scaffold. Introduce them when the relevant milestone begins.

## 4. Core domain boundaries

### Market Data
Fetches, validates, normalizes, caches, and distributes public candles, ticker data, symbol metadata, and market rules.

### Strategy
A deterministic algorithm that consumes normalized market events/candles and its validated configuration, then emits strategy intents/signals. It must not directly call an exchange API.

### Execution
Converts strategy intents into canonical order requests, applies risk checks, tracks order lifecycle, and delegates to an execution adapter. Backtest and paper use simulation adapters; future live mode uses a protected exchange adapter.

### Backtesting
Feeds historical market events to the same strategy interface and a deterministic simulation execution model. It records trades, fees, funding, equity, drawdown, and event markers.

### Paper Account
Uses live market data with a virtual account and simulated execution. It shares strategy contracts, canonical order types, fee/rule configuration, and risk checks with the backtest path where appropriate.

### Risk
Validates maximum position size, exposure, order size, loss limits, and strategy-level constraints. Risk controls are mandatory before any future live trading.

## 5. Strategy engine contract (conceptual)

A strategy should be a deterministic module with:
- stable strategy ID and version;
- validated parameter schema and defaults;
- declared market/timeframe/data requirements;
- initialization with a configuration snapshot;
- event/candle input;
- emitted signals/intents;
- serializable state where required;
- explicit lifecycle and error handling.

Strategies must not directly submit exchange orders. They emit intents; the execution/risk layer decides whether and how an order is simulated or, in a future phase, routed.

## 6. Unified mode architecture

Backtest, paper, and future live mode should share:
- strategy interface and strategy versions;
- canonical order/position/account models;
- risk validation rules;
- fee/funding/rule metadata model;
- event vocabulary and audit format.

They differ in market-data source and execution adapter:
- Backtest: historical data + deterministic simulated fills.
- Paper: current market data + virtual account + simulated fills.
- Live: exchange data/account + real exchange execution adapter (future only).

This shared design reduces logic drift but does not make simulated fills identical to live fills.

## 7. Execution realism and fee model

The execution model must be explicit and versioned. Depending on market/product:
- maker/taker trading fees;
- funding rate and funding interval for perpetual derivatives;
- spread and configurable slippage;
- tick size, lot size, quantity precision, and minimum order value;
- order type constraints and reduce-only behavior where relevant;
- partial-fill assumptions and latency assumptions.

Fee/funding sources:
1. Prefer exchange-provided public fee/funding metadata where available.
2. If account-specific fee tiers are needed, those are future authenticated data and must be handled securely.
3. If data is unavailable, allow explicit user configuration and label it as an assumption.

Every backtest and paper session stores a snapshot of relevant parameters and metadata timestamps so results can be reproduced.

**Important:** Demo cannot perfectly reproduce real fills. Live liquidity, latency, spread changes, queue priority, partial fills, market impact, outages, and account-specific fee tiers can differ. The UI must communicate this honestly.

## 8. Visual event model

The chart should eventually render a common event stream:
- strategy signal;
- order submitted;
- order accepted/rejected;
- partial fill/fill;
- position opened/changed/closed;
- stop-loss/take-profit event;
- grid level created/filled;
- fee/funding charge;
- strategy paused/stopped/error.

Backtest playback and paper-session history should use the same event vocabulary where possible.

## 9. API design

Initial v0.1:
- `GET /api/v1/health`
- `GET /api/v1/markets`
- `GET /api/v1/symbols`
- `GET /api/v1/candles`

Later APIs (not implemented in v0.1) may include:
- strategy catalog/config validation;
- backtest create/status/result/events;
- paper account/session/strategy lifecycle;
- risk and audit history.

No live order endpoints in MVP.

## 10. State and persistence

MVP:
- LocalStorage: theme, chart preferences, selected symbol/timeframe.
- IndexedDB: bounded candle cache and watchlist if structured persistence is needed.
- No SQL database required.

Later:
- Persist strategy definitions/config versions and backtest reports.
- Persist paper account ledger/events reliably.
- Choose a database only when durability, concurrent sessions, or server-side execution require it. Do not decide prematurely.

## 11. PWA and background execution

A PWA cannot guarantee strategy execution after its browser process is closed or suspended. Therefore:
- MVP is a chart/market-data client.
- Future persistent paper/live strategy runtime must run in a server-side or dedicated local agent process.
- Never imply that a browser tab is a reliable always-on trading engine.

## 12. Security boundaries

- No API secrets in frontend.
- Future exchange credentials are stored only in a protected backend/agent secret store.
- Strategy code must be sandboxed; arbitrary user code must not execute inside the main API process.
- Live execution requires separate threat modeling, least-privilege API keys, explicit consent, limits, audit, and kill switch.
