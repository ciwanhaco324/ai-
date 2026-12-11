import React, { useCallback, useEffect, useMemo, useState } from "react";
import { GraduationCap, KeyRound } from "lucide-react";
import { AppSettings, CoachingAnalysis, TradeJournalEntry } from "../types/trading";
import { callGemini } from "../utils/gemini";

interface CoachingPanelProps {
  trades: TradeJournalEntry[];
  settings: AppSettings;
  apiUrl: (path: string) => string;
  onOpenSettings: () => void;
}

interface Report {
  text: string;
  source: "gemini" | "cache" | "local";
}

const SECTION_TITLES = [
  "발견된 매매 문제점",
  "유지해야 할 강점",
  "다음 시뮬레이션 핵심 행동 규칙",
];
const SECTION_STYLES = [
  "border-rose-500/25 bg-rose-950/15",
  "border-emerald-500/25 bg-emerald-950/15",
  "border-cyan-500/25 bg-cyan-950/15",
];
const SOURCE_LABELS: Record<Report["source"], string> = {
  gemini: "Gemini 분석",
  cache: "저장된 Gemini 분석 (새 거래 없음)",
  local: "로컬 통계 진단",
};

const COACH_SYSTEM = `당신은 암호화폐 모의투자 매매 코치다. 아래 CSV(최근 거래가 #1, 행 순서대로 번호)와 통계만 근거로 한국어로 진단하라.
열: sym=코인, side=L롱/S숏, lev=레버리지, roe=수익률%, pnl=순손익USDT, rsi=진입RSI, ml_up=진입시 AI 상승확률%, hold_m=보유분. 빈칸=기록 없음.
정확히 아래 3개 제목만 쓰고, 각 항목은 한 문장 불릿으로 간결하게:
## 1. ${SECTION_TITLES[0]}
(최대 4개, 반드시 #번호·코인·roe를 인용)
## 2. ${SECTION_TITLES[1]}
(최대 3개)
## 3. ${SECTION_TITLES[2]}
(정확히 3개, 1. 2. 3. 번호)`;

