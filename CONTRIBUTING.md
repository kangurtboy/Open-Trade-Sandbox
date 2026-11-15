# Contributing

Thanks for considering a contribution to Open Trade Sandbox.

## Before starting

- Read `README.md`, `docs/PROJECT_VISION.md`, `docs/ARCHITECTURE.md`, and `docs/ai/AGENT_INSTRUCTIONS.md`.
- Check open issues and `docs/TODO.md`.
- For significant changes, open an issue or write a short proposal before implementation.
- Do not introduce a dependency without explaining why native platform capabilities or existing dependencies are insufficient.

## Development rules

- TypeScript strict mode.
- Keep modules small and responsibilities explicit.
- Prefer pure domain functions for calculations and transformations.
- Keep exchange-specific code behind provider adapters.
- Never commit API keys, secrets, personal data, or `.env` files.
- No real order execution in the MVP.
- Add tests for business logic and regression fixes.
- Handle loading, empty, stale, offline, and error states explicitly.
- Avoid unbounded polling, uncontrolled WebSocket reconnect loops, and excessive chart re-renders.

## Pull requests

A PR should include:
- What changed and why.
- Screenshots or a short recording for visible UI changes.
- Tests and commands run.
- Any documentation updates.
- Known limitations and follow-up tasks.

## Commit style

Use clear imperative messages, optionally following Conventional Commits:
`feat: add market selector`, `fix: handle empty candle response`, `docs: clarify data flow`.

## Definition of done

A change is done only when it works, is type-safe, has appropriate tests, handles failure states, passes the available checks, and has updated documentation where relevant.
