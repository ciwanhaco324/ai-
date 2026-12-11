import React from "react";
import {
  Activity,
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  Crosshair,
  Eye,
  EyeOff,
  Gauge,
  PauseCircle,
  ShieldAlert,
  ShieldCheck,
  Target,
} from "lucide-react";
import { AnalysisResponse } from "../types/trading";
import { formatCompactUsd, formatPrice } from "../utils/format";

interface AnalysisPanelProps {
  analysis: AnalysisResponse | null;
  showSignalOverlay: boolean;
  onToggleSignalOverlay: () => void;
  onApplySignalToSimulation: () => void;
}

export const AnalysisPanel: React.FC<AnalysisPanelProps> = ({
  analysis,
  showSignalOverlay,
  onToggleSignalOverlay,
  onApplySignalToSimulation,
}) => {
  if (!analysis) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-slate-800 bg-[#111827] p-6 text-sm text-slate-400">
        차트 및 AI 분석 데이터를 불러오는 중입니다...
      </div>
    );
  }

  const { prediction, indicators, signal, market_info, market_type } = analysis;
  const stance =
    prediction.stance ??
    (prediction.up_probability >= 58
      ? "BULLISH"
      : prediction.up_probability <= 42
        ? "BEARISH"
        : "NEUTRAL");
  const isBullish = stance === "BULLISH";
  const isBearish = stance === "BEARISH";
  const isLongSignal = signal.direction === "LONG";
  const isWaitSignal = signal.direction === "WAIT";
  const formatPeriodDate = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString("ko-KR", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* 1. AI 상승/하락 확률 게이지 & 근거 지표 카드 */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <Gauge className="h-4 w-4 text-cyan-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              AI 상승 / 하락 확률 예측
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <span
              data-testid="conservative-ai-badge"
              className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold text-cyan-300"
            >
              <ShieldCheck className="h-3 w-3" />
              보수적 AI 모드
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                prediction.cloud_model_used
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-slate-800 text-slate-300"
              }`}
            >
              {prediction.cloud_model_used ? "클라우드+실시간" : "패턴+실시간"}
            </span>
          </div>
        </div>

        {/* Visual Dual Probability Gauge */}
        <div className="mb-3 rounded-lg border border-slate-800/80 bg-[#0b0f19] p-3">
          <div className="mb-1.5 flex items-baseline justify-between">
            <div>
              <span className="text-[11px] text-slate-400">상승 확률</span>
              <div className="text-xl font-black text-emerald-400">
                {prediction.up_probability.toFixed(1)}%
              </div>
            </div>
            <div className="text-center">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  isBullish
                    ? "bg-emerald-500/15 text-emerald-300"
                    : isBearish
                      ? "bg-rose-500/15 text-rose-300"
                      : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {isBullish ? (
                  <ArrowUpRight className="h-3.5 w-3.5" />
                ) : isBearish ? (
                  <ArrowDownRight className="h-3.5 w-3.5" />
                ) : (
                  <PauseCircle className="h-3.5 w-3.5" />
                )}
                {isBullish ? "상승 우세" : isBearish ? "하락 우세" : "관망 · 중립 대기"}
              </span>
            </div>
            <div className="text-right">
              <span className="text-[11px] text-slate-400">하락 확률</span>
              <div className="text-xl font-black text-rose-400">
                {prediction.down_probability.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
              style={{ width: `${prediction.up_probability}%` }}
            />
            <div
              className="bg-gradient-to-r from-rose-500 to-red-500 transition-all duration-500"
              style={{ width: `${prediction.down_probability}%` }}
            />
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-md bg-[#111827] px-2.5 py-1.5">
              <div className="text-slate-400">유사 패턴({prediction.matched_patterns}구간) 적중률</div>
              <div className="font-mono text-sm font-bold text-cyan-300">
                {prediction.pattern_hit_rate.toFixed(1)}%{" "}
                <span className="text-[10px] text-slate-400">
                  (평균 {prediction.pattern_avg_return_pct >= 0 ? "+" : ""}
                  {prediction.pattern_avg_return_pct.toFixed(2)}%)
                </span>
              </div>
            </div>
            <div className="rounded-md bg-[#111827] px-2.5 py-1.5">
              <div className="text-slate-400">최근 시간순 검증 정확도</div>
              <div className="font-mono text-sm font-bold text-slate-100">
                {prediction.recent_val_accuracy.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>

        {/* Indicator Summary Grid */}
        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="flex items-center justify-between text-slate-400">
              <span>RSI (14)</span>
              <span
                className={
                  indicators.rsi >= 70
                    ? "text-rose-400"
                    : indicators.rsi <= 30
                      ? "text-emerald-400"
                      : "text-cyan-300"
                }
              >
                {indicators.rsi_status}
              </span>
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">
              {indicators.rsi.toFixed(1)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="flex items-center justify-between text-slate-400">
              <span>MACD</span>
              <span className="truncate pl-1 text-cyan-300">{indicators.macd_status}</span>
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold ${
                indicators.macd_hist >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {indicators.macd_hist >= 0 ? "+" : ""}
              {indicators.macd_hist.toFixed(4)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="flex items-center justify-between text-slate-400">
              <span>볼린저 위치</span>
              <span className="truncate pl-1 text-slate-300">{indicators.bb_status}</span>
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">
              {indicators.bb_pct.toFixed(1)}%
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="flex items-center justify-between text-slate-400">
              <span>EMA 추세</span>
              <Activity className="h-3 w-3 text-slate-400" />
            </div>
            <div className="mt-0.5 truncate text-xs font-bold text-slate-100">
              {indicators.ema_trend}
            </div>
          </div>
        </div>

        {/* Futures Funding Rate & Open Interest */}
        {market_type === "future" && (
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-2">
              <div className="text-amber-300/80">선물 펀딩비 (Funding)</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-amber-200">
                {market_info.funding_rate_pct !== null
                  ? `${market_info.funding_rate_pct >= 0 ? "+" : ""}${market_info.funding_rate_pct.toFixed(4)}%`
                  : "조회 중"}
              </div>
            </div>
            <div className="rounded-lg border border-amber-500/20 bg-amber-950/20 p-2">
              <div className="text-amber-300/80">미결제약정 (OI)</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-amber-200">
                {market_info.open_interest_value !== null
                  ? formatCompactUsd(market_info.open_interest_value)
                  : "조회 중"}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 1-2. 왜 이렇게 판단했나요? — AI 확률 판단 근거 */}
      {prediction.explanation && (
        <section
          data-testid="ai-explanation-section"
          className="rounded-xl border border-slate-800 bg-[#111827] p-3.5"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <Brain className="h-4 w-4 text-cyan-400" />
              <h2 className="text-xs font-bold text-slate-100">
                왜 이렇게 판단했나요? — AI 확률 판단 근거
              </h2>
            </div>
            <span
              data-testid="analyzed-candles-badge"
              className="rounded-md bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-300"
            >
              과거 {prediction.analyzed_candles.toLocaleString()}봉 학습
            </span>
          </div>

          <div className="mb-2.5 text-[10px] text-slate-400">
            분석 기간: {formatPeriodDate(prediction.analysis_period_start)} ~{" "}
            {formatPeriodDate(prediction.analysis_period_end)} (전체{" "}
            {prediction.analyzed_candles.toLocaleString()}개 캔들 순차 분석)
          </div>

          <p className="mb-3 rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5 text-xs leading-relaxed text-slate-200">
            {prediction.explanation.summary}
          </p>

          <div className="space-y-2.5 text-[11px]">
            <div>
              <div className="mb-1 flex items-center gap-1 font-bold text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>상승 확률 지지 요인</span>
              </div>
              <div className="space-y-1">
                {prediction.explanation.bullish_factors.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-emerald-500/20 bg-emerald-950/20 px-2.5 py-1.5 text-emerald-100"
                  >
                    {item}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center gap-1 font-bold text-rose-300">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>하락 압력 및 리스크 요인</span>
              </div>
              <div className="space-y-1">
                {prediction.explanation.bearish_factors.map((item, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-rose-500/20 bg-rose-950/20 px-2.5 py-1.5 text-rose-100"
                  >
                    {item}
                  </div>
                ))}
              </div>
            </div>

            {prediction.explanation.historical_match && analysis.cycle_context && (
              <div
                data-testid="historical-match"
                className="rounded-lg border border-violet-500/25 bg-violet-950/20 p-2.5 leading-relaxed text-violet-100"
              >
                <div className="font-bold text-violet-300">과거 유사 구간과 당시 사건 (BTC 일봉)</div>
                <p className="mt-0.5">{prediction.explanation.historical_match}</p>
                <ul className="mt-1.5 space-y-0.5 text-[10px] text-violet-200/80">
                  {analysis.cycle_context.similar_periods.map((p) => (
                    <li key={p.start}>
                      {p.start} ~ {p.end} · 유사도 {p.similarity.toFixed(2)} · 이후{" "}
                      {analysis.cycle_context!.horizon_days}일{" "}
                      {p.forward_return_pct >= 0 ? "+" : ""}
                      {p.forward_return_pct.toFixed(1)}%{p.event ? ` · ${p.event.title}` : ""}
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-[10px] text-violet-200/80">
                  전체 사이클 모델 5일 상승 확률 {analysis.cycle_context.up_pct.toFixed(1)}% (검증 정확도{" "}
                  {analysis.cycle_context.val_accuracy.toFixed(1)}%)
                </p>
              </div>
            )}

            <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5 text-[11px] leading-relaxed text-slate-300">
              <span className="font-semibold text-cyan-300">모델 앙상블 근거: </span>
              {prediction.explanation.model_reasoning}
            </div>
          </div>
        </section>
      )}

      {/* 2. 추천 타점 (진입 포인트) 창 */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Crosshair className="h-4 w-4 text-cyan-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              AI 추천 타점 (진입 포인트)
            </h2>
          </div>

          <button
            type="button"
            onClick={onToggleSignalOverlay}
            data-testid="toggle-signal-overlay-btn"
            className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
              showSignalOverlay
                ? "bg-cyan-500 text-slate-950"
                : "border border-cyan-500/50 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20"
            }`}
          >
            {showSignalOverlay ? (
              <>
                <EyeOff className="h-3.5 w-3.5" />
                <span>점선 숨기기</span>
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5" />
                <span>차트에 점선 표시</span>
              </>
            )}
          </button>
        </div>

        {/* Direction & R:R Banner */}
        <div className="mb-3 flex items-center justify-between rounded-lg border border-slate-800 bg-[#0b0f19] px-3 py-2">
          <div className="flex items-center gap-2">
            <span
              data-testid="signal-direction-badge"
              className={`rounded-md px-2.5 py-1 text-xs font-black ${
                isWaitSignal
                  ? "bg-amber-500/20 text-amber-300"
                  : isLongSignal
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {isWaitSignal ? "관망 (WAIT) 권장" : `${signal.direction} 추천`}
            </span>
            <span className="text-xs text-slate-300">신뢰도: {signal.confidence}</span>
          </div>
          <div className="text-right text-xs">
            <span className="text-slate-400">손익비 </span>
            <span className="font-mono font-bold text-cyan-300">
              {signal.risk_reward_ratio}
            </span>
          </div>
        </div>

        {/* Entry / TP / SL */}
        <div className="mb-3 grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-2">
            <div className="text-[10px] text-cyan-300">
              {isWaitSignal ? "보수적 대기 기준가" : "보수적 추천 진입가"}
            </div>
            <div className="mt-0.5 font-mono font-bold text-slate-100">
              ${formatPrice(signal.entry_price)}
            </div>
          </div>
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-2">
            <div className="flex items-center justify-center gap-1 text-[10px] text-emerald-300">
              <Target className="h-3 w-3" />
              1차 익절(TP)
            </div>
            <div className="mt-0.5 font-mono font-bold text-emerald-300">
              ${formatPrice(signal.take_profit_1)}
            </div>
          </div>
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-2">
            <div className="flex items-center justify-center gap-1 text-[10px] text-rose-300">
              <ShieldAlert className="h-3 w-3" />
              손절가(SL)
            </div>
            <div className="mt-0.5 font-mono font-bold text-rose-300">
              ${formatPrice(signal.stop_loss)}
            </div>
          </div>
        </div>

        {/* Support / Resistance Levels */}
        <div className="mb-3 grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="mb-1 text-slate-400">주요 지지선</div>
            <div className="flex flex-wrap gap-1">
              {signal.support_levels.map((lvl, idx) => (
                <span
                  key={idx}
                  className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-300"
                >
                  ${formatPrice(lvl)}
                </span>
              ))}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
            <div className="mb-1 text-slate-400">주요 저항선</div>
            <div className="flex flex-wrap gap-1">
              {signal.resistance_levels.map((lvl, idx) => (
                <span
                  key={idx}
                  className="rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-rose-300"
                >
                  ${formatPrice(lvl)}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Korean Rationales */}
        <div className="mb-3 space-y-1 text-[11px] text-slate-300">
          {signal.rationales.map((reason, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" />
              <span>{reason}</span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onApplySignalToSimulation}
          className="w-full rounded-lg border border-slate-700 bg-[#0b0f19] py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300"
        >
          추천 타점을 모의투자 계산기에 불러오기
        </button>
      </section>
    </div>
  );
};
