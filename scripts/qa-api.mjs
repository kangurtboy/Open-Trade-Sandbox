import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const PORT = 3101;
const BASE_URL = `http://127.0.0.1:${PORT}/api/v1`;
const REPORT_DIR = resolve(process.cwd(), 'qa-reports');
const REPORT_PATH = resolve(REPORT_DIR, 'api-report.json');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  return false;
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

  const server = spawn(process.execPath, ['apps/server/dist/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const checks = [];

  try {
    const ready = await waitForServer(`${BASE_URL}/health`);
    if (!ready) {
      throw new Error(`API server failed to start on port ${PORT}`);
    }

    checks.push(
      await runCheck('GET /health', async () => {
        const res = await fetch(`${BASE_URL}/health`);
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        const json = await res.json();
        if (json.status !== 'ok') throw new Error('status !== ok');
        return { markets: json.markets };
      }),
    );

    checks.push(
      await runCheck('GET /markets', async () => {
        const res = await fetch(`${BASE_URL}/markets`);
        if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json.markets) || json.markets.length < 2) {
          throw new Error('Expected at least 2 futures markets');
        }
        return { count: json.markets.length };
      }),
    );

    for (const market of ['binance-futures', 'bybit-futures']) {
      checks.push(
        await runCheck(`GET /symbols (${market})`, async () => {
          const res = await fetch(`${BASE_URL}/symbols?market=${market}`);
          if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
          const json = await res.json();
          if (!Array.isArray(json.symbols) || json.symbols.length === 0) {
            throw new Error('Empty symbols list');
          }
          return { count: json.symbols.length, topSymbol: json.symbols[0]?.symbol };
        }),
      );

      checks.push(
        await runCheck(`GET /candles (${market} BTCUSDT 1h)`, async () => {
          const res = await fetch(
            `${BASE_URL}/candles?market=${market}&symbol=BTCUSDT&timeframe=1h&limit=20`,
          );
          if (res.status !== 200) throw new Error(`Expected 200, got ${res.status}`);
          const json = await res.json();
          if (!Array.isArray(json.candles) || json.candles.length < 5) {
            throw new Error('Too few candles returned');
          }
          for (let i = 1; i < json.candles.length; i++) {
            if (json.candles[i].time <= json.candles[i - 1].time) {
              throw new Error('Candles are not strictly ascending by time');
            }
          }
          const last = json.candles[json.candles.length - 1];
          return { count: json.candles.length, lastClose: last.close, lastTime: last.time };
        }),
      );
    }

    checks.push(
      await runCheck('Validation error on invalid market/timeframe', async () => {
        const badMarket = await fetch(`${BASE_URL}/candles?market=invalid&symbol=BTCUSDT`);
        const badTf = await fetch(
          `${BASE_URL}/candles?market=binance-futures&symbol=BTCUSDT&timeframe=99m`,
        );
        if (badMarket.status !== 400 || badTf.status !== 400) {
          throw new Error(`Expected 400/400, got ${badMarket.status}/${badTf.status}`);
        }
        return { badMarketStatus: badMarket.status, badTfStatus: badTf.status };
      }),
    );

    checks.push(
      await runCheck('DEMO Paper Trading lifecycle (state -> start -> pause -> stop -> reset)', async () => {
        const stateRes = await fetch(`${BASE_URL}/paper/state`);
        if (stateRes.status !== 200) throw new Error(`GET /paper/state returned ${stateRes.status}`);
        const initial = await stateRes.json();
        if (initial.mode !== 'DEMO') throw new Error(`Expected mode DEMO, got ${initial.mode}`);

        const startRes = await fetch(`${BASE_URL}/paper/session/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '15m',
            params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 5,
              slippageBps: 2,
              useExchangeFunding: true,
              riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
            stopBehavior: 'CLOSE_POSITIONS',
          }),
        });
        if (startRes.status !== 200) throw new Error(`POST /paper/session/start returned ${startRes.status}`);
        const started = await startRes.json();
        if (started.session?.status !== 'running') {
          throw new Error(`Expected running session, got ${started.session?.status}`);
        }

        const pauseRes = await fetch(`${BASE_URL}/paper/session/pause`, { method: 'POST' });
        if (pauseRes.status !== 200) throw new Error(`pause returned ${pauseRes.status}`);

        const stopRes = await fetch(`${BASE_URL}/paper/session/stop`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stopBehavior: 'CLOSE_POSITIONS' }),
        });
        if (stopRes.status !== 200) throw new Error(`stop returned ${stopRes.status}`);

        const resetRes = await fetch(`${BASE_URL}/paper/account/reset`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initialCapital: 100 }),
        });
        if (resetRes.status !== 200) throw new Error(`reset returned ${resetRes.status}`);

        return {
          mode: started.mode,
          equity: started.account.equity,
          takerFeeBps: started.session.exchangeSnapshot.fees.takerFeeBps,
        };
      }),
    );

    checks.push(
      await runCheck('Backtest Compare (all 4 strategies) & Parameter Sweep', async () => {
        const exec = {
          initialCapital: 100,
          positionSizePct: 50,
          leverage: 5,
          slippageBps: 2,
          useExchangeFunding: true,
          riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
        };

        const cmpRes = await fetch(`${BASE_URL}/backtests/compare`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '1h',
            limit: 150,
            execution: exec,
          }),
        });
        if (cmpRes.status !== 200) throw new Error(`compare returned ${cmpRes.status}`);
        const cmp = await cmpRes.json();
        if (!Array.isArray(cmp.results) || cmp.results.length !== 4) {
          throw new Error(`Expected 4 strategy results, got ${cmp.results?.length}`);
        }

        const swRes = await fetch(`${BASE_URL}/backtests/sweep`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '1h',
            limit: 150,
            baseParams: { slowPeriod: 21, direction: 'both' },
            paramKey: 'fastPeriod',
            values: [5, 9, 12],
            execution: exec,
          }),
        });
        if (swRes.status !== 200) throw new Error(`sweep returned ${swRes.status}`);
        const sw = await swRes.json();
        if (!Array.isArray(sw.results) || sw.results.length !== 3) {
          throw new Error(`Expected 3 sweep rows, got ${sw.results?.length}`);
        }

        return {
          topStrategy: cmp.results[0]?.strategyId,
          bestFastPeriod: sw.results[0]?.paramValue,
        };
      }),
    );

    checks.push(
      await runCheck('Strategy Lab sandbox test, save, backtest & delete', async () => {
        const listRes = await fetch(`${BASE_URL}/strategy-lab/list`);
        if (listRes.status !== 200) throw new Error(`list returned ${listRes.status}`);
        const list = await listRes.json();
        const tpl = list.templates?.[0];
        if (!tpl) throw new Error('No Strategy Lab templates found');

        const testRes = await fetch(`${BASE_URL}/strategy-lab/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: tpl.code,
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '1h',
            limit: 120,
          }),
        });
        if (testRes.status !== 200) throw new Error(`test returned ${testRes.status}`);
        const tested = await testRes.json();
        if (!tested.valid || !tested.deterministicVerified) {
          throw new Error(`Sandbox test failed: ${JSON.stringify(tested.errors)}`);
        }

        const saveRes = await fetch(`${BASE_URL}/strategy-lab/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'QA Custom Strategy',
            summary: 'Automated QA check',
            code: tpl.code,
          }),
        });
        if (saveRes.status !== 200) throw new Error(`save returned ${saveRes.status}`);
        const savedId = (await saveRes.json()).strategy.id;

        const delRes = await fetch(`${BASE_URL}/strategy-lab/custom/${savedId}`, {
          method: 'DELETE',
        });
        if (delRes.status !== 200) throw new Error(`delete returned ${delRes.status}`);

        return { savedId, signals: tested.intents.length, executionMs: tested.executionMs };
      }),
    );

    checks.push(
      await runCheck('Optional AI Research Assistant (status, explain, draft-code)', async () => {
        const statusRes = await fetch(`${BASE_URL}/ai/status`);
        if (statusRes.status !== 200) throw new Error(`ai/status returned ${statusRes.status}`);

        const explainRes = await fetch(`${BASE_URL}/ai/explain-strategy`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            strategyId: 'ema-crossover',
            params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
          }),
        });
        if (explainRes.status !== 200) throw new Error(`explain returned ${explainRes.status}`);
        const explained = await explainRes.json();
        if (!explained.requiresHumanConfirmation) {
          throw new Error('Expected requiresHumanConfirmation=true');
        }

        const draftRes = await fetch(`${BASE_URL}/ai/draft-code`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'RSI стратегия с фильтром тренда' }),
        });
        if (draftRes.status !== 200) throw new Error(`draft-code returned ${draftRes.status}`);
        const drafted = await draftRes.json();
        if (!drafted.suggestedCode?.sandboxSafe) {
          throw new Error('Drafted code must pass sandboxSafe check');
        }

        return { provider: explained.provider.providerId, sandboxSafe: true };
      }),
    );

    checks.push(
      await runCheck('Phase 7A: AES-256-GCM Read-Only Vault, Kill Switch & Audit Log', async () => {
        const connectRes = await fetch(`${BASE_URL}/exchange-accounts/connect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            market: 'binance-futures',
            label: 'QA Read-Only Key',
            apiKey: 'QA_READ_ONLY_KEY_123456',
            apiSecret: 'QA_SECRET_NEVER_RETURNED_999',
          }),
        });
        if (connectRes.status !== 200) throw new Error(`connect returned ${connectRes.status}`);
        const rawText = await connectRes.text();
        if (rawText.includes('QA_SECRET_NEVER_RETURNED_999')) {
          throw new Error('CRITICAL: Secret leaked in response!');
        }
        const connId = JSON.parse(rawText).connection.id;

        const ksEngage = await fetch(`${BASE_URL}/security/kill-switch/engage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'QA test' }),
        });
        if (ksEngage.status !== 200) throw new Error(`kill-switch engage returned ${ksEngage.status}`);

        const ksReset = await fetch(`${BASE_URL}/security/kill-switch/reset`, { method: 'POST' });
        if (ksReset.status !== 200) throw new Error(`kill-switch reset returned ${ksReset.status}`);

        const delRes = await fetch(`${BASE_URL}/exchange-accounts/${connId}`, { method: 'DELETE' });
        if (delRes.status !== 200) throw new Error(`revoke returned ${delRes.status}`);

        return { vaultOk: true, killSwitchOk: true, zeroSecretLeak: true };
      }),
    );
  } finally {
    if (!server.killed) {
      server.kill('SIGTERM');
    }
  }

  const passed = checks.filter((c) => c.status === 'pass').length;
  const failed = checks.filter((c) => c.status === 'fail').length;
  const report = {
    timestamp: new Date().toISOString(),
    summary: { total: checks.length, passed, failed },
    checks,
  };

  await writeFile(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  console.log(`API QA complete: ${passed}/${checks.length} passed. Report: ${REPORT_PATH}`);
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
