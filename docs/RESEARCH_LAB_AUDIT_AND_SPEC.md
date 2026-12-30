# Open Trade Sandbox — AI Strategy Research Lab: Audit, Architecture & Specification

> **Status:** Audit & Specification complete — awaiting explicit user approval before major architectural implementation (per Execution Order §17).
> **Date:** 2026-12-30

---

## 1. Discovered Agent Skills & Usage Record

The following installed workspace skills were inspected (`SKILL.md` read) and mapped to this project:

| Skill | Location | How It Will Be Used |
|---|---|---|
| `strategy-logic-verification` | `.agents/skills/strategy-logic-verification/SKILL.md` | Enforcing zero look-ahead bias (prefix-invariance), determinism, exact fee/funding/slippage/precision math, Risk Manager enforcement, and edge-case tests. |
| `pro-trading-audit` | `.agents/skills/pro-trading-audit/SKILL.md` | Running quantitative stress matrices (`npm run qa:pro`): latency (`+0/+1/+2` bars), slippage (`2/5/10 bps`), 70/30 Walk-Forward IS/OOS, ±10% parameter perturbation, 5 synthetic regimes, intrabar liquidation, and live RTT/clock-skew checks. |
| `code-quality-audit` | `.agents/skills/code-quality-audit/SKILL.md` | Full monorepo verification (`npm run verify`: ESLint, strict `tsc --noEmit`, Vitest, production Vite/PWA build, and live API smoke tests). |
| `ui-visual-qa` | `.agents/skills/ui-visual-qa/SKILL.md` | Headless Edge/Chromium Playwright E2E workflows and visual inspection across Desktop (1440×900) and Mobile (390×844) in Dark and Light themes (`npm run qa:ui`). |
| `autonomous-improve-loop` | `.agents/skills/autonomous-improve-loop/SKILL.md` | Iterative audit → fix → verify loops until zero critical defects remain. |

**Documented Skill Limitations:**
- No dedicated database-migration skill or external Python/R statistical computing skill is installed in this environment. All statistical validation (Sharpe, Sortino, Recovery Factor, Walk-Forward IS/OOS, regime attribution) and atomic campaign persistence are implemented in strict TypeScript and verified via independent reference unit tests in Vitest.

---

## 2. Full Project Audit (Architecture, Trading Logic & UI/UX)

### 2.1 Reusable Foundations Already Present
- **Shared Contracts (`packages/shared`):** Strict TypeScript types for `Candle`, `MarketId`, `Timeframe`, `StrategyIntent`, `BacktestExecutionConfig`, `BacktestResponse`, `WalkForwardSummary`, `PaperStateResponse`, `RunnerStatusResponse`.
- **Market Data & Caching (`apps/server/src/modules/market-data/`):** Isolated providers (`BinanceFuturesProvider`, `BybitFuturesProvider` with `api.bytick.com` failover), `normalizeCandles`, 5,000-candle paginated loading, disk cache (`candles-cache.json`, `symbols-cache.json`), and browser-to-server cache ingest.
- **Deterministic Strategy & Backtesting Core (`apps/server/src/modules/strategy-catalog/`, `backtesting/`):** 4 built-in causal strategies (`EMA Crossover`, `RSI Mean-Reversion`, `MACD Signal`, `Grid Strategy`), isolated `node:vm` custom Strategy Lab sandbox, `next-candle-open` execution, Maker TP / Taker SL / Isolated Liquidation approximation, `trailingActivationPct`, 70/30 Walk-Forward IS/OOS, and `< 30` trades warning.
- **Paper Trading & Security (`paper-trading/`, `exchange-accounts/`, `live-execution/`):** Persistent DEMO engine (`data/paper-state.json`), append-only ledger, canonical `evaluateEntryRisk`, AES-256-GCM read-only key vault, Kill Switch, Audit Log, JSONL diagnostic logger (`data/logs/ots-diagnostics.jsonl`).
- **Design System & Terminal UI (`apps/web`):** Liquid Glass Dark/Light theme, Tailwind CSS, TradingView Lightweight Charts v4.2.2, responsive Desktop/Mobile shell, CSV/JSON export utilities.

### 2.2 Classified Audit Findings

