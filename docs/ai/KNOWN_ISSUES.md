# Known Issues and Risks

## Foundation-stage risks
- First public market-data provider is not selected.
- Exchange fee schedules and funding data may be account-specific, product-specific, or unavailable through public endpoints.
- Paper fills cannot exactly match real fills due to latency, liquidity, queue priority, spread, partial fills, and market impact.
- Historical candle-only backtests require explicit assumptions about intrabar price path and order fills.
- Custom strategy code requires a secure sandbox and resource limits.
- PWA cannot guarantee background strategy execution after browser suspension/closure.
- Chart library license/version must be verified.

## Not implemented yet
- Strategy catalog/runtime.
- Backtesting engine.
- Paper account simulator.
- Live exchange execution.
- AI assistant.
- Advanced drawing tools and full indicator suite.

## Resolution rule
For every real issue, record reproduction steps, expected/actual behavior, environment, severity, and a proposed fix.
