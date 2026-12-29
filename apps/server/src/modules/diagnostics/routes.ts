import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DiagnosticLogger } from '../../shared/diagnosticLogger.js';

const clientEventSchema = z.object({
  level: z.enum(['info', 'warn', 'error']).default('warn'),
  event: z.string().trim().min(1).max(120),
  durationMs: z.number().optional(),
  details: z.record(z.unknown()).optional(),
});

export function registerDiagnosticsRoutes(
  app: FastifyInstance,
  diagLogger: DiagnosticLogger,
): void {
  app.get('/api/v1/diagnostics/recent', async () => {
    return {
      logFile: diagLogger.getLogFilePath(),
      events: diagLogger.getRecent(100),
    };
  });

  app.post('/api/v1/diagnostics/client-event', async (request) => {
    const parsed = clientEventSchema.safeParse(request.body);
    if (parsed.success) {
      diagLogger.log({
        level: parsed.data.level,
        source: 'client',
        event: parsed.data.event,
        durationMs: parsed.data.durationMs,
        details: parsed.data.details,
      });
    }
    return { ok: true };
  });
}