#### Critical
1. **No Persistent Research Campaign Engine:** Currently only single-run Backtest, synchronous `/compare`, and synchronous 1D `/sweep` exist. Running multi-asset × multi-timeframe × multi-parameter campaigns (10–1,000 experiments) lacks unique experiment IDs, duplicate detection, checkpointing, crash recovery, cancellation, per-experiment isolation, and immutable dataset checksums (`SHA-256`).
2. **Incomplete Financial Metrics Set:** `BacktestMetrics` currently lacks `grossProfit` (sum of winning Net PnLs), `grossLoss` (sum of losing Net PnLs), `sortinoRatio`, `recoveryFactor`, and `maxConsecutiveWins`, and computes Sharpe even when `totalTrades < 5`.
3. **Forming-Candle Leakage Risk in Backtest Inputs:** Unlike `PaperTradingEngine` (which explicitly excludes the last forming candle via `candles.slice(0, -1)`), `runBacktest` processes all passed candles without an explicit `excludeFormingCandle` option/flag.

#### High Priority
4. **AI Analyst Lacks Campaign-Level Evidence Rigor:** `apps/server/src/modules/ai-assistant/provider.ts` currently inspects only a single backtest summary. It must evaluate full campaign datasets, cite specific experiment IDs (`EXP-001..EXP-NNN`), separate *Observed Facts / Statistical Findings / Explanations / Hypotheses / Next Test Recommendations*, identify fee sensitivity, regime dependence, outlier-trade reliance, and expose explicit evidence-quality/confidence criteria.
5. **No Unified Categorized Error Taxonomy:** `AppError` / `ApiErrorResponse` lacks explicit categories (`DATA`, `STRATEGY`, `EXECUTION`, `RESEARCH`, `AI`) and contextual fields (`campaignId`, `experimentId`, `recoveryHint`) required for diagnosing multi-hundred-experiment campaigns.
6. **Explicit Approximation Disclosure for Liquidation:** `backtesting/engine.ts` uses a single-tier `0.5%` MMR isolated-margin model; assumptions and UI must explicitly label this as an **approximation** (not exchange tiered MMR).
7. **Pro Trading Risk/Regime Controls (from Stage 4 Roadmap):** Volatility-normalized `riskPerTradePct` sizing, `ATR(14)` SL/TP, `ADX(14)` chop filter, `cooldownBars` after SL, and `Paper vs Backtest` Reconciliation remain to be added.

#### Medium Priority
8. **Missing Independent Reference & Edge-Case Tests:** Need hand-calculated numerical EMA reference tests (seed SMA + recursive $k = 2/(N+1)$), break-even trade tests, zero initial capital tests, invalid OHLCV sanitization tests, and price-gap SL/TP fill tests.
9. **Monolithic JSON Storage Scaling Risk:** Storing 500–1,000 experiments in a single JSON file risks corruption and slow I/O. Research campaigns need per-campaign atomic directory storage (`data/research/campaigns/<campaignId>/`).
10. **No Dedicated Research Lab UI Workspace:** Needs a clean, OTS-consistent Research Lab view with Dashboard, Multi-Step Campaign Wizard (with pre-flight warnings), Active Campaign Monitor, Sortable/Filterable/Paginated Experiment Table, Financial Charts, and AI Findings tab.

#### Low Priority
11. **Data Sanitization Telemetry:** `normalizeCandles` silently drops malformed bars and clamps `high`/`low` without returning a sanitization count (`droppedCount`, `clampedCount`, `zeroVolumeCount`) for data-quality diagnostics.
12. **Frontend Bundle Splitting:** `index-*.js` is ~536 kB; lazy-loading the Research Lab workspace via `React.lazy` will keep initial terminal boot fast.

---

## 3. Target Architecture for AI Strategy Research Lab

### 3.1 Strict Isolation & Safety Boundaries
- Research Lab runs exclusively inside `apps/server/src/modules/research-lab/` and **never** imports `live-execution` or `exchange-accounts` credentials.
- It reuses `StrategyRegistry`, `MarketDataService`, and `runBacktest` (single source of truth for execution math).
- AI Research Analyst operates strictly read-only on persisted campaign/experiment artifacts and **cannot** modify live/paper configs or submit orders.

### 3.2 Reproducible Campaign & Experiment Storage
```text
data/research/
  index.json                          # Campaign summaries (active, completed, failed, cancelled)
  campaigns/
    <campaignId>/
      manifest.json                   # Config, status, progress, checksums, timestamps, errors
      experiments/
        EXP-0001.json                 # Immutable experiment result + snapshot + datasetHash
        EXP-0002.json
      events.jsonl                    # Append-only campaign execution & error log
      ai-report.json                  # Structured AI Findings citing EXP-xxxx IDs
```
- **Deterministic Experiment Key:** `SHA-256(strategyId + strategyVersion + canonicalParams + market + symbol + timeframe + datasetHash + executionModelVersion + canonicalExecutionConfig)` prevents duplicate execution and guarantees safe resume after server restart.
- **Explicit Campaign Statuses:** `pending` | `running` | `completed` | `completed_with_errors` | `partially_completed` | `failed` | `cancelled`.

