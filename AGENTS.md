# Open Trade Sandbox — Workspace Agent Rules

You are working on **Open Trade Sandbox**, an automation-first algorithmic trading platform and strategy sandbox.

## Core Principles
- **Automation-first:** Strategies and algorithms are the primary workflow; manual trading is secondary.
- **Strict TypeScript:** No `any` leaks, strict mode enabled across `packages/shared`, `apps/server`, and `apps/web`.
- **Provider Isolation:** Exchange-specific code lives strictly inside `apps/server/src/providers/`.
- **Trading Safety & Determinism:** Never introduce look-ahead bias; strategies emit intents and never call exchange APIs directly; risk checks cannot be bypassed; fees, funding, slippage, tick/lot sizes must be explicit.
- **Honest Verification:** Never claim tests, builds, or UI checks passed without actually running them.

## Built-in Project Skills (`.agents/skills/`)
Use these workspace skills whenever auditing, verifying, or improving the project:
- `ui-visual-qa` — Headless browser E2E checks + Desktop/Mobile/Dark/Light screenshots + visual inspection.
- `code-quality-audit` — Full static analysis, tests, production build, and live API smoke test.
- `strategy-logic-verification` — Determinism, no look-ahead bias, fee/funding/precision math, and risk guardrails for strategies & backtesting.
- `autonomous-improve-loop` — End-to-end self-test, report analysis, bug fixing, and re-verification loop.

## Standard Commands
- `npm run dev` — Start both API server (`:3001`) and PWA web app (`:5173`).
- `npm run verify` — Run `lint`, `typecheck`, `test`, `build`, and `qa:api`.
- `npm run qa:ui` — Run headless browser E2E + screenshot capture into `qa-reports/`.
