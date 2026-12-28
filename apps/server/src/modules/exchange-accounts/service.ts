import type {
  AuditLogCategory,
  AuditLogEntry,
  AuditLogSeverity,
  ConnectReadOnlyExchangeRequest,
  ExchangeAccountSnapshotResponse,
  ExchangeConnectionMeta,
  KillSwitchState,
  SecurityStatusResponse,
} from '@ots/shared';
import { fetchReadOnlyAccountSnapshot } from '../../providers/exchange-account/readOnlyClient.js';
import { AppError } from '../../shared/errors.js';
import { JsonFileStore } from '../../shared/stateStore.js';
import { EncryptedSecretVault, maskApiKey } from './vault.js';

interface PersistedSecurityState {
  connections: ExchangeConnectionMeta[];
  encryptedSecrets: Record<string, string>;
  auditLog: AuditLogEntry[];
  killSwitch: KillSwitchState;
  auditSeq: number;
  connSeq: number;
}

export class SecurityAndAccountsService {
  private readonly vault: EncryptedSecretVault;
  private readonly store: JsonFileStore<PersistedSecurityState>;
  private readonly connections = new Map<string, ExchangeConnectionMeta>();
  private readonly auditLog: AuditLogEntry[] = [];
  private killSwitch: KillSwitchState = { engaged: false };
  private auditSeq = 0;
  private connSeq = 0;
  private onKillSwitchEngage?: () => Promise<void>;

  constructor(
    masterKeyEnv?: string,
    private readonly fetchImpl: typeof fetch = fetch,
    dataDir?: string | null,
  ) {
    this.vault = new EncryptedSecretVault(masterKeyEnv);
    this.store = new JsonFileStore<PersistedSecurityState>(dataDir, 'security-state.json');

    const loaded = this.store.load();
    if (loaded) {
      this.killSwitch = loaded.killSwitch ?? { engaged: false };
      this.auditSeq = loaded.auditSeq ?? 0;
      this.connSeq = loaded.connSeq ?? 0;
      if (Array.isArray(loaded.auditLog)) {
        this.auditLog.push(...loaded.auditLog.slice(-200));
      }
      // Restore encrypted connections only when using deterministic env master key
      if (this.vault.vaultMode === 'env-master-key' && Array.isArray(loaded.connections)) {
        for (const c of loaded.connections) {
          this.connections.set(c.id, c);
        }
        if (loaded.encryptedSecrets) {
          this.vault.importEncryptedEntries(loaded.encryptedSecrets);
        }
      }
    }

    this.recordAudit({
      category: 'VAULT',
      action: 'VAULT_INITIALIZED',
      actor: 'system',
      severity: 'info',
      details: `Инициализировано серверное хранилище AES-256-GCM (${this.vault.vaultMode}).`,
    });
  }

  private persist(): void {
    this.store.save({
      connections:
        this.vault.vaultMode === 'env-master-key' ? Array.from(this.connections.values()) : [],
      encryptedSecrets:
        this.vault.vaultMode === 'env-master-key' ? this.vault.exportEncryptedEntries() : {},
      auditLog: this.auditLog.slice(-200),
      killSwitch: this.killSwitch,
      auditSeq: this.auditSeq,
      connSeq: this.connSeq,
    });
  }

  public setKillSwitchHandler(handler: () => Promise<void>): void {
    this.onKillSwitchEngage = handler;
  }

  public isKillSwitchEngaged(): boolean {
    return this.killSwitch.engaged;
  }

  public recordAudit(input: {
    category: AuditLogCategory;
    action: string;
    actor: 'user' | 'system';
    severity: AuditLogSeverity;
    details: string;
  }): AuditLogEntry {
    this.auditSeq += 1;
    const entry: AuditLogEntry = {
      id: `audit-${this.auditSeq}`,
      seq: this.auditSeq,
      time: new Date().toISOString(),
      category: input.category,
      action: input.action,
      actor: input.actor,
      severity: input.severity,
      details: input.details,
    };
    this.auditLog.push(entry);
    this.persist();
    return entry;
  }

  public getSecurityStatus(): SecurityStatusResponse {
    return {
      vaultMode: this.vault.vaultMode,
      liveTradingEnabled: false,
      killSwitch: { ...this.killSwitch },
      connections: Array.from(this.connections.values()).map((c) => ({ ...c })),
      auditLog: [...this.auditLog].reverse().slice(0, 100),
    };
  }