### 3.3 Structured Error Taxonomy
All Research Lab and trading-core errors carry:
`{ code, category: 'DATA' | 'STRATEGY' | 'EXECUTION' | 'RESEARCH' | 'AI', message, details?, timestamp, campaignId?, experimentId?, recoveryHint? }` (secrets/keys strictly stripped).

---

## 4. Phased Implementation Plan & Mandatory Quality Gates

| Phase | Scope | Mandatory Acceptance Criteria (Quality Gate) |
|---|---|---|
| **Phase 8A — Metrics, Accounting & Reference Tests** | Add missing metrics (`grossProfit`, `grossLoss`, `sortinoRatio`, `recoveryFactor`, `maxConsecutiveWins`), sample-size guard on Sharpe/Sortino (`N >= 5`), `excludeFormingCandle` option, explicit liquidation approximation label, data-sanitization telemetry, and full `TRADING_METRICS.md` + EMA reference + edge-case test suite. | 100% of metrics match `TRADING_METRICS.md` reference tests; zero regressions in existing 61 tests; `npm run verify` + `npm run qa:pro` pass. |
| **Phase 8B — Reliable Research Campaign Engine** | Implement `apps/server/src/modules/research-lab/`: campaign lifecycle, multi-asset × multi-timeframe × parameter-grid generator, deduplication, dataset `SHA-256` checksums, atomic per-campaign checkpointing, retry limits, cancellation, crash recovery, categorized error logging, and REST API (`/api/v1/research/*`). | Integration tests prove: 100-experiment run, mid-campaign failure isolation, resume without re-running completed experiments, cancellation, and zero leakage into Live/Paper trading. |
| **Phase 8C — Evidence-Based AI Research Analyst** | Upgrade AI Analyst to evaluate entire campaign datasets, distinguish Facts / Statistical Findings / Hypotheses / Next Tests, cite exact `EXP-xxxx` IDs, detect regime/fee/outlier/overfit risks, and attach documented confidence/evidence-quality scores. | Unit & integration tests verify every generated claim cites real persisted `EXP-xxxx` IDs, never hides losing runs, and never mutates trading configs. |
| **Phase 8D — Research Lab UI/UX Workspace** | Build lazy-loaded Research Lab inside OTS UI: Dashboard (real persisted stats), Multi-Step Campaign Wizard with pre-flight validation warnings, Real-Time Progress Monitor (pause/cancel/resume), Analytics Charts (Equity, Drawdown, Asset/TF comparison), Sortable/Filterable/Paginated Experiment Table + CSV/JSON Export, and AI Findings View. | Playwright E2E test runs full workflow (create campaign → run EMA Crossover → complete → open AI Findings → export) + visual QA in Desktop/Mobile Dark/Light (`npm run qa:ui`). |
| **Phase 8E — Pro Quant Controls & Final 5-Perspective Audit** | Add Stage 4 quant controls (`riskPerTradePct`, `ATR(14)` SL/TP, `ADX(14)` filter, `cooldownBars`, Paper-vs-Backtest Reconciliation), benchmark 10/100/500 experiment workloads, and produce the Final 5-Perspective Audit Report (§16). | All 5 audit perspectives (Architecture, Trading Logic, Data, UI/UX, QA/Security) documented honestly with zero unresolved Critical defects. |

---

## 5. Open Decisions Requiring Your Approval Before Implementation

1. **Storage Format for Research Campaigns:**
   - **Recommended:** Atomic per-campaign JSON + JSONL directory structure (`data/research/campaigns/<id>/`) — zero new native dependencies, 100% compatible with Windows/Node 20+, human-inspectable, crash-safe.
   - *Alternative:* Adding SQLite (`better-sqlite3` / `node:sqlite`) if you plan to query 10,000+ experiments with ad-hoc SQL.
2. **Research Lab Navigation Placement:**
   - **Recommended:** Add a dedicated top-level mode switcher in `TerminalHeader` (`Терминал` | `Research Lab`) lazy-loaded via `React.lazy`, reusing the exact Liquid Glass OTS design system so the chart terminal stays clean and fast.
3. **Default Campaign Execution Policy for Forming Candle:**
   - **Recommended:** `excludeFormingCandle: true` by default in Research Campaigns and Backtests so closed-candle strategies never evaluate an unfinished live bar.
4. **Execution Scope Confirmation:**
   - Confirm proceeding sequentially through **Phase 8A → 8B → 8C → 8D → 8E** (stopping after each phase to run all Quality Gates and report results).
