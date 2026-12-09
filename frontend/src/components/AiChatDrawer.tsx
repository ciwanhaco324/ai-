import React, { useMemo, useState } from "react";
import { GoogleGenAI } from "@google/genai";
import { KeyRound, Send, Sparkles, X } from "lucide-react";
import { AnalysisResponse, AppSettings } from "../types/trading";
import { formatCompactUsd, formatPrice } from "../utils/format";

interface AiChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  analysis: AnalysisResponse | null;
  settings: AppSettings;
  onOpenSettings: () => void;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

const STARTER_PROMPTS = [
  "현재 차트 흐름과 AI 확률 근거를 알기 쉽게 요약해줘",
  "추천 타점 진입 시 가장 주의해야 할 리스크는 무엇인가요?",
  "지금 RSI와 볼린저밴드 위치를 볼 때 추격 매수는 위험할까요?",
];

export const AiChatDrawer: React.FC<AiChatDrawerProps> = ({
  isOpen,
  onClose,
  analysis,
  settings,
  onOpenSettings,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);

  const contextSummary = useMemo(() => {
    if (!analysis) return "차트 데이터 로딩 전";
    const { symbol, market_type, timeframe, indicators, prediction, signal, market_info } =
      analysis;
    const marketLabel = market_type === "future" ? "선물(USDT-M)" : "현물";
    const frText =
      market_type === "future" && market_info.funding_rate_pct !== null
        ? `, 펀딩비 ${market_info.funding_rate_pct.toFixed(4)}%, OI ${formatCompactUsd(market_info.open_interest_value)}`
        : "";
    return `${symbol} · ${marketLabel} · ${timeframe} · 현재가 $${formatPrice(
      indicators.price
    )} · RSI ${indicators.rsi.toFixed(1)} · AI 상승 ${prediction.up_probability.toFixed(
      1
    )}% · 추천 ${signal.direction} ($${formatPrice(signal.entry_price)})${frText}`;
  }, [analysis]);

  const sendPrompt = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || isSending) return;

    if (!settings.geminiApiKey.trim()) {
      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "user", text: trimmed },
        {
          id: `a-${Date.now() + 1}`,
          role: "assistant",
          text: "Gemini API 키가 아직 설정되지 않았습니다. 우측 상단 [설정] 아이콘에서 API 키를 입력해 주세요.",
        },
      ]);
      setInput("");
      return;
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsSending(true);

    try {
      const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey.trim() });
      const systemContext = analysis
        ? `당신은 암호화폐 차트 및 리스크 관리 전문 AI 코치입니다. 아래 실시간 터미널 데이터를 근거로 초보자도 이해하기 쉽게 한국어로 간결하고 객관적으로 답변하세요. (투자 권유가 아닌 분석 참고 정보임을 전제하고 손절·리스크 관리를 함께 강조하세요.)
[현재 터미널 컨텍스트]
- 종목/마켓/타임프레임: ${analysis.symbol} / ${analysis.market_type} / ${analysis.timeframe}
- 현재가: $${analysis.indicators.price} (24h 변화율: ${analysis.market_info.change_24h_pct}%)
- EMA 추세: ${analysis.indicators.ema_trend} (EMA20=${analysis.indicators.ema20.toFixed(4)}, EMA50=${analysis.indicators.ema50.toFixed(4)}, EMA200=${analysis.indicators.ema200.toFixed(4)})
- RSI(14): ${analysis.indicators.rsi} (${analysis.indicators.rsi_status})
- MACD: ${analysis.indicators.macd_status} (hist=${analysis.indicators.macd_hist})
- 볼린저밴드 위치: ${analysis.indicators.bb_pct}% (${analysis.indicators.bb_status})
- 선물 펀딩비: ${analysis.market_info.funding_rate_pct ?? "N/A"}%, 미결제약정: ${analysis.market_info.open_interest_value ?? "N/A"}
- AI 예측: 상승 ${analysis.prediction.up_probability}% / 하락 ${analysis.prediction.down_probability}% (유사패턴 적중률 ${analysis.prediction.pattern_hit_rate}%, 최근 검증 정확도 ${analysis.prediction.recent_val_accuracy}%)
- 추천 타점: ${analysis.signal.direction}, 진입가 $${analysis.signal.entry_price}, 1차 익절 $${analysis.signal.take_profit_1}, 손절 $${analysis.signal.stop_loss}, 손익비 ${analysis.signal.risk_reward_ratio}`
        : "현재 차트 컨텍스트를 불러오는 중입니다.";

      const response = await ai.models.generateContent({
        model: settings.geminiModel || "gemini-2.5-flash",
        contents: trimmed,
        config: {
          systemInstruction: systemContext,
        },
      });

      const replyText = response.text ?? "응답을 생성하지 못했습니다.";
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", text: replyText },
      ]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: `Gemini API 호출 중 오류가 발생했습니다: ${errMsg}`,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <aside
      data-testid="ai-chat-drawer"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-700 bg-[#111827] shadow-2xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-bold text-slate-100">AI 트레이딩 코치 (Gemini)</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="AI 창 닫기"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Live Context Badge */}
      <div className="border-b border-slate-800 bg-[#0b0f19] px-4 py-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
          자동 첨부된 실시간 컨텍스트
        </div>
        <div
          data-testid="ai-context-badge"
          className="mt-0.5 text-[11px] leading-snug text-slate-300"
        >
          {contextSummary}
        </div>
      </div>

      {/* Missing API Key Banner */}
      {!settings.geminiApiKey.trim() && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0 text-amber-400" />
            <span>Gemini API 키를 입력하면 실시간 차트 맞춤 질문이 가능합니다.</span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="shrink-0 rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:brightness-110"
          >
            설정 열기
          </button>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 && (
          <div className="space-y-2">
            <div className="text-xs text-slate-400">
              현재 차트 지표와 AI 예측을 바탕으로 바로 질문해 보세요:
            </div>
            {STARTER_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => void sendPrompt(p)}
                className="block w-full rounded-xl border border-slate-800 bg-[#0b0f19] px-3 py-2 text-left text-xs text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300"
              >
                {p}
              </button>
            ))}
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
              m.role === "user"
                ? "ml-8 bg-cyan-600/25 text-cyan-100 border border-cyan-500/30"
                : "mr-4 bg-[#0b0f19] text-slate-200 border border-slate-800"
            }`}
          >
            {m.text}
          </div>
        ))}

        {isSending && (
          <div className="mr-4 rounded-xl border border-slate-800 bg-[#0b0f19] px-3.5 py-2.5 text-xs text-cyan-300">
            현재 차트 데이터를 분석해 답변을 작성 중입니다...
          </div>
        )}
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(input);
        }}
        className="flex items-center gap-2 border-t border-slate-800 p-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="차트, 지표, 타점에 대해 질문하세요..."
          className="flex-1 rounded-xl border border-slate-700 bg-[#0b0f19] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          aria-label="질문 전송"
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500 text-slate-950 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </aside>
  );
};
