import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { EncryptedSecretVault, maskApiKey } from './vault.js';

describe('Phase 7A Security Foundation (AES-256-GCM Vault, Read-Only Connections, Kill Switch, Audit Log)', () => {
  it('encrypts/decrypts secrets with AES-256-GCM and rejects tampered ciphertext', () => {
    const vault = new EncryptedSecretVault('super-secret-master-key-for-test');
    expect(vault.vaultMode).toBe('env-master-key');

    const encrypted = vault.encrypt('my-binance-secret-123');
    expect(encrypted).not.toContain('my-binance-secret-123');
    expect(vault.decrypt(encrypted)).toBe('my-binance-secret-123');

    // Tamper with ciphertext -> auth tag verification must fail
    const parts = encrypted.split(':');
    const tampered = `${parts[0]}:${parts[1]}:ff${parts[2]!.slice(2)}`;
    expect(() => vault.decrypt(tampered)).toThrow();

    expect(maskApiKey('ABCDEFGHIJKL1234')).toBe('ABCD••••1234');
  });

  it('stores READ_ONLY keys without leaking secrets, enforces Kill Switch, and records immutable audit log', async () => {
    const app = await createApp({ logger: false });

    try {
      const apiKey = 'TEST_READ_ONLY_KEY_987654';
      const apiSecret = 'SUPER_PRIVATE_SECRET_DO_NOT_LEAK';

      const connectRes = await app.inject({
        method: 'POST',
        url: '/api/v1/exchange-accounts/connect',
        payload: {
          market: 'binance-futures',
          label: 'Binance Portfolio Read-Only',
          apiKey,
          apiSecret,
        },
      });
      expect(connectRes.statusCode).toBe(200);
      const bodyStr = connectRes.body;
      expect(bodyStr).not.toContain(apiKey);
      expect(bodyStr).not.toContain(apiSecret);

      const conn = connectRes.json().connection;
      expect(conn.permissionMode).toBe('READ_ONLY');
      expect(conn.apiKeyMasked).toBe('TEST••••7654');

      // Engage Kill Switch
      const ksRes = await app.inject({
        method: 'POST',
        url: '/api/v1/security/kill-switch/engage',
        payload: { reason: 'Emergency test halt' },
      });
      expect(ksRes.statusCode).toBe(200);
      expect(ksRes.json().killSwitch.engaged).toBe(true);
      expect(ksRes.json().liveTradingEnabled).toBe(false);

      // Starting a DEMO session while Kill Switch is engaged must be blocked (400)
      const blockedStart = await app.inject({
        method: 'POST',
        url: '/api/v1/paper/session/start',
        payload: {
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
            useExchangeFunding: false,
            riskLimits: { maxLeverage: 20, maxPositionSizePct: 100, maxDrawdownPct: 50 },
          },
        },
      });
      expect(blockedStart.statusCode).toBe(400);

      // Reset Kill Switch
      const resetRes = await app.inject({
        method: 'POST',
        url: '/api/v1/security/kill-switch/reset',
      });
      expect(resetRes.statusCode).toBe(200);
      expect(resetRes.json().killSwitch.engaged).toBe(false);

      // Revoke key
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/v1/exchange-accounts/${conn.id}`,
      });
      expect(delRes.statusCode).toBe(200);
      expect(delRes.json().deleted).toBe(true);

      // Verify audit log recorded all actions
      const statusRes = await app.inject({ method: 'GET', url: '/api/v1/security/status' });
      const actions = (statusRes.json().auditLog as { action: string }[]).map((e) => e.action);
      expect(actions).toContain('READ_ONLY_KEY_STORED');
      expect(actions).toContain('KILL_SWITCH_ENGAGED');
      expect(actions).toContain('KILL_SWITCH_RESET');
      expect(actions).toContain('READ_ONLY_KEY_REVOKED');
    } finally {
      await app.close();
    }
  });
});
