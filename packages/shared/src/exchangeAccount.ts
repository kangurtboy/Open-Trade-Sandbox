import type { MarketId } from './market.js';

export type ExchangePermissionMode = 'READ_ONLY';

export interface ExchangeConnectionMeta {
  id: string;
  market: MarketId;
  label: string;
  permissionMode: ExchangePermissionMode;
  apiKeyMasked: string;
  status: 'connected' | 'error' | 'revoked';
  createdAt: string;
  lastVerifiedAt?: string;
  lastError?: string;
}

export interface ReadOnlyBalance {
  asset: string;
  walletBalance: number;
  availableBalance: number;
  unrealizedPnl: number;
}

export interface ReadOnlyPosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  markPrice: number;
  unrealizedPnl: number;
  leverage: number;
}

export interface ExchangeAccountSnapshotResponse {
  connection: ExchangeConnectionMeta;
  balances: ReadOnlyBalance[];
  positions: ReadOnlyPosition[];
  fetchedAt: string;
}

export type AuditLogCategory = 'VAULT' | 'CONNECTION' | 'KILL_SWITCH' | 'PAPER_SESSION';
export type AuditLogSeverity = 'info' | 'warning' | 'critical';

export interface AuditLogEntry {
  id: string;
  seq: number;
  time: string; // ISO UTC
  category: AuditLogCategory;
  action: string;
  actor: 'user' | 'system';
  severity: AuditLogSeverity;
  details: string;
}

export interface KillSwitchState {
  engaged: boolean;
  engagedAt?: string;
  reason?: string;
}

export interface SecurityStatusResponse {
  vaultMode: 'env-master-key' | 'ephemeral-session-key';
  liveTradingEnabled: false;
  killSwitch: KillSwitchState;
  connections: ExchangeConnectionMeta[];
  auditLog: AuditLogEntry[];
}

export interface ConnectReadOnlyExchangeRequest {
  market: MarketId;
  label: string;
  apiKey: string;
  apiSecret: string;
}

export interface ConnectReadOnlyExchangeResponse {
  connection: ExchangeConnectionMeta;
}

export interface EngageKillSwitchRequest {
  reason?: string;
}
