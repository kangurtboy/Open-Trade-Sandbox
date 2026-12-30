import type {
  ApiErrorResponse,
  ResearchCampaignAiReport,
  ResearchCampaignConfig,
  ResearchCampaignManifest,
  ResearchCampaignValidationResponse,
  ResearchDashboardResponse,
  ResearchExperimentDetail,
} from '@ots/shared';
import { ApiClientError, ensureBackendCandlesWarmed } from './marketApi';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

async function requestResearch<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      Accept: 'application/json',
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  const data = (await response.json().catch(() => null)) as T | ApiErrorResponse | null;
  if (!response.ok) {
    const apiErr = (data as ApiErrorResponse | null)?.error;
    throw new ApiClientError(
      apiErr?.code ?? 'HTTP_ERROR',
      apiErr?.message ?? `Ошибка Research Lab (HTTP ${response.status})`,
      response.status,
    );
  }
  return data as T;
}

export function fetchResearchDashboard(signal?: AbortSignal): Promise<ResearchDashboardResponse> {
  return requestResearch<ResearchDashboardResponse>('/api/v1/research/dashboard', { signal });
}

export function validateResearchCampaignApi(
  config: ResearchCampaignConfig,
  signal?: AbortSignal,
): Promise<ResearchCampaignValidationResponse> {
  return requestResearch<ResearchCampaignValidationResponse>('/api/v1/research/campaigns/validate', {
    method: 'POST',
    body: config,
    signal,
  });
}

export async function createResearchCampaignApi(
  config: ResearchCampaignConfig,
  autoStart = true,
  signal?: AbortSignal,
): Promise<ResearchCampaignManifest> {
  // Pre-warm unique (symbol, timeframe) datasets via fast browser direct stream so ISP-throttled
  // Node upstream never stalls multi-experiment campaigns!
  if (autoStart) {
    const pairs: { symbol: string; timeframe: (typeof config.timeframes)[number] }[] = [];
    for (const sym of config.symbols) {
      for (const tf of config.timeframes) {
        pairs.push({ symbol: sym, timeframe: tf });
      }
    }
    for (const pair of pairs.slice(0, 12)) {
      await ensureBackendCandlesWarmed({
        market: config.market,
        symbol: pair.symbol,
        timeframe: pair.timeframe,
        limit: config.candleLimit,
        signal,
      });
    }
  }

  return requestResearch<ResearchCampaignManifest>('/api/v1/research/campaigns', {
    method: 'POST',
    body: { ...config, autoStart },
    signal,
  });
}

export function fetchResearchCampaign(
  id: string,
  signal?: AbortSignal,
): Promise<ResearchCampaignManifest> {
  return requestResearch<ResearchCampaignManifest>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}`,
    { signal },
  );
}

export function startResearchCampaignApi(id: string): Promise<ResearchCampaignManifest> {
  return requestResearch<ResearchCampaignManifest>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}/start`,
    { method: 'POST' },
  );
}

export function cancelResearchCampaignApi(id: string): Promise<ResearchCampaignManifest> {
  return requestResearch<ResearchCampaignManifest>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}/cancel`,
    { method: 'POST' },
  );
}

export function deleteResearchCampaignApi(id: string): Promise<{ deleted: boolean }> {
  return requestResearch<{ deleted: boolean }>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  );
}

export function fetchExperimentDetailApi(
  campaignId: string,
  expId: string,
): Promise<ResearchExperimentDetail> {
  return requestResearch<ResearchExperimentDetail>(
    `/api/v1/research/campaigns/${encodeURIComponent(campaignId)}/experiments/${encodeURIComponent(expId)}`,
  );
}

export function analyzeResearchCampaignApi(id: string): Promise<ResearchCampaignAiReport> {
  return requestResearch<ResearchCampaignAiReport>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}/analyze`,
    { method: 'POST' },
  );
}

export function fetchResearchAiReportApi(id: string): Promise<ResearchCampaignAiReport> {
  return requestResearch<ResearchCampaignAiReport>(
    `/api/v1/research/campaigns/${encodeURIComponent(id)}/ai-report`,
  );
}

export function exportCampaignCsv(manifest: ResearchCampaignManifest): void {
  const header = [
    'ExperimentID',
    'Status',
    'Symbol',
    'Timeframe',
    'DatasetHash',
    'Params',
    'NetPnL_Pct',
    'MaxDD_Pct',
    'Trades',
    'WinRate_Pct',
    'ProfitFactor',
    'Sharpe',
    'Sortino',
    'RecoveryFactor',
    'WalkForward_OOS_Pct',
    'WalkForward_Verdict',
  ];
  const rows = manifest.experiments.map((e) => [
    e.id,
    e.status,
    e.symbol,
    e.timeframe,
    e.datasetHash ?? '',
    JSON.stringify(e.params).replaceAll(',', ';'),
    e.metrics?.netPnlPct ?? '',
    e.metrics?.maxDrawdownPct ?? '',
    e.metrics?.totalTrades ?? '',
    e.metrics?.winRatePct ?? '',
    e.metrics?.profitFactor ?? '',
    e.metrics?.sharpeRatio ?? '',
    e.metrics?.sortinoRatio ?? '',
    e.metrics?.recoveryFactor ?? '',
    e.walkForward?.outOfSampleNetPnlPct ?? '',
    e.walkForward?.verdict ?? '',
  ]);
  const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${manifest.id}-experiments.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportCampaignJson(
  manifest: ResearchCampaignManifest,
  aiReport: ResearchCampaignAiReport | null,
): void {
  const blob = new Blob([JSON.stringify({ manifest, aiReport }, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${manifest.id}-report.json`;
  a.click();
  URL.revokeObjectURL(url);
}
