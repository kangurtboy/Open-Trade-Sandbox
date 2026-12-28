import crypto from 'node:crypto';

export interface StoredSecretRecord {
  apiKey: string;
  apiSecret: string;
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Server-side AES-256-GCM encrypted secret vault.
 * Secrets are never returned to clients and never logged in plaintext.
 */
export class EncryptedSecretVault {
  private readonly key: Buffer;
  public readonly vaultMode: 'env-master-key' | 'ephemeral-session-key';
  private readonly store = new Map<string, string>();

  constructor(masterKeyEnv?: string) {
    if (masterKeyEnv && masterKeyEnv.trim().length >= 16) {
      this.key = crypto.scryptSync(masterKeyEnv.trim(), 'ots-vault-salt-v1', 32);
      this.vaultMode = 'env-master-key';
    } else {
      this.key = crypto.randomBytes(32);
      this.vaultMode = 'ephemeral-session-key';
    }
  }

  public encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  public decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 3) {
      throw new Error('Corrupted vault payload format');
    }
    const [ivHex, tagHex, dataHex] = parts as [string, string, string];
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(dataHex, 'hex');

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  }

  public setSecret(id: string, record: StoredSecretRecord): void {
    const serialized = JSON.stringify(record);
    this.store.set(id, this.encrypt(serialized));
  }

  public getSecret(id: string): StoredSecretRecord | null {
    const payload = this.store.get(id);
    if (!payload) return null;
    const raw = this.decrypt(payload);
    return JSON.parse(raw) as StoredSecretRecord;
  }

  public deleteSecret(id: string): boolean {
    return this.store.delete(id);
  }

  public exportEncryptedEntries(): Record<string, string> {
    return Object.fromEntries(this.store.entries());
  }

  public importEncryptedEntries(entries: Record<string, string>): void {
    for (const [id, payload] of Object.entries(entries)) {
      this.store.set(id, payload);
    }
  }
}