  public async engageKillSwitch(reason?: string): Promise<SecurityStatusResponse> {
    const cleanReason =
      reason && reason.trim() ? reason.trim().slice(0, 200) : 'Экстренная остановка пользователем';
    this.killSwitch = {
      engaged: true,
      engagedAt: new Date().toISOString(),
      reason: cleanReason,
    };

    if (this.onKillSwitchEngage) {
      await this.onKillSwitchEngage();
    }

    this.recordAudit({
      category: 'KILL_SWITCH',
      action: 'KILL_SWITCH_ENGAGED',
      actor: 'user',
      severity: 'critical',
      details: `Kill Switch активирован: ${cleanReason}. Все активные сессии остановлены.`,
    });

    return this.getSecurityStatus();
  }

  public resetKillSwitch(): SecurityStatusResponse {
    this.killSwitch = { engaged: false };
    this.recordAudit({
      category: 'KILL_SWITCH',
      action: 'KILL_SWITCH_RESET',
      actor: 'user',
      severity: 'warning',
      details: 'Kill Switch снят пользователем. Запуск новых DEMO-сессий снова разрешён.',
    });
    return this.getSecurityStatus();
  }

  public connectReadOnly(req: ConnectReadOnlyExchangeRequest): ExchangeConnectionMeta {
    this.connSeq += 1;
    const id = `conn-${this.connSeq}`;
    const masked = maskApiKey(req.apiKey);

    this.vault.setSecret(id, {
      apiKey: req.apiKey.trim(),
      apiSecret: req.apiSecret.trim(),
    });

    const meta: ExchangeConnectionMeta = {
      id,
      market: req.market,
      label: req.label.trim(),
      permissionMode: 'READ_ONLY',
      apiKeyMasked: masked,
      status: 'connected',
      createdAt: new Date().toISOString(),
    };

    this.connections.set(id, meta);
    this.recordAudit({
      category: 'CONNECTION',
      action: 'READ_ONLY_KEY_STORED',
      actor: 'user',
      severity: 'info',
      details: `Добавлен зашифрованный READ-ONLY ключ "${meta.label}" (${meta.market}, ${masked}).`,
    });

    return { ...meta };
  }

  public async fetchSnapshot(id: string): Promise<ExchangeAccountSnapshotResponse> {
    const meta = this.connections.get(id);
    if (!meta) {
      throw new AppError('BAD_REQUEST', `Connection "${id}" not found`);
    }

    const secret = this.vault.getSecret(id);
    if (!secret) {
      throw new AppError('BAD_REQUEST', `Encrypted secret for "${id}" is unavailable`);
    }

    try {
      const snap = await fetchReadOnlyAccountSnapshot(meta.market, secret, this.fetchImpl);
      meta.status = 'connected';
      meta.lastVerifiedAt = new Date().toISOString();
      meta.lastError = undefined;

      this.recordAudit({
        category: 'CONNECTION',
        action: 'READ_ONLY_SYNC_OK',
        actor: 'user',
        severity: 'info',
        details: `Синхронизация READ-ONLY "${meta.label}" (${meta.market}): балансов ${snap.balances.length}, позиций ${snap.positions.length}.`,
      });

      return {
        connection: { ...meta },
        balances: snap.balances,
        positions: snap.positions,
        fetchedAt: meta.lastVerifiedAt,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Read-only sync failed';
      meta.status = 'error';
      meta.lastError = msg;
      this.recordAudit({
        category: 'CONNECTION',
        action: 'READ_ONLY_SYNC_FAILED',
        actor: 'system',
        severity: 'warning',
        details: `Ошибка read-only запроса "${meta.label}": ${msg}`,
      });
      throw error;
    }
  }

  public revokeConnection(id: string): boolean {
    const meta = this.connections.get(id);
    this.vault.deleteSecret(id);
    const deleted = this.connections.delete(id);
    if (deleted && meta) {
      this.recordAudit({
        category: 'CONNECTION',
        action: 'READ_ONLY_KEY_REVOKED',
        actor: 'user',
        severity: 'warning',
        details: `Удалён ключ "${meta.label}" (${meta.market}, ${meta.apiKeyMasked}) из зашифрованного хранилища.`,
      });
    }
    return deleted;
  }
}
