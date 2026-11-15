# Terminal Module

## Purpose
Provide the visual market workspace used to inspect markets, configure chart analysis, and later observe strategy execution and backtest results.

## MVP components
- `TerminalPage`
- `TerminalHeader`
- `MarketSelector`
- `WatchlistPanel`
- `TimeframeSelector`
- `CandlestickChart`
- `VolumeSeries`
- `MarketDataStatus`
- Chart settings panel (theme/colors/grid/scale/fullscreen)

## Planned chart capabilities
- Candlestick and volume display.
- Crosshair, zoom, pan, fit-content.
- Configurable candle/up/down colors and chart background.
- Grid and scale settings.
- Fullscreen chart/workspace.
- Drawing tools: trend line, horizontal/vertical line, rectangle, measurement tool.
- Indicators and overlays.
- Strategy signal/order/fill markers.
- Backtest range highlighting and playback.

Advanced drawing/indicator tools may be staged after the first functioning chart; the architecture should avoid coupling chart rendering to a particular strategy.

## State
- selected provider, symbol, interval;
- candles and request status;
- last successful fetch timestamp;
- local watchlist and chart preferences;
- later: selected strategy/session and visible event overlays.

## Rules
- UI does not call exchange APIs directly.
- Chart receives normalized data and common visual event models.
- Failed refresh must not silently erase good data.
- Stale data is visibly marked.
- Avoid recreating chart instances on every state update.
- Clean up chart subscriptions and observers.
