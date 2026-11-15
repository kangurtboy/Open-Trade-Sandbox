# Backtesting and Paper Trading — Future Module Specification

## Goal
Offer a coherent path from historical strategy testing to forward demo testing using the same strategy definitions and canonical execution model.

## Backtest inputs
- provider, market, symbol, interval;
- historical start/end;
- strategy ID/version and parameter snapshot;
- starting capital;
- fee schedule (maker/taker where relevant);
- funding rates and settlement interval for applicable derivatives;
- spread/slippage assumptions;
- precision, tick/lot size, minimum order value;
- order-fill assumptions and data-quality settings.

## Backtest outputs
- completed trades and order events;
- entry/exit markers and strategy signals on chart;
- grid levels/updates where applicable;
- equity curve, net/gross PnL, fees, funding, drawdown;
- win/loss statistics and trade count;
- data gaps, assumptions, model version, and reproducibility metadata.

## No-look-ahead and fill rules
- A strategy may only use data available at the simulated decision time.
- Define whether signals are evaluated at candle close and whether fills occur at next candle open or another documented rule.
- Do not assume a fill merely because the candle touched a price unless the fill model explicitly supports and documents it.
- Avoid optimistic assumptions about intrabar order sequencing.
- Include fees and applicable funding in net results.

## Paper account
- Uses current market data and a virtual balance.
- Simulates order submission, acceptance/rejection, fills, partial fills where modeled, cancellations, positions, fees, and funding.
- Persists an append-only event/ledger history for reconciliation.
- Clearly labels every account and order as simulated.

## Parity target
Backtest and paper use the same strategy version, canonical order model, risk checks, and fee/rule configuration schema. For the selected exchange, load current public fee/rule/funding data where possible and store a timestamped snapshot.

This does not make the simulator identical to the exchange. Real execution may differ because of account-specific fee tiers, latency, liquidity, queue position, spread, market impact, partial fills, outages, and rapidly changing conditions.
