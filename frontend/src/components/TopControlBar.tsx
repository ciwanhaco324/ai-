import React, { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  Cloud,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import {
  AutoRefreshInterval,
  CloudStatus,
  MarketItem,
  MarketType,
  Timeframe,
  TradingStyle,
} from "../types/trading";
import { formatPrice, formatRelativeKo } from "../utils/format";

interface TopControlBarProps {
  marketType: MarketType;
  onMarketTypeChange: (mt: MarketType) => void;
  symbol: string;
  onSymbolChange: (sym: string) => void;
  markets: MarketItem[];
  onMarketSearch: (q: string) => void;
  stylePreset: TradingStyle;
  onStylePresetChange: (style: TradingStyle) => void;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  fullHistory: boolean;
  onSelectFullHistory: () => void;
  autoRefresh: AutoRefreshInterval;
  onAutoRefreshChange: (sec: AutoRefreshInterval) => void;
  lastUpdatedAt: Date | null;
  onManualRefresh: () => void;
  isLoading: boolean;
  cloudStatus: CloudStatus | null;
  onCloudSync: () => void;
  isSyncingCloud: boolean;
  onOpenGlossary: () => void;
  onOpenAiChat: () => void;
  onOpenSettings: () => void;
  isDemo: boolean;
}

const STYLE_OPTIONS: {
  id: TradingStyle;
  label: string;
  timeframes: Timeframe[];
}[] = [
  { id: "scalping", label: "초단타", timeframes: ["1m", "5m"] },
  { id: "day", label: "단타", timeframes: ["15m", "1h"] },
  { id: "swing", label: "스윙", timeframes: ["4h", "1d"] },
];

const FULL_TIMEFRAMES: Timeframe[] = ["1d", "1w"];

export const TopControlBar: React.FC<TopControlBarProps> = ({
  marketType,
  onMarketTypeChange,
  symbol,
  onSymbolChange,
  markets,
  onMarketSearch,
  stylePreset,
  onStylePresetChange,
  timeframe,
  onTimeframeChange,
  fullHistory,
  onSelectFullHistory,
  autoRefresh,
  onAutoRefreshChange,
  lastUpdatedAt,
  onManualRefresh,
  isLoading,
  cloudStatus,
  onCloudSync,
  isSyncingCloud,
  onOpenGlossary,
  onOpenAiChat,
  onOpenSettings,
  isDemo,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const currentStyleObj =
    STYLE_OPTIONS.find((s) => s.id === stylePreset) ?? STYLE_OPTIONS[1];
  const isElectron =
    typeof window !== "undefined" && Boolean(window.electronAPI);

  const filteredMarkets = markets.filter((m) => {
    const q = searchText.trim().toUpperCase();
    if (!q) return true;
    return m.symbol.toUpperCase().includes(q) || m.base.toUpperCase().includes(q);
  });

  return (
    <header
      className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#111827] px-3 py-2 ${
        isElectron ? "pl-20" : ""
      }`}
    >
      {/* Left group: Brand + Spot/Future + Coin Selector + Style & Timeframe */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-2 pr-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-emerald-500 text-xs font-black text-slate-950">
            AI
          </div>
          <div className="hidden sm:block">
            <div className="text-xs font-bold tracking-tight text-slate-100">
              돈벌자
            </div>
            <div className="flex items-center gap-1 text-[10px] text-slate-400">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  isDemo ? "bg-amber-400" : "bg-emerald-400"
                }`}
              />
              {isDemo ? "시뮬레이션 데모 시세" : "Binance 실시간"}
            </div>
          </div>
        </div>

        {/* Spot / Future Toggle */}
        <div
          className="flex rounded-lg border border-slate-700/80 bg-[#0b0f19] p-0.5 text-xs"
          role="group"
          aria-label="마켓 전환"
        >
          <button
            type="button"
            onClick={() => onMarketTypeChange("spot")}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              marketType === "spot"
                ? "bg-cyan-500/20 text-cyan-300 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            현물
          </button>
          <button
            type="button"
            onClick={() => onMarketTypeChange("future")}
            className={`rounded-md px-2.5 py-1 font-semibold transition ${
              marketType === "future"
                ? "bg-amber-500/20 text-amber-300 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            선물
          </button>
        </div>

        {/* Coin Search Dropdown */}
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            data-testid="coin-selector-btn"
            className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0b0f19] px-3 py-1.5 text-xs font-bold text-slate-100 hover:border-cyan-500/60"
          >
            <span>{symbol}</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>

          {dropdownOpen && (
            <div className="absolute left-0 top-full z-50 mt-1.5 w-72 rounded-xl border border-slate-700 bg-[#111827] p-2 shadow-2xl">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => {
                    setSearchText(e.target.value);
                    onMarketSearch(e.target.value);
                  }}
                  placeholder="코인 검색 (BTC, ETH, SOL...)"
                  className="w-full rounded-lg border border-slate-700 bg-[#0b0f19] py-1.5 pl-8 pr-2 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                  autoFocus
                />
              </div>
              <div className="max-h-64 space-y-0.5 overflow-y-auto">
                {filteredMarkets.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-500">
                    검색 결과가 없습니다.
                  </div>
                ) : (
                  filteredMarkets.map((item) => {
                    const isSelected = item.symbol === symbol;
                    const up = item.change_pct >= 0;
                    return (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => {
                          onSymbolChange(item.symbol);
                          setDropdownOpen(false);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          isSelected
                            ? "bg-cyan-500/15 text-cyan-300"
                            : "text-slate-200 hover:bg-slate-800/80"
                        }`}
                      >
                        <div>
                          <div className="font-semibold">{item.symbol}</div>
                          <div className="text-[10px] text-slate-400">
                            ${formatPrice(item.last)}
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[11px] font-semibold ${
                            up ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {up ? "+" : ""}
                          {item.change_pct.toFixed(2)}%
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Trading Style Presets */}
        <div className="flex rounded-lg border border-slate-700/80 bg-[#0b0f19] p-0.5 text-xs">
          {STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onStylePresetChange(opt.id)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                !fullHistory && stylePreset === opt.id
                  ? "bg-slate-700 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Full history (listing date ~ now) */}
        <button
          type="button"
          data-testid="full-history-btn"
          onClick={onSelectFullHistory}
          aria-pressed={fullHistory}
          title="상장일부터 현재까지 전체 기간 (BTC는 2011년부터)"
          className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold transition ${
            fullHistory
              ? "border-violet-400 bg-violet-500 text-slate-950"
              : "border-slate-700/80 bg-[#0b0f19] text-slate-300 hover:border-violet-500/60"
          }`}
        >
          전체 기간 (ALL)
        </button>

        {/* Timeframes for selected style */}
        <div className="flex rounded-lg border border-slate-700/80 bg-[#0b0f19] p-0.5 text-xs">
          {(fullHistory ? FULL_TIMEFRAMES : currentStyleObj.timeframes).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`rounded-md px-2 py-1 font-mono font-semibold transition ${
                timeframe === tf
                  ? "bg-cyan-500 text-slate-950"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      {/* Right group: Auto Refresh + Cloud Sync + Glossary + AI Chat + Settings */}
      <div className="flex flex-wrap items-center gap-1.5">
        {autoRefresh > 0 && (
          <div
            data-testid="live-refresh-badge"
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-2 py-1 text-[11px] font-semibold text-emerald-300"
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span>
              LIVE ·{" "}
              {lastUpdatedAt
                ? lastUpdatedAt.toLocaleTimeString("ko-KR", {
                    hour12: false,
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })
                : "연결 중"}{" "}
              갱신
            </span>
          </div>
        )}

        {/* Auto refresh toggle */}
        <div className="flex items-center rounded-lg border border-slate-700/80 bg-[#0b0f19] p-0.5 text-[11px]">
          <span className="px-1.5 text-slate-400">갱신</span>
          {(
            [
              { sec: 5, label: "실시간(5초)" },
              { sec: 15, label: "15초" },
              { sec: 30, label: "30초" },
              { sec: 60, label: "1분" },
              { sec: 0, label: "OFF" },
            ] as { sec: AutoRefreshInterval; label: string }[]
          ).map((item) => (
            <button
              key={item.sec}
              type="button"
              onClick={() => onAutoRefreshChange(item.sec)}
              className={`rounded px-1.5 py-0.5 font-medium transition ${
                autoRefresh === item.sec
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onManualRefresh}
          title="차트·분석 새로고침"
          className="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0b0f19] px-2 py-1.5 text-xs text-slate-300 hover:border-cyan-500/60 hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-cyan-400" : ""}`} />
        </button>

        {/* Cloud AI Status + Sync */}
        <button
          type="button"
          onClick={onCloudSync}
          disabled={isSyncingCloud}
          title={cloudStatus?.sync_message ?? "클라우드 모델 동기화"}
          className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0b0f19] px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-cyan-500/60"
        >
          <Cloud
            className={`h-3.5 w-3.5 ${
              isSyncingCloud
                ? "animate-pulse text-cyan-400"
                : cloudStatus?.has_model
                  ? "text-emerald-400"
                  : "text-slate-400"
            }`}
          />
          <span className="hidden md:inline text-slate-400">클라우드 학습:</span>
          <span className="font-semibold text-slate-200">
            {formatRelativeKo(cloudStatus?.last_trained_at)}
          </span>
        </button>

        {/* Glossary */}
        <button
          type="button"
          onClick={onOpenGlossary}
          className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0b0f19] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300"
        >
          <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
          <span>용어사전</span>
        </button>

        {/* AI Prompt Drawer */}
        <button
          type="button"
          onClick={onOpenAiChat}
          className="flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-1.5 text-xs font-bold text-slate-950 shadow-sm hover:brightness-110"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>AI 질문</span>
        </button>

        {/* Settings */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="설정"
          aria-label="설정"
          className="flex items-center justify-center rounded-lg border border-slate-700/80 bg-[#0b0f19] p-1.5 text-slate-300 hover:border-cyan-500/60 hover:text-white"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
};
