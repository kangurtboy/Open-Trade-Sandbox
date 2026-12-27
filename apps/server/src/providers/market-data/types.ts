import type {
  Candle,
  ExchangeFeeSchedule,
  FundingRatePoint,
  MarketInfo,
  SymbolInfo,
  Timeframe,
} from '@ots/shared';

export interface GetCandlesParams {
  symbol: string;
  timeframe: Timeframe;
  limit: number;
  startTimeMs?: number;
  endTimeMs?: number;
}

export interface GetFundingHistoryParams {
  symbol: string;
  startTimeMs?: number;
  endTimeMs?: number;
  limit?: number;
}

export interface MarketDataProvider {
  readonly info: MarketInfo;
  readonly feeSchedule: ExchangeFeeSchedule;
  fetchSymbols(): Promise<SymbolInfo[]>;
  fetchCandles(params: GetCandlesParams): Promise<Candle[]>;
  fetchFundingHistory(params: GetFundingHistoryParams): Promise<FundingRatePoint[]>;
}
