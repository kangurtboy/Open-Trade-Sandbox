---
name: autonomous-improve-loop
description: >-
  Execute an end-to-end autonomous audit, test, visual inspection, bug-fixing,
  and improvement cycle across backend, frontend, and trading logic until all
  checks pass with zero critical issues.
---

# Autonomous Self-Improvement Loop

Use this skill when the user asks you to autonomously test, inspect, find issues, and improve the project end-to-end.

## Loop Procedure

### Step 1 — Baseline Verification
1. Run `npm run verify` (lint, typecheck, unit/integration/UI tests, build, API QA).
2. Run `npm run qa:ui` (headless browser E2E + screenshots in `qa-reports/`).

### Step 2 — Collect & Analyze Evidence
1. Read `qa-reports/api-report.json` and `qa-reports/ui-report.json`.
2. Visually inspect all generated screenshots (`qa-reports/*.png`) using `read_file`.
3. Compile a prioritized list of findings:
   - **P0 (Bugs / Failures):** Broken tests, console/page errors, failed API calls, broken interactions.
   - **P1 (UX / Visual Polish):** Layout glitches, mobile overflow, contrast/readability issues, awkward interactions.
   - **P2 (Code / Architecture):** Missing edge-case tests, dead code, performance bottlenecks.

### Step 3 — Implement Targeted Fixes
- Fix all P0 issues and high-impact P1/P2 improvements cleanly in minimal, well-typed commits/edits.
- Add regression tests for every bug fixed.

### Step 4 — Re-Verify & Report
- Re-run `npm run verify` and `npm run qa:ui`.
- Re-inspect affected screenshots to confirm visual fixes.
- Present a concise before/after report summarizing what was tested, what issues were found, what was fixed, and any remaining limitations.
