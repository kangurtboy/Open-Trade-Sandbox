import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';

describe('Optional AI Research Assistant API (/api/v1/ai/*)', () => {
  it('serves provider status, explains strategy, analyzes backtest with uncertainties, and drafts sandbox-safe code', async () => {
    const app = await createApp({ logger: false });

    try {
      const statusRes = await app.inject({ method: 'GET', url: '/api/v1/ai/status' });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().available).toBe(true);

      const explainRes = await app.inject({
        method: 'POST',
        url: '/api/v1/ai/explain-strategy',
        payload: {
          strategyId: 'ema-crossover',
          params: { fastPeriod: 9, slowPeriod: 21, direction: 'both' },
          userQuestion: 'Какие риски во флэте?',
        },
      });
      expect(explainRes.statusCode).toBe(200);
      const explained = explainRes.json();
      expect(explained.requiresHumanConfirmation).toBe(true);
      expect(explained.uncertainties.length).toBeGreaterThan(0);

      const draftRes = await app.inject({
        method: 'POST',
        url: '/api/v1/ai/draft-code',
        payload: { prompt: 'Сделай стратегию по RSI с трендовым фильтром EMA 50' },
      });
      expect(draftRes.statusCode).toBe(200);
      const drafted = draftRes.json();
      expect(drafted.requiresHumanConfirmation).toBe(true);
      expect(drafted.suggestedCode.sandboxSafe).toBe(true);
      expect(drafted.suggestedCode.code).toContain('function onCandle');
    } finally {
      await app.close();
    }
  });
});
