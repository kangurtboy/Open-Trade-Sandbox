import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const API_PORT = 3102;
const WEB_PORT = 4173;
const REPORT_DIR = resolve(process.cwd(), 'qa-reports');
const REPORT_PATH = resolve(REPORT_DIR, 'ui-report.json');
const isWin = process.platform === 'win32';

function findBrowserExecutable() {
  const candidates = isWin
    ? [
        `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
      ]
    : [
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForUrl(url, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await sleep(300);
  }
  return false;
}

function killTree(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  try {
    if (isWin) {
      spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { stdio: 'ignore' });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
}

async function runCheck(name, fn) {
  const startedAt = Date.now();
  try {
    const details = await fn();
    return { name, status: 'pass', durationMs: Date.now() - startedAt, details };
  } catch (error) {
    return {
      name,
      status: 'fail',
      durationMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function main() {
  await mkdir(REPORT_DIR, { recursive: true });

  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    throw new Error('No Chrome/Chromium/Edge browser executable found for Playwright QA');
  }

  const apiServer = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: { ...process.env, PORT: String(API_PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const npmCmd = isWin ? 'npm.cmd' : 'npm';
  const webServer = spawn(
    npmCmd,
    ['--workspace=@ots/web', 'run', 'dev', '--', '--port', String(WEB_PORT), '--strictPort'],
    {
      env: { ...process.env, VITE_API_BASE_URL: `http://127.0.0.1:${API_PORT}` },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: isWin,
    },
  );

  const checks = [];
  const consoleErrors = [];
  const pageErrors = [];
  const failedApiRequests = [];
  const screenshots = [];

  let browser;

  try {
    const apiReady = await waitForUrl(`http://127.0.0.1:${API_PORT}/api/v1/health`);
    const webReady = await waitForUrl(`http://127.0.0.1:${WEB_PORT}`);
    if (!apiReady || !webReady) {
      throw new Error(`Servers did not start in time (api=${apiReady}, web=${webReady})`);
    }

    browser = await chromium.launch({
      executablePath,
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'dark',
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.url().includes('/api/v1/') && res.status() >= 400) {
        failedApiRequests.push({ url: res.url(), status: res.status() });
      }
    });

    checks.push(
      await runCheck('Initial desktop load & candlestick chart render', async () => {
        await page.goto(`http://127.0.0.1:${WEB_PORT}`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid="candlestick-chart"] canvas', { timeout: 15_000 });
        await page.waitForFunction(
          () => {
            const el = document.querySelector('[data-testid="market-data-status"]');
            return el && el.textContent && el.textContent.includes('Актуально');
          },
          { timeout: 15_000 },
        );
        const box = await page.locator('[data-testid="candlestick-chart"]').boundingBox();
        if (!box || box.width < 400 || box.height < 300) {
          throw new Error(`Chart box too small: ${JSON.stringify(box)}`);
        }
        return { chartWidth: Math.round(box.width), chartHeight: Math.round(box.height) };
      }),
    );

    checks.push(
      await runCheck('Cursor hover Liquid Glass % tooltip', async () => {
        const chart = page.locator('[data-testid="candlestick-chart"]');
        const box = await chart.boundingBox();
        if (!box) throw new Error('No chart bounding box');
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.35);
        await page.waitForSelector('[data-testid="cursor-pct-badge"]', { timeout: 5_000 });
        const text = await page.locator('[data-testid="cursor-pct-badge"]').textContent();
        if (!text || !text.includes('%')) throw new Error(`Unexpected tooltip text: ${text}`);

        const shot = resolve(REPORT_DIR, 'desktop-dark.png');
        await page.screenshot({ path: shot, fullPage: false });
        screenshots.push(shot);
        return { tooltipText: text.trim() };
      }),
    );

    checks.push(
      await runCheck('Horizontal level tool stays active after placing level', async () => {
        const levelBtn = page.getByRole('button', { name: 'Уровень' });
        await levelBtn.click();
        const chart = page.locator('[data-testid="candlestick-chart"]');
        const box = await chart.boundingBox();
        if (!box) throw new Error('No chart box');
        await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.4);
        await sleep(200);
        const pressed = await levelBtn.getAttribute('aria-pressed');
        if (pressed !== 'true') {
          throw new Error('Horizontal level tool reset to pointer after placing a level');
        }
        // Return to pointer via Escape
        await page.keyboard.press('Escape');
        return { stayedActive: true };
      }),
    );

    checks.push(
      await runCheck('Market selector modal, Bybit switch & sorting', async () => {
        await page.getByTestId('symbol-selector-trigger').click();
        try {
          await page.getByRole('button', { name: 'Bybit Linear Futures' }).click();
          await page.waitForSelector('[role="dialog"] li button', { timeout: 25_000 });
          await page.getByRole('button', { name: 'Изм. 24ч' }).click();
          await sleep(150);

          const shot = resolve(REPORT_DIR, 'desktop-market-selector.png');
          await page.screenshot({ path: shot, fullPage: false });
          screenshots.push(shot);
          return { bybitLoaded: true };
        } finally {
          await page.keyboard.press('Escape');
        }
      }),
    );

    checks.push(
      await runCheck('Strategy panel (EMA Crossover) evaluation & chart overlays', async () => {
        await page.getByTestId('sidebar-tab-strategies').click();
        await page.waitForSelector('[data-testid="strategy-picker-trigger"]', { timeout: 10_000 });
        await page.getByRole('button', { name: 'Запуск' }).click();
        await page.waitForSelector('[data-testid="strategy-signals-list"] li', { timeout: 15_000 });
        const count = await page.locator('[data-testid="strategy-signals-list"] li').count();
        if (count < 1) throw new Error('Expected at least 1 EMA Crossover signal');

        const shot = resolve(REPORT_DIR, 'desktop-strategy-ema.png');
        await page.screenshot({ path: shot, fullPage: false });
        screenshots.push(shot);

        // Also test switching to Grid Strategy via StrategyPickerModal
        await page.getByTestId('strategy-picker-trigger').click();
        await page.waitForSelector('[role="dialog"]', { timeout: 5_000 });
        const gridCard = page.locator('[role="dialog"] div', { hasText: 'Grid Strategy' }).first();
        await gridCard.getByRole('button', { name: 'Выбрать' }).first().click();
        await page.getByRole('button', { name: 'Запуск' }).click();
        await sleep(800);

        const gridShot = resolve(REPORT_DIR, 'desktop-strategy-grid.png');
        await page.screenshot({ path: gridShot, fullPage: false });
        screenshots.push(gridShot);
        return { signalsRendered: count, gridTested: true };
      }),
    );

    checks.push(
      await runCheck('Backtest run ($100 default, real exchange fees & funding) & report panel', async () => {
        await page.getByTestId('sidebar-tab-backtest').click();
        await page.waitForSelector('[data-testid="run-backtest-btn"]', { timeout: 5_000 });
        await page.getByTestId('run-backtest-btn').click();
        await page.waitForSelector('[data-testid="backtest-report-panel"]', { timeout: 20_000 });
        await sleep(300);

        const btShot = resolve(REPORT_DIR, 'desktop-backtest.png');
        await page.screenshot({ path: btShot, fullPage: false });
        screenshots.push(btShot);

        // Close report panel before paper trading check
        await page.getByRole('button', { name: 'Закрыть отчёт' }).click();
        return { reportRendered: true };
      }),
    );

    checks.push(
      await runCheck('DEMO Paper Trading tab, live session start, monitor & stop', async () => {
        await page.getByTestId('sidebar-tab-paper').click();
        await page.waitForSelector('[data-testid="paper-start-button"]', { timeout: 5_000 });
        await page.getByTestId('paper-start-button').click();
        await page.waitForSelector('[data-testid="paper-monitor-panel"]', { timeout: 20_000 });
        await page.waitForSelector('[data-testid="header-demo-badge"]', { timeout: 10_000 });
        await sleep(300);

        const paperShot = resolve(REPORT_DIR, 'desktop-paper-demo.png');
        await page.screenshot({ path: paperShot, fullPage: false });
        screenshots.push(paperShot);

        // Stop DEMO session and dismiss monitor before light/mobile checks
        await page.getByTestId('paper-stop-button').click();
        await sleep(250);
        await page.getByRole('button', { name: 'Скрыть монитор DEMO' }).click();
        return { demoBadgeVisible: true, monitorRendered: true };
      }),
    );

    checks.push(
      await runCheck('Phase 5: Indicators, 1x2 Split Chart, Compare Modal & Alerts', async () => {
        // Toggle SMA20 & BB indicators via dropdown menu
        await page.getByTestId('indicators-menu-trigger').click();
        await page.getByTestId('indicator-toggle-sma20').click();
        await page.getByTestId('indicator-toggle-bb20').click();
        await page.getByTestId('indicators-menu-trigger').click();

        // Toggle 1x2 Split Chart
        await page.getByTestId('toggle-split-chart').click();
        await page.waitForSelector('[data-testid="secondary-chart-pane"] canvas', {
          timeout: 15_000,
        });
        await sleep(400);

        const advShot = resolve(REPORT_DIR, 'desktop-advanced-v05.png');
        await page.screenshot({ path: advShot, fullPage: false });
        screenshots.push(advShot);

        // Close split view before opening modals & mobile check
        await page.getByTestId('toggle-split-chart').click();

        // Test Compare modal
        await page.getByTestId('sidebar-tab-backtest').click();
        await page.getByTestId('open-compare-modal-btn').click();
        let rows = 0;
        try {
          await page.waitForSelector('[data-testid="backtest-compare-modal"]', { timeout: 5_000 });
          await page.getByTestId('run-compare-btn').click();
          await page.waitForSelector('[data-testid="compare-results-table"] tbody tr', {
            timeout: 30_000,
          });
          rows = await page.locator('[data-testid="compare-results-table"] tbody tr').count();
        } finally {
          const closeBtn = page.getByRole('button', { name: 'Закрыть сравнение' });
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click();
          }
        }

        // Test Alerts modal
        await page.getByTestId('open-alerts-btn').click();
        await page.waitForSelector('[data-testid="alerts-modal"]', { timeout: 5_000 });
        await page.getByTestId('add-alert-btn').click();
        await page.getByRole('button', { name: 'Закрыть алерты' }).click();

        return { compareRows: rows, splitChartRendered: true, alertCreated: true };
      }),
    );

    checks.push(
      await runCheck('Strategy Lab: open sandbox modal, test template & capture screenshot', async () => {
        await page.getByTestId('sidebar-tab-strategies').click();
        await page.getByTestId('open-strategy-lab-btn').click();
        try {
          await page.waitForSelector('[data-testid="strategy-lab-modal"]', { timeout: 5_000 });
          await page.getByTestId('strategy-lab-test-btn').click();
          await page.waitForSelector('[data-testid="strategy-lab-result"]', { timeout: 25_000 });
          await sleep(250);

          const labShot = resolve(REPORT_DIR, 'desktop-strategy-lab.png');
          await page.screenshot({ path: labShot, fullPage: false });
          screenshots.push(labShot);
          const text = await page.locator('[data-testid="strategy-lab-result"]').textContent();
          if (!text || !text.includes('100% OK')) {
            throw new Error(`Unexpected sandbox result: ${text}`);
          }
          return { sandboxVerified: true };
        } finally {
          const closeBtn = page.getByRole('button', { name: 'Закрыть Strategy Lab' });
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click();
          }
        }
      }),
    );

    checks.push(
      await runCheck('Phase 6: Optional AI Research Assistant modal & human-confirmation flow', async () => {
        await page.getByTestId('open-ai-assistant-btn').click();
        try {
          await page.waitForSelector('[data-testid="ai-assistant-modal"]', { timeout: 5_000 });
          await page.getByTestId('ai-tab-draft').click();
          await page.getByTestId('ai-run-btn').click();
          await page.waitForSelector('[data-testid="ai-response-card"]', { timeout: 10_000 });
          await sleep(250);

          const aiShot = resolve(REPORT_DIR, 'desktop-ai-assistant.png');
          await page.screenshot({ path: aiShot, fullPage: false });
          screenshots.push(aiShot);
          return { aiDraftRendered: true };
        } finally {
          const closeBtn = page.getByRole('button', { name: 'Закрыть ИИ-ассистент' });
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click();
          }
        }
      }),
    );

    checks.push(
      await runCheck('Phase 7A: Security Vault (Read-Only), Kill Switch & Audit Log modal', async () => {
        await page.getByTestId('open-security-btn').click();
        try {
          await page.waitForSelector('[data-testid="security-modal"]', { timeout: 5_000 });
          await page.getByTestId('security-apikey-input').fill('UI_QA_READ_ONLY_KEY_1234');
          await page.getByTestId('security-apisecret-input').fill('UI_QA_SECRET_KEY_9999');
          await page.getByTestId('security-connect-btn').click();
          await page.waitForSelector('[data-testid="security-connection-item"]', { timeout: 5_000 });
          await sleep(200);

          const secShot = resolve(REPORT_DIR, 'desktop-security-vault.png');
          await page.screenshot({ path: secShot, fullPage: false });
          screenshots.push(secShot);

          // Clean up test key
          await page.getByRole('button', { name: 'Удалить ключ' }).first().click();
          await sleep(150);
          return { readOnlyVaultRendered: true };
        } finally {
          const closeBtn = page.getByRole('button', { name: 'Закрыть панель безопасности' });
          if (await closeBtn.isVisible().catch(() => false)) {
            await closeBtn.click();
          }
        }
      }),
    );

    checks.push(
      await runCheck('Light theme switch & visual capture', async () => {
        await page.getByRole('button', { name: 'Настройки графика' }).click();
        await page.getByRole('button', { name: 'Светлая' }).click();
        await page.getByRole('button', { name: 'Готово' }).click();
        await sleep(250);

        const isDark = await page.evaluate(() =>
          document.documentElement.classList.contains('dark'),
        );
        if (isDark) throw new Error('Expected light mode (no .dark class on <html>)');

        const shot = resolve(REPORT_DIR, 'desktop-light.png');
        await page.screenshot({ path: shot, fullPage: false });
        screenshots.push(shot);

        // Restore system/dark mode for mobile shot
        await page.getByRole('button', { name: 'Настройки графика' }).click();
        await page.getByRole('button', { name: 'Система' }).click();
        await page.getByRole('button', { name: 'Готово' }).click();
        return { switchedToLight: true };
      }),
    );

    checks.push(
      await runCheck('Mobile viewport (390x844) layout & no horizontal overflow', async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await sleep(300);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 2,
        );
        const shot = resolve(REPORT_DIR, 'mobile-dark.png');
        await page.screenshot({ path: shot, fullPage: false });
        screenshots.push(shot);
        if (overflow) throw new Error('Horizontal overflow detected on 390px mobile viewport');
        return { horizontalOverflow: false };
      }),
    );

    checks.push(
      await runCheck('Zero console errors, page errors, and failed API calls', async () => {
        if (consoleErrors.length > 0 || pageErrors.length > 0 || failedApiRequests.length > 0) {
          throw new Error(
            `Errors detected: console=${consoleErrors.length}, page=${pageErrors.length}, api=${failedApiRequests.length}`,
          );
        }
        return { clean: true };
      }),
    );

    await context.close();
  } finally {
    if (browser) await browser.close();
    killTree(webServer);
    killTree(apiServer);
  }

  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  const report = {
    timestamp: new Date().toISOString(),
    browser: executablePath,
    summary: { total: checks.length, passed, failed },
    consoleErrors,
    pageErrors,
    failedApiRequests,
    screenshots,
    checks,
  };

  await writeFile(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(`UI QA complete: ${passed}/${checks.length} passed. Report: ${REPORT_PATH}`);
  for (const c of checks) {
    console.log(
      `  [${c.status.toUpperCase()}] ${c.name} (${c.durationMs}ms)${c.error ? ` — ${c.error}` : ''}`,
    );
  }

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
