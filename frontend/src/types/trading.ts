export type MarketType = "spot" | "future";
export type TradingStyle = "scalping" | "day" | "swing";
export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d" | "1w";
export type AutoRefreshInterval = 0 | 5 | 15 | 30 | 60;
export type OrderType = "maker" | "taker";
export type DrawingTool = "none" | "horizontal" | "trendline" | "marker";

export interface MarketItem {
  symbol: string;
  base: string;
  last: number;
  change_pct: number;
  quote_volume: number;
  high_24h: number;
  low_24h: number;
}

export interface CandlePoint {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
}

export interface MarketInfo {
  funding_rate: number | null;
  funding_rate_pct: number | null;
  next_funding_time: number | null;
  open_interest: number | null;
  open_interest_value: number | null;
  change_24h_pct: number;
  high_24h: number;
  low_24h: number;
  volume_24h_usdt: number;
}

export interface IndicatorsSummary {
  price: number;
  ema20: number;
  ema50: number;
  ema200: number;
  ema_trend: string;
  rsi: number;
  rsi_status: string;
  macd: number;
  macd_signal: number;
  macd_hist: number;
  macd_status: string;
  bb_upper: number;
  bb_middle: number;
  bb_lower: number;
  bb_pct: number;
  bb_status: string;
  atr: number;
  vol_ratio: number;
}

export interface PredictionExplanation {
  summary: string;
  bullish_factors: string[];
  bearish_factors: string[];
  model_reasoning: string;
  historical_match: string | null;
}

export interface PredictionResult {
  up_probability: number;
  down_probability: number;
  stance: "BULLISH" | "BEARISH" | "NEUTRAL";
  conservative_mode: boolean;
  pattern_hit_rate: number;
  pattern_avg_return_pct: number;
  matched_patterns: number;
  recent_val_accuracy: number;
  cloud_model_used: boolean;
  analyzed_candles: number;
  analysis_period_start: string;
  analysis_period_end: string;
  model_breakdown: {
    pattern_up_pct: number;
    local_lgbm_up_pct: number;
    cloud_lgbm_up_pct: number | null;
  };
  explanation: PredictionExplanation;
}

export interface TradeSignal {
  direction: "LONG" | "SHORT" | "WAIT";
  confidence: string;
  entry_price: number;
  take_profit_1: number;
  stop_loss: number;
  risk_reward_ratio: string;
  support_levels: number[];
  resistance_levels: number[];
  rationales: string[];
}

export interface CloudStatus {
  has_model: boolean;
  model_source: "local" | "github" | "none";
  last_trained_at: string | null;
  model_version: string;
  trained_symbols: string[];
  val_accuracy: number | null;
  sample_count: number | null;
  repo: string;
  branch: string;
  last_sync_at: string | null;
  sync_message: string;
}

export interface AutoLevel {
  price: number;
  touches: number;
  strength: number;
}

export interface AutoLevels {
  support: AutoLevel[];
  resistance: AutoLevel[];
}

export interface ForecastPoint {
  time: number;
  upper: number;
  mid: number;
  lower: number;
}

export interface BtcEvent {
  date: string;
  time: number;
  title: string;
  type: "surge" | "crash";
  price_impact_pct: number;
  category: string;
  summary: string;
}

export interface SimilarPeriod {
  start: string;
  end: string;
  similarity: number;
  forward_return_pct: number;
  event: BtcEvent | null;
}

export interface CycleContext {
  sample_count: number;
  period_start: string;
  period_end: string;
  up_pct: number;
  val_accuracy: number;
  horizon_days: number;
  similar_periods: SimilarPeriod[];
  event_match: SimilarPeriod | null;
}

export interface CoachingAnalysis {
  stats: {
    total: number;
    win_rate: number;
    avg_rr: number | null;
    total_pnl: number;
    total_fee: number;
    avg_leverage: number;
    long_count: number;
    long_win_rate: number | null;
    short_count: number;
    short_win_rate: number | null;
  };
  hash: string;
  csv: string;
  local_report: string | null;
  cached: { report: string; created_at: string } | null;
}

export interface AnalysisResponse {
  symbol: string;
  market_type: MarketType;
  timeframe: Timeframe;
  is_demo: boolean;
  notice: string | null;
  market_info: MarketInfo;
  indicators: IndicatorsSummary;
  prediction: PredictionResult;
  signal: TradeSignal;
  auto_levels: AutoLevels;
  forecast: ForecastPoint[];
  cycle_context: CycleContext | null;
  cloud_status: CloudStatus;
  candles: CandlePoint[];
}

export interface HorizontalDrawing {
  id: string;
  type: "horizontal";
  price: number;
  label: string;
  color: string;
}

export interface TrendlinePoint {
  time: number;
  price: number;
}

export interface TrendlineDrawing {
  id: string;
  type: "trendline";
  p1: TrendlinePoint;
  p2: TrendlinePoint;
  color: string;
}

export interface MarkerDrawing {
  id: string;
  type: "marker";
  time: number;
  price: number;
  note: string;
  position: "aboveBar" | "belowBar";
  color: string;
}

export type ChartDrawing = HorizontalDrawing | TrendlineDrawing | MarkerDrawing;

export interface GlossaryTerm {
  id: string;
  term: string;
  english: string;
  category: string;
  summary: string;
  tip: string;
}

export interface AppSettings {
  geminiApiKey: string;
  geminiModel: string;
  cloudRepo: string;
  cloudBranch: string;
}

export interface SimulationOverlay {
  enabled: boolean;
  direction: "LONG" | "SHORT";
  entryPrice: number;
  entryTime: number | null;
  tpPrice: number | null;
  slPrice: number | null;
  liquidationPrice: number | null;
}

export interface ActiveSimPosition {
  id: string;
  symbol: string;
  marketType: MarketType;
  direction: "LONG" | "SHORT";
  entryPrice: number;
  entryTime: number | null;
  leverage: number;
  marginUsdt: number;
  feeRatePct: number;
  tpPrice: number | null;
  slPrice: number | null;
  openedAt: string;
  openedAtMs: number;
  entryRsi: number | null;
  entryAiUp: number | null;
}

export interface TradeJournalEntry {
  id: string;
  symbol: string;
  marketType: MarketType;
  direction: "LONG" | "SHORT";
  entryPrice: number;
  exitPrice: number;
  leverage: number;
  marginUsdt: number;
  roundtripFee: number;
  netPnl: number;
  netRoePct: number;
  closedAt: string;
  // 이전 버전에서 기록된 거래에는 없을 수 있음
  entryRsi?: number | null;
  entryAiUp?: number | null;
  holdMinutes?: number;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  marketType: MarketType;
  targetPrice: number;
  condition: "above" | "below";
  triggered: boolean;
  createdAt: string;
}

declare global {
  interface Window {
    electronAPI?: {
      getSettings: () => Promise<Partial<AppSettings>>;
      saveSettings: (settings: Partial<AppSettings>) => Promise<Partial<AppSettings>>;
      getBackendUrl: () => Promise<string>;
    };
  }
}