/** "## 제목" 3개로 된 리포트를 본문 3개로 나눈다. 형식이 다르면 null. */
function splitSections(report: string): string[] | null {
  const bodies = report
    .split(/^##[^\n]*$/m)
    .slice(1)
    .map((s) => s.replace(/\*\*/g, "").trim());
  return bodies.length === 3 && bodies.every(Boolean) ? bodies : null;
}

const Stat: React.FC<{ label: string; value: string; tone?: string }> = ({
  label,
  value,
  tone = "text-slate-100",
}) => (
  <div className="rounded-md border border-slate-800 bg-[#111827] px-2.5 py-1.5">
    <div className="text-[10px] text-slate-400">{label}</div>
    <div className={`font-mono text-xs font-bold ${tone}`}>{value}</div>
  </div>
);

export const CoachingPanel: React.FC<CoachingPanelProps> = ({
  trades,
  settings,
  apiUrl,
  onOpenSettings,
}) => {
  const [analysis, setAnalysis] = useState<CoachingAnalysis | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  const payload = useMemo(
    () =>
      JSON.stringify({
        trades: trades.map((t) => ({
          id: t.id,
          symbol: t.symbol,
          direction: t.direction,
          leverage: t.leverage,
          netPnl: t.netPnl,
          netRoePct: t.netRoePct,
          roundtripFee: t.roundtripFee ?? 0,
          entryRsi: t.entryRsi ?? null,
          entryAiUp: t.entryAiUp ?? null,
          holdMinutes: t.holdMinutes ?? null,
        })),
      }),
    [trades]
  );

  const fetchAnalysis = useCallback(async (): Promise<CoachingAnalysis> => {
    const res = await fetch(apiUrl("/api/coaching/analyze"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`API 오류 (${res.status})`);
    return (await res.json()) as CoachingAnalysis;
  }, [apiUrl, payload]);

  // 거래가 바뀌면 통계만 다시 계산한다 (로컬 백엔드, Gemini 호출 없음)
  useEffect(() => {
    let cancelled = false;
    setReport(null);
    setNotice(null);
    setAnalysis(null);
    if (trades.length === 0) return;
    fetchAnalysis()
      .then((data) => {
        if (cancelled) return;
        setAnalysis(data);
        if (data.cached) setReport({ text: data.cached.report, source: "cache" });
      })
      .catch(() => {
        if (!cancelled) setNotice("매매 통계를 불러오지 못했습니다. 백엔드 연결을 확인해 주세요.");
      });
    return () => {
      cancelled = true;
    };
  }, [fetchAnalysis, trades.length]);

  const runCoaching = async () => {
    if (isRunning || trades.length === 0) return;
    setIsRunning(true);
    setNotice(null);
    try {
      const data = await fetchAnalysis();
      setAnalysis(data);
      if (data.cached) {
        setReport({ text: data.cached.report, source: "cache" });
        return;
      }
      const local: Report = { text: data.local_report ?? "", source: "local" };
      const apiKey = settings.geminiApiKey.trim();
      if (!apiKey) {
        setReport(local);
        return;
      }
      try {
        const s = data.stats;
        const statLine = `total=${s.total} win=${s.win_rate}% rr=${s.avg_rr ?? "NA"} pnl=${s.total_pnl} fee=${s.total_fee} avg_lev=${s.avg_leverage} long_win=${s.long_win_rate ?? "NA"} short_win=${s.short_win_rate ?? "NA"}`;
        const { text, truncated } = await callGemini({
          apiKey,
          model: settings.geminiModel,
          system: COACH_SYSTEM,
          turns: [{ role: "user", text: `${statLine}\n${data.csv}` }],
          maxOutputTokens: 800,
        });
        setReport({ text, source: "gemini" });
        if (truncated || !splitSections(text)) {
          setNotice("응답이 길이 제한으로 잘렸거나 형식이 달라 저장하지 않았습니다.");
        } else {
          void fetch(apiUrl("/api/coaching/report"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hash: data.hash, report: text }),
          }).catch(() => undefined);
        }
      } catch (err) {
        setReport(local);
        setNotice(
          `Gemini 호출에 실패해 로컬 통계 진단으로 대신합니다: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } catch {
      setNotice("매매 기록을 분석하지 못했습니다. 백엔드 연결을 확인해 주세요.");
    } finally {
      setIsRunning(false);
    }
  };

  if (trades.length === 0) {
    return (
      <div data-testid="coaching-empty" className="py-3 text-center text-[11px] text-slate-400">
        아직 청산한 모의 거래가 없습니다. [거래(시뮬레이션) 진입] 후 [현재가로 거래 청산]을 1회 이상 완료하면 AI
        코칭을 받을 수 있습니다.
      </div>
    );
  }

  const s = analysis?.stats;
  const pct = (v: number | null) => (v === null ? "-" : `${v.toFixed(1)}%`);
  const sections = report ? splitSections(report.text) : null;

  return (
    <div data-testid="coaching-panel" className="space-y-2.5 text-[11px]">
      {s && (
        <div
          data-testid="coaching-stats"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-7"
        >
          <Stat label="총 거래" value={`${s.total}건`} />
          <Stat label="승률" value={pct(s.win_rate)} />
          <Stat label="평균 손익비 (R:R)" value={s.avg_rr === null ? "-" : `1 : ${s.avg_rr.toFixed(2)}`} />
          <Stat
            label="누적 순손익"
            value={`${s.total_pnl >= 0 ? "+" : ""}${s.total_pnl.toFixed(2)}`}
            tone={s.total_pnl >= 0 ? "text-emerald-400" : "text-rose-400"}
          />
          <Stat label="평균 레버리지" value={`${s.avg_leverage}x`} />
          <Stat label={`롱 승률 (${s.long_count}건)`} value={pct(s.long_win_rate)} />
          <Stat label={`숏 승률 (${s.short_count}건)`} value={pct(s.short_win_rate)} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="coaching-run-btn"
          disabled={isRunning}
          onClick={() => void runCoaching()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-1.5 text-xs font-bold text-slate-950 hover:brightness-110 disabled:opacity-50"
        >
          <GraduationCap className="h-3.5 w-3.5" />
          {isRunning ? "매매 기록 분석 중..." : "내 거래 문제점 분석 & 조언 받기"}
        </button>
        {!settings.geminiApiKey.trim() && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 text-amber-300 hover:underline"
          >
            <KeyRound className="h-3 w-3" />
            Gemini 키가 없어 로컬 통계로 진단합니다
          </button>
        )}
        {report && (
          <span data-testid="coaching-source" className="text-slate-400">
            {SOURCE_LABELS[report.source]}
          </span>
        )}
      </div>

      {notice && <div className="text-amber-300">{notice}</div>}

      {report &&
        (sections ? (
          <div data-testid="coaching-report" className="grid gap-2 md:grid-cols-3">
            {sections.map((body, i) => (
              <div key={i} className={`rounded-lg border p-2.5 ${SECTION_STYLES[i]}`}>
                <div className="mb-1 font-bold text-slate-100">
                  {i + 1}. {SECTION_TITLES[i]}
                </div>
                <div className="whitespace-pre-wrap leading-relaxed text-slate-200">{body}</div>
              </div>
            ))}
          </div>
        ) : (
          <div
            data-testid="coaching-report"
            className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-[#111827] p-2.5 leading-relaxed text-slate-200"
          >
            {report.text}
          </div>
        ))}
    </div>
  );
};
