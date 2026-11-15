# Instructions for AI Coding Agents

You are contributing to Open Trade Sandbox, an automation-first algorithmic trading terminal and strategy sandbox.

## 1. Read first
Read `README.md`, `docs/CURRENT_STATE.md`, `docs/PROJECT_VISION.md`, `docs/REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, and `docs/TODO.md` before changing code.

## 2. Product principles
- This is strategy-first, not manual-order-first.
- The core workflow is configure -> validate -> backtest/demo -> inspect -> iterate.
- The chart is both an analysis workspace and a visual explanation surface for strategy actions.
- Backtest and paper should share strategy contracts and canonical order/risk models.
- Never claim paper fills are identical to real fills.
- AI is optional and must not be required in the deterministic execution path.

## 3. Scope discipline
- Implement only the requested milestone/task.
- Do not build all future modules during the terminal foundation.
- No live order execution, API-key entry, withdrawals, or autonomous live trading in MVP.
- Do not add databases, microservices, Docker, Python, Rust, or extra frameworks without demonstrated need and approval.
- Do not introduce arbitrary custom-code execution without a sandbox/security design.

## 4. Engineering rules
- TypeScript strict mode.
- Keep exchange-specific behavior in adapters.
- Strategies emit intents; they never call exchange APIs directly.
- Execution and risk layers validate all intents.
- Keep domain logic deterministic and independently testable.
- Version strategy definitions and execution-model assumptions.
- Record fees, funding, precision, minimum order constraints, and slippage assumptions.
- Add tests for calculations and boundary conditions.
- Handle stale data, gaps, errors, and network interruptions.
- Justify every new dependency.

## 5. Trading correctness and safety
- No strategy may bypass risk checks.
- Do not use future candle data in historical decisions (no look-ahead bias).
- Define when a candle becomes available and when an order is assumed fillable.
- Include fees and relevant funding in performance calculations.
- Never silently substitute missing fee/funding values; label defaults as assumptions.
- Distinguish simulated fills from exchange-confirmed fills.
- Never describe a strategy as profitable or safe without evidence and qualification.

## 6. Required workflow
Before coding: summarize task, inspect repository, list files, risks, and tests.
During coding: make the smallest complete change; test targeted behavior.
After coding: report changed files, exact checks run, results, limitations, and update project docs.

Update `CURRENT_STATE.md`, `PROGRESS.md`, `TODO.md`, and `CHANGELOG.md` when state changes. Update architecture/decision records when a design decision changes.

## 7. No fabricated claims
Never claim tests, API calls, or execution were verified unless actually run. Clearly label mock data and placeholders.
