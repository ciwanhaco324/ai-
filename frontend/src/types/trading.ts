export type MarketType = "spot" | "future";
export type TradingStyle = "scalping" | "day" | "swing";
export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";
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
}

export interface PredictionResult {
  up_probability: number;
  down_probability: number;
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
  direction: "LONG" | "SHORT";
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
  liquidationPrice: number | null;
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
