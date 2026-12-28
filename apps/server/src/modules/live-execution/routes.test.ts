import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { buildIdempotentClientOrderId } from '../../providers/exchange-account/liveExecutionClient.js';

describe('Phase 7B Autonomous Runner, Idempotency & Persistence', () => {
  it('blocks LIVE jobs when OTS_ENABLE_LIVE_TRADING is false, runs DEMO jobs, halts on Kill Switch, and persists custom strategies across restarts', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ots-persist-test-'));

    try {
      const app1 = await createApp({ logger: false, dataDir: tempDir, liveTradingEnabled: false });
      try {
        // 1. Deterministic clientOrderId
        const id1 = buildIdempotentClientOrderId('job-1', 1_700_000_000, 'BUY');
        const id2 = buildIdempotentClientOrderId('job-1', 1_700_000_000, 'BUY');
        expect(id1).toBe(id2);
        expect(id1).toMatch(/^ots_/);

        // 2. LIVE job must be rejected when liveTradingEnabled=false
        const liveBlocked = await app1.inject({
          method: 'POST',
          url: '/api/v1/runner/jobs/start',
          payload: {
            mode: 'LIVE',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '1h',
            params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 5,
              slippageBps: 2,
              useExchangeFunding: true,
              riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
          },
        });
        expect(liveBlocked.statusCode).toBe(400);

        // 3. DEMO autonomous job starts cleanly
        const demoStart = await app1.inject({
          method: 'POST',
          url: '/api/v1/runner/jobs/start',
          payload: {
            mode: 'DEMO',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbol: 'BTCUSDT',
            timeframe: '1h',
            params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 5,
              slippageBps: 2,
              useExchangeFunding: true,
              riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
          },
        });
        expect(demoStart.statusCode).toBe(200);
        expect(demoStart.json().job.status).toBe('running');

        // 4. Reconcile endpoint works
        const recRes = await app1.inject({ method: 'POST', url: '/api/v1/runner/reconcile' });
        expect(recRes.statusCode).toBe(200);
        expect(recRes.json().lastReconciledAt).toBeTruthy();

        // 5. Kill Switch halts autonomous runner jobs immediately
        await app1.inject({ method: 'POST', url: '/api/v1/security/kill-switch/engage' });
        const afterKs = await app1.inject({ method: 'GET', url: '/api/v1/runner/status' });
        expect(afterKs.json().jobs[0].status).toBe('halted_by_kill_switch');

        // 6. Save a custom strategy in Strategy Lab to test disk persistence
        const saveLab = await app1.inject({
          method: 'POST',
          url: '/api/v1/strategy-lab/save',
          payload: {
            name: 'Persisted Custom Algo',
            summary: 'Survives restart',
            code: 'function onCandle(ctx) { if (ctx.index === 5) ctx.emit("ENTER_LONG", "test"); }',
          },
        });
        expect(saveLab.statusCode).toBe(200);
      } finally {
        await app1.close();
      }

      // 7. Boot a second fresh server instance pointing to the same dataDir
      const app2 = await createApp({ logger: false, dataDir: tempDir, liveTradingEnabled: false });
      try {
        const listRes = await app2.inject({ method: 'GET', url: '/api/v1/strategy-lab/list' });
        expect(listRes.statusCode).toBe(200);
        const names = (listRes.json().customStrategies as { name: string }[]).map((s) => s.name);
        expect(names).toContain('Persisted Custom Algo');

        // Kill Switch state also persisted across restart!
        const secRes = await app2.inject({ method: 'GET', url: '/api/v1/security/status' });
        expect(secRes.json().killSwitch.engaged).toBe(true);
      } finally {
        await app2.close();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
