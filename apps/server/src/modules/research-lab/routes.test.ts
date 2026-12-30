import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TIMEFRAMES, type Candle, type MarketId } from '@ots/shared';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import type { MarketDataProvider } from '../../providers/market-data/types.js';
import { AppError } from '../../shared/errors.js';

function makeSyntheticCandles(count: number, seedOffset = 0): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const price = 100 + seedOffset + Math.sin(i * 0.25) * 8 + Math.cos(i * 0.08) * 3;
    candles.push({
      time: 1_700_000_000 + i * 3600,
      open: price,
      high: price * 1.01,
      low: price * 0.99,
      close: price,
      volume: 150,
    });
  }
  return candles;
}

function createResearchStubProviders(): Map<MarketId, MarketDataProvider> {
  const makeProvider = (id: MarketId, name: string): MarketDataProvider => ({
    info: {
      id,
      exchange: id === 'binance-futures' ? 'binance' : 'bybit',
      name,
      marketType: 'futures',
      contractType: 'linear-perpetual',
      supportedTimeframes: TIMEFRAMES,
      defaultSymbol: 'BTCUSDT',
      status: 'active',
    },
    feeSchedule: {
      makerFeeBps: 2,
      takerFeeBps: 5,
      source: 'Stub VIP 0',
      isPublicBaseTier: true,
    },
    async fetchSymbols() {
      return [];
    },
    async fetchFundingHistory() {
      return [];
    },
    async fetchCandles(params) {
      if (params.symbol === 'FAILUSDT') {
        throw new AppError('UPSTREAM_TIMEOUT', 'Simulated upstream timeout on FAILUSDT');
      }
      const offset = params.symbol === 'ETHUSDT' ? 20 : 0;
      return makeSyntheticCandles(Math.min(params.limit, 180), offset);
    },
  });

  return new Map<MarketId, MarketDataProvider>([
    ['binance-futures', makeProvider('binance-futures', 'Binance USDT-M Futures')],
    ['bybit-futures', makeProvider('bybit-futures', 'Bybit Linear Futures')],
  ]);
}

