import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Lightweight atomic JSON persistence store for server state.
 * Uses write-to-temp + rename to avoid partial/corrupted files on crash.
 */
export class JsonFileStore<T> {
  private readonly filePath: string | null;

  constructor(dataDir: string | null | undefined, filename: string) {
    this.filePath = dataDir ? join(dataDir, filename) : null;
  }

  public load(): T | null {
    if (!this.filePath) return null;
    try {
      const raw = readFileSync(this.filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  public save(data: T): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      renameSync(tmpPath, this.filePath);
    } catch {
      // Non-fatal persistence error should not crash trading loop
    }
  }
}
