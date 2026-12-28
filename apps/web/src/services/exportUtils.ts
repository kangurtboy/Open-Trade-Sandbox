import type { BacktestResponse, BacktestTrade } from '@ots/shared';

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportStrategyConfigJson(payload: {
  strategyId: string;
  strategyVersion: string;
  params: Record<string, number | string | boolean>;
}): void {
  const json = JSON.stringify(
    {
      schema: 'ots-strategy-config-v1',
      exportedAt: new Date().toISOString(),
      ...payload,
    },
    null,
    2,
  );
  downloadTextFile(`ots-strategy-${payload.strategyId}.json`, json, 'application/json');
}

export function exportBacktestReportJson(report: BacktestResponse): void {
  const { snapshot } = report;
  const filename = `ots-backtest-${snapshot.strategyId}-${snapshot.symbol}-${snapshot.timeframe}.json`;
  downloadTextFile(filename, JSON.stringify(report, null, 2), 'application/json');
}

export function exportTradesCsv(trades: readonly BacktestTrade[], symbol: string): void {
  const header = [
    'id',
    'side',
    'entryTime',
    'exitTime',
    'entryPrice',
    'exitPrice',
    'quantity',
    'notional',
    'grossPnl',
    'feesPaid',
    'fundingPaid',
    'netPnl',
    'returnPct',
    'entryReason',
    'exitReason',
  ];
  const escape = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
  const rows = trades.map((t) =>
    [
      t.id,
      t.side,
      new Date(t.entryTime * 1000).toISOString(),
      new Date(t.exitTime * 1000).toISOString(),
      t.entryPrice,
      t.exitPrice,
      t.quantity,
      t.notional,
      t.grossPnl,
      t.feesPaid,
      t.fundingPaid,
      t.netPnl,
      t.returnPct,
      t.entryReason,
      t.exitReason,
    ]
      .map(escape)
      .join(','),
  );
  const csv = [header.join(','), ...rows].join('\n');
  downloadTextFile(`ots-trades-${symbol}.csv`, csv, 'text/csv;charset=utf-8');
}
