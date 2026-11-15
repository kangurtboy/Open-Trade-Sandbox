# Development Guide

## Environment
Use a currently supported Node.js LTS release. Pin the selected version in project configuration once the scaffold is created. Use one package manager and commit its lockfile.

## Required checks
- Formatting check
- Lint
- Typecheck
- Unit tests
- Production build
- Browser smoke test for core terminal flow

## Testing strategy
- Unit tests: candle parsing, normalization, validation, sorting, duplicate handling, interval mapping, error mapping.
- API tests: query validation, provider timeout, unsupported symbol, invalid upstream payload.
- UI tests: symbol selection, timeframe switching, loading/error/stale states.
- E2E: app loads, selects a pair, fetches candles, renders chart, reloads with preferences retained.

## Network resilience
The application should tolerate intermittent connectivity:
- Set explicit request timeouts.
- Avoid aggressive automatic retries.
- Use bounded retry with backoff only for safe public-data GET requests.
- Preserve last known good chart data and mark it stale.
- Show a retry action when a request fails.

## Performance
- Bound candle history and cache size.
- Avoid unnecessary chart reinitialization.
- Debounce symbol search.
- Avoid polling faster than provider limits or product requirements.
- Measure before adding caching layers or state libraries.
