# Architecture Decision Records

## ADR-001: PWA as the first client
**Status:** Accepted  
**Decision:** Build a responsive PWA before native apps.  
**Reason:** One client codebase across browser and installable experiences.  
**Trade-off:** Browser lifecycle cannot guarantee always-on strategy execution.

## ADR-002: Node.js backend
**Status:** Accepted  
**Decision:** Node.js + TypeScript backend.  
**Reason:** Shared language/tooling and strong network I/O ecosystem.  
**Trade-off:** CPU-heavy backtests may later require workers or a separate compute component after measurement.

## ADR-003: Modular monolith
**Status:** Accepted  
**Decision:** One web app and one backend with domain modules.  
**Reason:** Simpler operations and development than microservices.  
**Trade-off:** Internal boundaries must remain explicit.

## ADR-004: Automation-first product
**Status:** Accepted  
**Decision:** Strategy configuration and automated execution are the central workflow; manual buy/sell is not the product's defining feature.  
**Reason:** The product differentiates itself as a strategy sandbox and algorithmic trading workspace.  
**Trade-off:** Strategy lifecycle, simulation, risk, and visualization become core domain concerns.

## ADR-005: Shared strategy and order contracts
**Status:** Accepted as target architecture  
**Decision:** Backtest and paper modes should use the same strategy interface, canonical order model, and risk checks; future live mode should reuse these contracts where safe.  
**Reason:** Reduce behavior drift between modes.  
**Trade-off:** Execution adapters still differ and simulated fills cannot exactly match real exchange fills.

## ADR-006: Explicit exchange execution model
**Status:** Accepted as requirement  
**Decision:** Model maker/taker fees, funding, precision, minimum order values, spread/slippage, and other applicable rules explicitly and version their snapshots.  
**Reason:** Backtests and paper results should be meaningful and reproducible.  
**Trade-off:** Some data may be unavailable or account-specific; such values must be labeled as assumptions.

## ADR-007: Public market data before authenticated trading
**Status:** Accepted  
**Decision:** MVP uses public data only; no private account credentials.  
**Reason:** Reduce risk and focus on terminal foundation.

## ADR-008: Local-first MVP persistence
**Status:** Accepted  
**Decision:** LocalStorage for small preferences, IndexedDB for structured cache. No database in v0.1.  
**Reason:** Avoid infrastructure before durable server-side strategy sessions are needed.

## ADR-009: REST-first market data
**Status:** Accepted baseline  
**Decision:** Start with REST and controlled refresh; add WebSocket when required.  
**Reason:** Easier to test and robust on unstable networks.

## ADR-010: MIT license
**Status:** Accepted  
**Decision:** MIT license with copyright holder/year filled before publication.
