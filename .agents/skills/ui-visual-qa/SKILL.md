---
name: ui-visual-qa
description: >-
  Run automated headless browser E2E checks and visual UI/UX inspection for
  Open Trade Sandbox using Playwright (Edge/Chromium), capture Desktop and
  Mobile screenshots in Dark and Light themes, inspect them for defects, and
  fix any visual or functional bugs found.
---

# UI & Visual QA Skill

Use this skill whenever you change frontend UI, layout, themes, chart rendering, modals, or responsive behavior, or when asked to audit and improve the interface.

## 1. Run Automated Browser QA & Screenshot Capture
Ensure the project is built (`npm run build`), then run:

```bash
npm run qa:ui
```

This script (`scripts/qa-ui.mjs`) automatically:
- Starts the built API server (`apps/server/dist/index.js`) and Vite preview server.
- Launches headless Microsoft Edge / Chromium via `playwright-core`.
- Verifies zero `console.error`, zero `pageerror`, and zero failed `/api/v1/*` requests.
- Tests core user flows:
  - Initial chart load (`BTCUSDT`, candlestick canvas rendered).
  - Timeframe switch (`4h`).
  - Horizontal level placement (verifies tool stays active after click).
  - Hovering over chart to trigger the Liquid Glass cursor `%` tooltip.
  - Opening `MarketSelector`, switching to `Bybit Linear Futures`, testing sorting (`Изм. 24ч`, `Имя`).
  - Switching Light & Dark themes in `ChartSettingsModal`.
- Captures screenshots into `qa-reports/`:
  - `desktop-dark.png` (1440×900)
  - `desktop-light.png` (1440×900)
  - `desktop-market-selector.png` (1440×900)
  - `mobile-dark.png` (390×844)
- Writes a structured JSON report to `qa-reports/ui-report.json`.

## 2. Inspect Report & Screenshots Visually
1. Read `qa-reports/ui-report.json` to check all assertions, timings, console errors, and failed requests.
2. Open and visually inspect EVERY screenshot in `qa-reports/*.png` using `read_file`.
3. Check for:
   - Clipped text, overlapping controls, broken flex/grid wrapping (especially on mobile `390px`).
   - Low contrast text or harsh/unpleasant colors in either Dark or Light mode.
   - Chart canvas sizing issues, missing candles, or misaligned tooltips.
   - Modal overflow or unreadable scrollbars.

## 3. Auto-Fix & Re-Verify
If any assertion failed or any visual flaw is spotted:
1. Fix the root cause in `apps/web/src/`.
2. Re-run `npm run lint`, `npm --workspace=@ots/web run test`, `npm --workspace=@ots/web run build`, and `npm run qa:ui`.
3. Re-inspect the updated screenshots to confirm the fix visually.
