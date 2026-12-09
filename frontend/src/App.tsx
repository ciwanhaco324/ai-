import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { AiChatDrawer } from "./components/AiChatDrawer";
import { AnalysisPanel } from "./components/AnalysisPanel";
import { GlossaryModal } from "./components/GlossaryModal";
import { SettingsModal } from "./components/SettingsModal";
import { getBinanceFeeRate, SimulationPanel } from "./components/SimulationPanel";
import { TopControlBar } from "./components/TopControlBar";
import { TradingChart } from "./components/TradingChart";
import {
  AnalysisResponse,
  AppSettings,
  AutoRefreshInterval,
  ChartDrawing,
  CloudStatus,
  MarketItem,
  MarketType,
  OrderType,
  SimulationOverlay,
  Timeframe,
  TradingStyle,
} from "./types/trading";
import { formatPrice } from "./utils/format";

const SETTINGS_STORAGE_KEY = "crypto_ai_trader_settings_v1";
const DRAWINGS_STORAGE_PREFIX = "crypto_ai_drawings_v1::";
const VIEW_STATE_STORAGE_KEY = "crypto_ai_trader_view_v1";

interface SavedViewState {
  marketType: MarketType;
  symbol: string;
  stylePreset: TradingStyle;
  timeframe: Timeframe;
}

function loadSavedViewState(): SavedViewState {
  try {
    const raw = localStorage.getItem(VIEW_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedViewState>;
      return {
        marketType: parsed.marketType === "future" ? "future" : "spot",
        symbol: parsed.symbol || "BTC/USDT",
        stylePreset:
          parsed.stylePreset === "scalping" || parsed.stylePreset === "swing"
            ? parsed.stylePreset
            : "day",
        timeframe: parsed.timeframe || "15m",
      };
    }
  } catch {
    // ignore
  }
  return {
    marketType: "spot",
    symbol: "BTC/USDT",
    stylePreset: "day",
    timeframe: "15m",
  };
}

const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
  cloudRepo: "crypto-ai-trader/cloud-models",
  cloudBranch: "main",
};

const STYLE_DEFAULT_TF: Record<TradingStyle, Timeframe> = {
  scalping: "5m",
  day: "15m",
  swing: "4h",
};

