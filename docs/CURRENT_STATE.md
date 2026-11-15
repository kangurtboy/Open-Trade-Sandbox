# Current State

Last updated: 2026-11-15

## Approved direction
- Name: Open Trade Sandbox.
- Product identity: automation-first algorithmic trading terminal and strategy sandbox.
- Primary workflow: select/configure/test/run algorithms; manual order entry is not the main interaction.
- Client: PWA.
- Backend: Node.js.
- License: MIT (copyright holder/year placeholders remain).
- First feature: Terminal.
- Future product areas: Strategy Library/Lab, Backtesting, Demo/Paper Trading, optional AI research, and separately approved live exchange execution.

## Foundation prepared
- Product vision and requirements.
- Architecture for terminal and future strategy/execution modules.
- Backtest/paper/live mode separation.
- Fee/funding/rule parity principles and simulation limitations.
- AI-agent instructions, handoff, security, and development docs.
- No application source code has been implemented in this foundation.

## Proposed stack
- React + TypeScript + Vite.
- Node.js + TypeScript backend.
- Fastify is a candidate framework, not yet locked.
- Lightweight Charts is a candidate chart library, subject to license/version review.
- REST-first market data; WebSocket when justified.
- LocalStorage and IndexedDB as appropriate.

## Decisions still open
- First market-data provider.
- Repository owner/URL.
- Hosting target.
- Package manager and dependency versions.
- UI component/design system.
- Whether WebSocket is required in v0.1.
- Exact strategy sandbox/runtime technology for later phases.

## Current milestone
Project Foundation updated for the automation-first product definition. Next: select the first public market-data provider, then scaffold Terminal Foundation v0.1.
