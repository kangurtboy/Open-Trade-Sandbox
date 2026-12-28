import {
  MARKET_IDS,
  type ConnectReadOnlyExchangeResponse,
  type ExchangeAccountSnapshotResponse,
  type SecurityStatusResponse,
} from '@ots/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { SecurityAndAccountsService } from './service.js';

const connectSchema = z.object({
  market: z.enum(MARKET_IDS),
  label: z.string().trim().min(2).max(60),
  apiKey: z.string().trim().min(8).max(200),
  apiSecret: z.string().trim().min(8).max(200),
});

const killSwitchSchema = z
  .object({
    reason: z.string().trim().max(200).optional(),
  })
  .optional();

export function registerSecurityRoutes(
  app: FastifyInstance,
  securityService: SecurityAndAccountsService,
): void {
  app.get('/api/v1/security/status', async (): Promise<SecurityStatusResponse> => {
    return securityService.getSecurityStatus();
  });

  app.post('/api/v1/security/kill-switch/engage', async (request): Promise<SecurityStatusResponse> => {
    const parsed = killSwitchSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('BAD_REQUEST', 'Invalid kill switch payload', parsed.error.flatten());
    }
    return securityService.engageKillSwitch(parsed.data?.reason);
  });

  app.post('/api/v1/security/kill-switch/reset', async (): Promise<SecurityStatusResponse> => {
    return securityService.resetKillSwitch();
  });

  app.post(
    '/api/v1/exchange-accounts/connect',
    async (request): Promise<ConnectReadOnlyExchangeResponse> => {
      const parsed = connectSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError(
          'BAD_REQUEST',
          'Invalid read-only exchange connection payload',
          parsed.error.flatten(),
        );
      }
      const connection = securityService.connectReadOnly(parsed.data);
      return { connection };
    },
  );

  app.get(
    '/api/v1/exchange-accounts/:id/snapshot',
    async (request): Promise<ExchangeAccountSnapshotResponse> => {
      const { id } = request.params as { id: string };
      return securityService.fetchSnapshot(id);
    },
  );

  app.delete('/api/v1/exchange-accounts/:id', async (request): Promise<{ deleted: boolean }> => {
    const { id } = request.params as { id: string };
    return { deleted: securityService.revokeConnection(id) };
  });
}
