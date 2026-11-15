# Session Handoff

## Project
Open Trade Sandbox — automation-first algorithmic trading terminal and strategy sandbox.

## Approved direction
- PWA client, Node.js backend, MIT license.
- Strategy-first workflow; manual order entry is not the main product interaction.
- First implementation milestone: Terminal Foundation v0.1.
- Future product: Strategy Library/Lab, Backtesting, Demo/Paper, optional AI research, separately approved live execution.
- Backtest/paper share strategy and canonical order/risk contracts as the target architecture.
- Fees, funding, precision, minimum sizes, and slippage assumptions must be explicit.
- Simulated fills cannot be guaranteed identical to live exchange fills.

## Current state
Project documentation prepared; application implementation has not started.

## Immediate next task
Choose and verify one public market-data provider, then scaffold the smallest web + Node API workspace and implement the terminal foundation only.

## Open decisions
- First provider.
- Repository owner/URL.
- Hosting and package manager.
- Exact dependency versions.
- Whether REST refresh is sufficient for v0.1.
- Strategy runtime isolation technology for a later phase.

## Handoff checklist
- [ ] Update CURRENT_STATE, PROGRESS, TODO, CHANGELOG.
- [ ] Record new decisions in DECISIONS.
- [ ] List failing tests and known issues.
- [ ] Give the next agent one precise task.
