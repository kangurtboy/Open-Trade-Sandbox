---
name: code-quality-audit
description: >-
  Run a comprehensive code, TypeScript, test, build, and live API verification
  across the entire Open Trade Sandbox monorepo and produce an actionable
  quality report.
---

# Code & API Quality Audit Skill

Use this skill before completing any milestone, after major refactors, or when auditing repository health.

## 1. Run Full Verification Pipeline
Execute:

```bash
npm run verify
```

This runs in order:
1. `npm run lint` — ESLint across `packages/*/src` and `apps/*/src`.
2. `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`) for `@ots/shared`, `@ots/server`, and `@ots/web`.
3. `npm run test` — Vitest unit, integration, and UI tests across all workspaces.
4. `npm run build` — Production build for all packages including PWA Service Worker generation.
5. `npm run qa:api` — Live smoke test of `apps/server/dist/index.js` against `binance-futures` and `bybit-futures` public endpoints plus error-handling checks (`qa-reports/api-report.json`).

## 2. Audit Checklist
Review `qa-reports/api-report.json` and recent diffs for:
- Strict TypeScript hygiene (no unsafe `any`, proper error narrowing).
- Exchange isolation (no Binance/Bybit specifics leaking outside `apps/server/src/providers/`).
- Proper cleanup of event listeners, timers, `AbortController`, and `ResizeObserver` in React components.
- Bounded caches and explicit network timeouts.
- Updated project documentation (`CURRENT_STATE.md`, `PROGRESS.md`, `TODO.md`, `CHANGELOG.md`) when milestones change.

## 3. Fix & Re-Run
Fix every reported lint, type, test, or API error before concluding. Never skip failing checks.
