import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type DiagnosticLevel = 'info' | 'warn' | 'error';

export interface DiagnosticEvent {
  ts: string;
  level: DiagnosticLevel;
  source: 'server' | 'upstream' | 'paper' | 'backtest' | 'client';
  event: string;
  durationMs?: number;
  details?: Record<string, unknown>;
}

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB auto-rotation

/**
 * Structured JSONL diagnostic logger writing to data/logs/ots-diagnostics.jsonl
 * so both developers and AI agents can inspect real latencies, WS/REST failures, and runtime events.
 */
export class DiagnosticLogger {
  private readonly logPath: string | null;
  private readonly memoryRing: DiagnosticEvent[] = [];

  constructor(dataDir?: string | null) {
    this.logPath = dataDir ? join(dataDir, 'logs', 'ots-diagnostics.jsonl') : null;
    if (this.logPath) {
      try {
        mkdirSync(dirname(this.logPath), { recursive: true });
      } catch {
        // Ignore directory creation errors
      }
    }
  }

  public log(entry: Omit<DiagnosticEvent, 'ts'>): void {
    const full: DiagnosticEvent = {
      ts: new Date().toISOString(),
      ...entry,
    };

    this.memoryRing.push(full);
    if (this.memoryRing.length > 300) {
      this.memoryRing.shift();
    }

    if (!this.logPath) return;

    try {
      if (existsSync(this.logPath)) {
        const size = statSync(this.logPath).size;
        if (size >= MAX_LOG_BYTES) {
          renameSync(this.logPath, `${this.logPath}.1`);
        }
      }
      appendFileSync(this.logPath, `${JSON.stringify(full)}\n`, 'utf8');
    } catch {
      // Never crash application due to logging I/O
    }
  }

  public getRecent(limit = 100): DiagnosticEvent[] {
    if (this.memoryRing.length > 0) {
      return this.memoryRing.slice(-limit).reverse();
    }
    if (!this.logPath || !existsSync(this.logPath)) return [];
    try {
      const lines = readFileSync(this.logPath, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .slice(-limit);
      return lines
        .map((l) => JSON.parse(l) as DiagnosticEvent)
        .reverse();
    } catch {
      return [];
    }
  }

  public getLogFilePath(): string | null {
    return this.logPath;
  }
}
