# Open Trade Sandbox

**An automation-first, open-source trading and strategy research platform.**

Open Trade Sandbox is designed around algorithmic trading rather than manual order entry. A user selects a strategy or algorithm, configures its parameters and market, chooses backtest or demo mode, and starts it. The platform runs the strategy, manages simulated or connected-exchange orders, and visualizes decisions and results on the chart.

The platform is also a sandbox for experimenting with, developing, modifying, and validating custom strategies.

> Status: Project foundation. The application has not yet been implemented. The first milestone is the terminal and market-data foundation; automated strategy execution, backtesting, and paper trading follow as staged milestones.

## Product identity

The core workflow is:

1. Choose a market and trading pair.
2. Choose a built-in strategy, preset, or custom strategy.
3. Configure timeframe, parameters, capital, and risk limits.
4. Run a historical backtest, demo/paper session, or (in a later separately approved phase) connected live session.
5. Watch strategy decisions, entries, exits, orders, positions, fees, and performance visualized on the chart and in the activity panel.

Manual buy/sell controls are not the primary product workflow. The chart is an analysis and strategy-visualization workspace, not merely a manual trading screen.

## Project principles

- **Automation-first:** strategies and algorithms are the main way users interact with the market.
- **One strategy lifecycle:** keep strategy logic consistent across backtest, paper, and future live modes.
- **Execution realism:** fees, funding, slippage, precision, minimum order sizes, and order rules must be modeled explicitly.
- **Visual explainability:** show why a strategy acted, where it entered/exited, and how results were produced.
- **Sandbox by design:** users can experiment with presets and build/test their own algorithms.
- **Lightweight core, expandable architecture.**
- **Safety by default:** backtest and paper trading precede live execution.
- **Provider independence:** exchange-specific behavior is isolated behind adapters.
- **Local-first where practical:** preferences and research artifacts can be stored locally.
- **AI is optional:** AI may help users research or author strategies later, but deterministic strategy execution must not depend on an AI model.

## Planned product areas

- Terminal and interactive chart.
- Strategy library and parameter editor.
- Backtesting engine with chart replay/visualization.
- Demo/paper account and simulated execution.
- Strategy development and testing workspace.
- Exchange connectivity and live algorithmic execution (later, separate approval).
- Optional AI research/development assistant.

## Proposed initial stack

- Frontend: React + TypeScript + Vite.
- PWA: web app manifest and service worker.
- Chart: TradingView Lightweight Charts (review current license/version before adoption).
- Backend: Node.js + TypeScript, modular monolith.
- API: REST first; WebSocket where live updates justify it.
- Browser storage: LocalStorage for small preferences; IndexedDB for structured local data.
- Tests: Vitest and Playwright, subject to scaffold decisions.
- Git + GitHub.

Fastify is the proposed Node.js HTTP framework, not yet an irreversible decision. Exact dependency versions are selected at implementation time and committed in the lockfile.

## First MVP direction

The first release establishes the terminal, chart, and market-data layer. It does not yet claim to deliver the full automation-first vision.

MVP v0.1:
- Responsive PWA terminal.
- Market/pair and timeframe selection.
- Candlestick chart, volume, chart settings and basic drawing/analysis tools.
- Public market data through a Node.js provider adapter.
- Data freshness, network, loading, and error states.
- Local watchlist and chart preferences.

Next milestones add strategy library, backtesting, and paper trading. No real order execution or exchange credentials are included in v0.1.

## Repository map

```text
open-trade-sandbox/
├── apps/
│   ├── web/
│   └── server/
├── packages/
│   └── shared/              # Add only when real shared code is needed
├── docs/
│   ├── PROJECT_VISION.md
│   ├── REQUIREMENTS.md
│   ├── ARCHITECTURE.md
│   ├── ROADMAP.md
│   ├── CURRENT_STATE.md
│   ├── PROGRESS.md
│   ├── TODO.md
│   ├── DECISIONS.md
│   ├── CHANGELOG.md
│   ├── SECURITY.md
│   ├── modules/
│   ├── development/
│   └── ai/
├── .github/
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

This is a target structure, not a requirement to create empty modules prematurely.

## Scope disclaimer

Open Trade Sandbox is independent and is not affiliated with any exchange or TradingView. Backtests and paper trading are simulations; they cannot guarantee identical real-world fills or profitability. Market data may be delayed, incomplete, rate-limited, or unavailable. The software is for research and education, not financial advice.
