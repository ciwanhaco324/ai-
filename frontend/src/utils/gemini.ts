import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const TIMEOUT_MS = 10_000;

export const GEMINI_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (빠름·저비용, 추천)" },
  { id: "gemini-3.5-flash", label: "gemini-3.5-flash (구글이 3.6-flash로 자동 연결)" },
  { id: "gemini-3.6-flash", label: "gemini-3.6-flash (더 깊은 분석)" },
];
export const DEFAULT_GEMINI_MODEL = GEMINI_MODELS[0].id;

/** 종료된 2.x 등 목록에 없는 저장값은 기본 모델로 바꾼다 */
export function normalizeGeminiModel(model: string | undefined): string {
  return GEMINI_MODELS.some((m) => m.id === model) ? model! : DEFAULT_GEMINI_MODEL;
}

export interface GeminiTurn {
  role: "user" | "model";
  text: string;
}

/**
 * Gemini 호출의 유일한 통로. 비용 관리를 위해 사용자의 명시적 버튼 클릭 핸들러에서만 호출할 것.
 * (useEffect·타이머·자동 갱신에서 호출 금지)
 */
export async function callGemini(opts: {
  apiKey: string;
  model: string;
  system: string;
  turns: GeminiTurn[];
  maxOutputTokens: number;
}): Promise<{ text: string; truncated: boolean }> {
  const model = normalizeGeminiModel(opts.model);

  const ai = new GoogleGenAI({
    apiKey: opts.apiKey,
    httpOptions: { timeout: TIMEOUT_MS },
  });
  try {
    const res = await ai.models.generateContent({
      model,
      contents: opts.turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
      config: {
        systemInstruction: opts.system,
        maxOutputTokens: opts.maxOutputTokens,
        // 추론 토큰도 출력 한도에 포함되므로 최소화해야 답변이 비거나 잘리지 않는다
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
    });
    const text = res.text?.trim();
    if (!text) throw new Error("빈 응답이 반환되었습니다.");
    return { text, truncated: res.candidates?.[0]?.finishReason === "MAX_TOKENS" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort|timeout/i.test(msg)) {
      throw new Error("응답 시간이 10초를 넘었습니다. 잠시 후 다시 시도해 주세요.");
    }
    if (/404|NOT_FOUND|no longer available/i.test(msg)) {
      throw new Error(
        `${model} 모델을 사용할 수 없습니다(서비스 종료 가능성). 설정에서 다른 모델을 선택해 주세요.`
      );
    }
    throw new Error(msg);
  }
}