export function App() {
  const initialView = useMemo(() => loadSavedViewState(), []);
  const [backendBaseUrl, setBackendBaseUrl] = useState("");
  const [marketType, setMarketType] = useState<MarketType>(initialView.marketType);
  const [symbol, setSymbol] = useState(initialView.symbol);
  const [stylePreset, setStylePreset] = useState<TradingStyle>(initialView.stylePreset);
  const [timeframe, setTimeframe] = useState<Timeframe>(initialView.timeframe);
  const [autoRefresh, setAutoRefresh] = useState<AutoRefreshInterval>(5);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        VIEW_STATE_STORAGE_KEY,
        JSON.stringify({ marketType, symbol, stylePreset, timeframe })
      );
    } catch {
      // ignore
    }
  }, [marketType, symbol, stylePreset, timeframe]);

  const [markets, setMarkets] = useState<MarketItem[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showSignalOverlay, setShowSignalOverlay] = useState(false);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Simulation State (Binance VIP 0 standard)
  const [simDirection, setSimDirection] = useState<"LONG" | "SHORT">("LONG");
  const [simEntryPrice, setSimEntryPrice] = useState<number>(0);
  const [simLeverage, setSimLeverage] = useState<number>(10);
  const [simMargin, setSimMargin] = useState<number>(1000);
  const [simOrderType, setSimOrderType] = useState<OrderType>("maker");
  const [simUseBnb, setSimUseBnb] = useState<boolean>(false);
  const [simFeePct, setSimFeePct] = useState<number>(() =>
    getBinanceFeeRate(initialView.marketType, "maker", false)
  );
  const [simShowOnChart, setSimShowOnChart] = useState<boolean>(true);
  const [simOverlay, setSimOverlay] = useState<SimulationOverlay>({
    enabled: false,
    direction: "LONG",
    entryPrice: 0,
    liquidationPrice: null,
  });

  // Settings State
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(saved) as Partial<AppSettings>) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  // Resolve Electron IPC backend URL & persisted settings if inside Electron
  useEffect(() => {
    if (!window.electronAPI) return;
    void (async () => {
      try {
        const [url, saved] = await Promise.all([
          window.electronAPI!.getBackendUrl(),
          window.electronAPI!.getSettings(),
        ]);
        if (url) setBackendBaseUrl(url);
        if (saved && Object.keys(saved).length > 0) {
          setSettings((prev) => ({ ...prev, ...saved }));
        }
      } catch {
        // fallback to Vite proxy relative /api
      }
    })();
  }, []);

  const apiUrl = useCallback(
    (path: string) => `${backendBaseUrl}${path}`,
    [backendBaseUrl]
  );

  // Drawings persisted per (symbol, marketType, timeframe)
  const drawingStorageKey = useMemo(
    () => `${DRAWINGS_STORAGE_PREFIX}${symbol}::${marketType}::${timeframe}`,
    [symbol, marketType, timeframe]
  );

  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(drawingStorageKey);
      setDrawings(raw ? (JSON.parse(raw) as ChartDrawing[]) : []);
    } catch {
      setDrawings([]);
    }
  }, [drawingStorageKey]);

  const persistDrawings = useCallback(
    (updater: (prev: ChartDrawing[]) => ChartDrawing[]) => {
      setDrawings((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(drawingStorageKey, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [drawingStorageKey]
  );

  const fetchMarkets = useCallback(
    async (query = "") => {
      try {
        const res = await fetch(
          apiUrl(
            `/api/markets?market_type=${marketType}&q=${encodeURIComponent(query)}&limit=50`
          )
        );
        if (!res.ok) return;
        const data = (await res.json()) as { markets: MarketItem[] };
        setMarkets(data.markets ?? []);
      } catch {
        // ignore transient errors
      }
    },
    [apiUrl, marketType]
  );

  useEffect(() => {
    setSimFeePct(getBinanceFeeRate(marketType, simOrderType, simUseBnb));
  }, [marketType, simOrderType, simUseBnb]);

  const fetchAnalysis = useCallback(
    async (silent = false) => {
      if (!silent) {
        setIsLoading(true);
      }
      setErrorMsg(null);
      try {
        const res = await fetch(
          apiUrl(
            `/api/analysis?symbol=${encodeURIComponent(
              symbol
            )}&market_type=${marketType}&timeframe=${timeframe}`
          )
        );
        if (!res.ok) {
          throw new Error(`API 오류 (${res.status})`);
        }
        const data = (await res.json()) as AnalysisResponse;
        setAnalysis(data);
        setCloudStatus(data.cloud_status);
        setLastUpdatedAt(new Date());
        setSimEntryPrice((prev) =>
          prev > 0 ? prev : Number(data.indicators.price.toFixed(6))
        );
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : "데이터 조회에 실패했습니다."
          );
        }
      } finally {
        if (!silent) {
          setIsLoading(false);
        }
      }
    },
    [apiUrl, marketType, symbol, timeframe]
  );

  useEffect(() => {
    void fetchMarkets();
  }, [fetchMarkets]);

  useEffect(() => {
    setSimEntryPrice(0);
    void fetchAnalysis(false);
  }, [fetchAnalysis]);

  useEffect(() => {
    if (autoRefresh === 0) return;
    const timer = setInterval(() => {
      void fetchAnalysis(true);
    }, autoRefresh * 1000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchAnalysis]);

  const handleStyleChange = (style: TradingStyle) => {
    setStylePreset(style);
    setTimeframe(STYLE_DEFAULT_TF[style]);
  };

  const handleCloudSync = async (repoOverride?: string, branchOverride?: string) => {
    setIsSyncingCloud(true);
    try {
      const res = await fetch(apiUrl("/api/cloud/sync"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: repoOverride ?? settings.cloudRepo,
          branch: branchOverride ?? settings.cloudBranch,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { status: CloudStatus };
        setCloudStatus(data.status);
        void fetchAnalysis();
      }
    } catch {
      // ignore
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handleSaveSettings = (next: AppSettings, triggerSync: boolean) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (window.electronAPI) {
      void window.electronAPI.saveSettings(next);
    }
    if (triggerSync) {
      void handleCloudSync(next.cloudRepo, next.cloudBranch);
    }
  };

  const currentPrice = analysis?.indicators.price ?? 0;
  const change24h = analysis?.market_info.change_24h_pct ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-[#0b0f19] text-slate-100">
      <TopControlBar
        marketType={marketType}
        onMarketTypeChange={setMarketType}
        symbol={symbol}
        onSymbolChange={setSymbol}
        markets={markets}
        onMarketSearch={(q) => void fetchMarkets(q)}
        stylePreset={stylePreset}
        onStylePresetChange={handleStyleChange}
        timeframe={timeframe}
        onTimeframeChange={setTimeframe}
        autoRefresh={autoRefresh}
        onAutoRefreshChange={setAutoRefresh}
        lastUpdatedAt={lastUpdatedAt}
        onManualRefresh={() => void fetchAnalysis(false)}
        isLoading={isLoading}
        cloudStatus={cloudStatus}
        onCloudSync={() => void handleCloudSync()}
        isSyncingCloud={isSyncingCloud}
        onOpenGlossary={() => setGlossaryOpen(true)}
        onOpenAiChat={() => setAiChatOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        isDemo={analysis?.is_demo ?? false}
      />

      {/* Demo / Error Notice */}
      {(analysis?.is_demo || errorMsg) && (
        <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-950/30 px-4 py-1.5 text-[11px] text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {errorMsg ??
                analysis?.notice ??
                "현재 오프라인 데모 시세 모드로 동작 중입니다."}
            </span>
          </div>
          {analysis && (
            <span className="font-mono text-amber-300">
              {analysis.symbol} ${formatPrice(currentPrice)} ({change24h >= 0 ? "+" : ""}
              {change24h.toFixed(2)}%)
            </span>
          )}
        </div>
      )}

      {/* Main Workspace */}
      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-12">
        {/* Left Column: Chart + Simulation Mode */}
        <div className="flex flex-col gap-3 lg:col-span-8">
          <TradingChart
            symbol={symbol}
            timeframe={timeframe}
            candles={analysis?.candles ?? []}
            signal={analysis?.signal ?? null}
            showSignalOverlay={showSignalOverlay}
            simulationOverlay={simOverlay}
            drawings={drawings}
            onAddDrawing={(d) => persistDrawings((prev) => [...prev, d])}
            onUpdateDrawing={(updated) =>
              persistDrawings((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item))
              )
            }
            onDeleteDrawing={(id) =>
              persistDrawings((prev) => prev.filter((item) => item.id !== id))
            }
            onClearDrawings={() => persistDrawings(() => [])}
            onSelectCandlePrice={(p) => setSimEntryPrice(p)}
          />

          <SimulationPanel
            currentPrice={currentPrice}
            marketType={marketType}
            fundingRatePct={analysis?.market_info.funding_rate_pct ?? null}
            direction={simDirection}
            onDirectionChange={setSimDirection}
            entryPrice={simEntryPrice}
            onEntryPriceChange={setSimEntryPrice}
            leverage={simLeverage}
            onLeverageChange={setSimLeverage}
            marginUsdt={simMargin}
            onMarginUsdtChange={setSimMargin}
            orderType={simOrderType}
            onOrderTypeChange={setSimOrderType}
            useBnbDiscount={simUseBnb}
            onUseBnbDiscountChange={setSimUseBnb}
            feeRatePct={simFeePct}
            onFeeRatePctChange={setSimFeePct}
            showOnChart={simShowOnChart}
            onShowOnChartChange={setSimShowOnChart}
            onOverlayChange={setSimOverlay}
          />
        </div>

        {/* Right Column: AI Prediction + Signal Recommendation */}
        <div className="lg:col-span-4">
          <AnalysisPanel
            analysis={analysis}
            showSignalOverlay={showSignalOverlay}
            onToggleSignalOverlay={() => setShowSignalOverlay((v) => !v)}
            onApplySignalToSimulation={() => {
              if (!analysis) return;
              setSimDirection(analysis.signal.direction);
              setSimEntryPrice(analysis.signal.entry_price);
              setSimShowOnChart(true);
            }}
          />
        </div>
      </main>

      <GlossaryModal isOpen={glossaryOpen} onClose={() => setGlossaryOpen(false)} />

      <AiChatDrawer
        isOpen={aiChatOpen}
        onClose={() => setAiChatOpen(false)}
        analysis={analysis}
        settings={settings}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSave={handleSaveSettings}
      />
    </div>
  );
}

export default App;