async function pollCampaignDone(
  app: Awaited<ReturnType<typeof createApp>>,
  campaignId: string,
  timeoutMs = 15_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await app.inject({ method: 'GET', url: `/api/v1/research/campaigns/${campaignId}` });
    const body = res.json();
    if (body.status !== 'running' && body.status !== 'pending') {
      return body;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Campaign ${campaignId} did not finish within ${timeoutMs}ms`);
}

describe('Phase 8B Research Campaign Engine (/api/v1/research/*)', () => {
  it('validates configs, executes a 100-experiment campaign with SHA-256 hashes, isolates per-experiment failures, and recovers after restart without duplicating completed experiments', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'ots-research-test-'));

    try {
      const app1 = await createApp({
        providers: createResearchStubProviders(),
        logger: false,
        dataDir: tempDir,
      });

      let partialCampaignId = '';
      try {
        // 1. Pre-flight validation catches invalid warmup & warns on skipped param combos
        const valRes = await app1.inject({
          method: 'POST',
          url: '/api/v1/research/campaigns/validate',
          payload: {
            name: 'EMA Validation Test',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbols: ['BTCUSDT'],
            timeframes: ['1h'],
            candleLimit: 150,
            parameterGrid: {
              fastPeriod: [5, 10, 25],
              slowPeriod: [15, 20],
            },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 2,
              slippageBps: 2,
              useExchangeFunding: false,
              riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
          },
        });
        expect(valRes.statusCode).toBe(200);
        // fast=25 >= slow=15 and fast=25 >= slow=20 are skipped -> 4 valid combos remain
        expect(valRes.json().valid).toBe(true);
        expect(valRes.json().totalCombinations).toBe(4);
        expect(valRes.json().warnings.length).toBeGreaterThan(0);

        // 2. Run a 100-experiment campaign (2 symbols * 2 timeframes * 5 fast * 5 slow = 100)
        const create100 = await app1.inject({
          method: 'POST',
          url: '/api/v1/research/campaigns',
          payload: {
            name: '100-Experiment Matrix',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbols: ['BTCUSDT', 'ETHUSDT'],
            timeframes: ['15m', '1h'],
            candleLimit: 160,
            parameterGrid: {
              fastPeriod: [3, 5, 7, 9, 11],
              slowPeriod: [15, 20, 25, 30, 35],
            },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 2,
              slippageBps: 2,
              excludeFormingCandle: true,
              useExchangeFunding: false,
              riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 80 },
            },
            autoStart: true,
          },
        });
        expect(create100.statusCode).toBe(200);
        const cmp100Id = create100.json().id as string;
        const done100 = await pollCampaignDone(app1, cmp100Id);
        expect(done100.status).toBe('completed');
        expect(done100.totalExperiments).toBe(100);
        expect(done100.completedCount).toBe(100);
        expect(done100.failedCount).toBe(0);
        expect(done100.experiments[0].datasetHash).toMatch(/^[a-f0-9]{16}$/);
        expect(done100.experiments[0].metrics.sortinoRatio !== undefined).toBe(true);

        // Fetch immutable experiment detail
        const expDetail = await app1.inject({
          method: 'GET',
          url: `/api/v1/research/campaigns/${cmp100Id}/experiments/EXP-0001`,
        });
        expect(expDetail.statusCode).toBe(200);
        expect(expDetail.json().snapshot.symbol).toBe('BTCUSDT');
        expect(expDetail.json().equityCurve.length).toBeGreaterThan(10);

        // 3. Failure isolation: BTCUSDT succeeds, FAILUSDT times out -> completed_with_errors
        const failIsoRes = await app1.inject({
          method: 'POST',
          url: '/api/v1/research/campaigns',
          payload: {
            name: 'Failure Isolation Check',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbols: ['BTCUSDT', 'FAILUSDT'],
            timeframes: ['1h'],
            candleLimit: 120,
            parameterGrid: { fastPeriod: [5], slowPeriod: [15] },
            maxRetries: 0,
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 2,
              slippageBps: 2,
              useExchangeFunding: false,
              riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
            autoStart: true,
          },
        });
        expect(failIsoRes.statusCode).toBe(200);
        partialCampaignId = failIsoRes.json().id as string;
        const doneFailIso = await pollCampaignDone(app1, partialCampaignId);
        expect(doneFailIso.status).toBe('completed_with_errors');
        expect(doneFailIso.completedCount).toBe(1);
        expect(doneFailIso.failedCount).toBe(1);
        expect(doneFailIso.errors[0].category).toBe('DATA');
        expect(doneFailIso.errors[0].experimentId).toBe('EXP-0002');

        // 4. Cancel a pending campaign cleanly
        const cancelTarget = await app1.inject({
          method: 'POST',
          url: '/api/v1/research/campaigns',
          payload: {
            name: 'Cancel Test',
            strategyId: 'ema-crossover',
            market: 'binance-futures',
            symbols: ['BTCUSDT'],
            timeframes: ['1h'],
            candleLimit: 120,
            parameterGrid: { fastPeriod: [5], slowPeriod: [15] },
            execution: {
              initialCapital: 100,
              positionSizePct: 50,
              leverage: 2,
              slippageBps: 2,
              useExchangeFunding: false,
              riskLimits: { maxLeverage: 10, maxPositionSizePct: 100, maxDrawdownPct: 50 },
            },
            autoStart: false,
          },
        });
        const cancelId = cancelTarget.json().id as string;
        const cancelled = await app1.inject({
          method: 'POST',
          url: `/api/v1/research/campaigns/${cancelId}/cancel`,
        });
        expect(cancelled.statusCode).toBe(200);
        expect(cancelled.json().status).toBe('cancelled');
      } finally {
        await app1.close();
      }

      // 5. Simulate unexpected crash mid-run on disk and verify restart recovery + non-duplicate resume!
      const manifestPath = join(tempDir, 'research', 'campaigns', partialCampaignId, 'manifest.json');
      const diskManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      diskManifest.status = 'running';
      diskManifest.experiments[1].status = 'running';
      writeFileSync(manifestPath, JSON.stringify(diskManifest, null, 2), 'utf8');

      const app2 = await createApp({
        providers: createResearchStubProviders(),
        logger: false,
        dataDir: tempDir,
      });
      try {
        const recovered = await app2.inject({
          method: 'GET',
          url: `/api/v1/research/campaigns/${partialCampaignId}`,
        });
        expect(recovered.statusCode).toBe(200);
        expect(recovered.json().status).toBe('partially_completed');
        expect(recovered.json().experiments[0].status).toBe('completed');
        expect(recovered.json().experiments[0].attempts).toBe(1);
        expect(recovered.json().experiments[1].status).toBe('pending');

        // Resuming MUST NOT re-execute EXP-0001 (attempts remains 1!)
        await app2.inject({
          method: 'POST',
          url: `/api/v1/research/campaigns/${partialCampaignId}/start`,
        });
        const afterResume = await pollCampaignDone(app2, partialCampaignId);
        expect(afterResume.experiments[0].attempts).toBe(1);
        expect(afterResume.experiments[1].attempts).toBe(2);

        const dash = await app2.inject({ method: 'GET', url: '/api/v1/research/dashboard' });
        expect(dash.statusCode).toBe(200);
        expect(dash.json().stats.totalCampaigns).toBe(3);
        expect(dash.json().stats.totalExperimentsRun).toBe(102);

        // 6. Phase 8C Evidence-Based AI Analyst on the 100-experiment campaign
        const cmp100 = (dash.json().campaigns as { id: string; totalExperiments: number }[]).find(
          (c) => c.totalExperiments === 100,
        )!;
        const aiRes = await app2.inject({
          method: 'POST',
          url: `/api/v1/research/campaigns/${cmp100.id}/analyze`,
        });
        expect(aiRes.statusCode).toBe(200);
        const aiReport = aiRes.json();
        expect(aiReport.datasetSummary.completedExperiments).toBe(100);
        expect(
          aiReport.datasetSummary.profitableExperiments + aiReport.datasetSummary.losingExperiments,
        ).toBe(100);
        expect(aiReport.bySymbol).toHaveLength(2);
        expect(aiReport.byTimeframe).toHaveLength(2);
        expect(aiReport.observedFacts.length).toBeGreaterThan(0);
        expect(aiReport.observedFacts[0].experimentIds[0]).toMatch(/^EXP-\d{4}$/);
        expect(aiReport.confidence.criteria.length).toBeGreaterThanOrEqual(3);
        expect(aiReport.disclaimer).toContain('Live Trading');

        // Persisted AI report can be fetched via GET
        const aiGet = await app2.inject({
          method: 'GET',
          url: `/api/v1/research/campaigns/${cmp100.id}/ai-report`,
        });
        expect(aiGet.statusCode).toBe(200);
        expect(aiGet.json().campaignId).toBe(cmp100.id);
      } finally {
        await app2.close();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
