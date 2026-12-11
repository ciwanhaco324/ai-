import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BellRing, X } from "lucide-react";
import { AiChatDrawer } from "./components/AiChatDrawer";
import { CoachingPanel } from "./components/CoachingPanel";
import { AnalysisPanel } from "./components/AnalysisPanel";
import { GlossaryModal } from "./components/GlossaryModal";
import { SettingsModal } from "./components/SettingsModal";
import { getBinanceFeeRate, SimulationPanel } from "./components/SimulationPanel";
import { TopControlBar } from "./components/TopControlBar";
import { TradingChart } from "./components/TradingChart";
import {
  ActiveSimPosition,
  AnalysisResponse,
  AppSettings,
  AutoRefreshInterval,
  BtcEvent,
  CandlePoint,
  ChartDrawing,
  CloudStatus,
  ForecastPoint,
  MarketItem,
  MarketType,
  OrderType,
  PriceAlert,
  SimulationOverlay,
  Timeframe,
  TradeJournalEntry,
  TradingStyle,
} from "./types/trading";
import { formatPrice } from "./utils/format";
import { DEFAULT_GEMINI_MODEL, normalizeGeminiModel } from "./utils/gemini";

const SETTINGS_STORAGE_KEY = "crypto_ai_trader_settings_v1";
const DRAWINGS_STORAGE_PREFIX = "crypto_ai_drawings_v1::";
const VIEW_STATE_STORAGE_KEY = "crypto_ai_trader_view_v1";
const TRADE_JOURNAL_STORAGE_KEY = "crypto_ai_trade_journal_v1";
const PRICE_ALERTS_STORAGE_KEY = "crypto_ai_price_alerts_v1";

interface SavedViewState {
  marketType: MarketType;
  symbol: string;
  stylePreset: TradingStyle;
  timeframe: Timeframe;
  fullHistory: boolean;
}

function loadSavedViewState(): SavedViewState {
  try {
    const raw = localStorage.getItem(VIEW_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedViewState>;
      const fullHistory = parsed.fullHistory === true;
      // 주봉은 전체 기간 모드에서만 선택할 수 있다
      const timeframe =
        !fullHistory && parsed.timeframe === "1w" ? "1d" : parsed.timeframe || "15m";
      return {
        marketType: parsed.marketType === "future" ? "future" : "spot",
        symbol: parsed.symbol || "BTC/USDT",
        stylePreset:
          parsed.stylePreset === "scalping" || parsed.stylePreset === "swing"
            ? parsed.stylePreset
            : "day",
        timeframe,
        fullHistory,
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
    fullHistory: false,
  };
}

function playAlertBeep(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // ignore audio restrictions
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  geminiApiKey: "",
  geminiModel: DEFAULT_GEMINI_MODEL,
  cloudRepo: "crypto-ai-trader/cloud-models",
  cloudBranch: "main",
};

const EMPTY_CANDLES: CandlePoint[] = [];
const EMPTY_FORECAST: ForecastPoint[] = [];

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
  const [fullHistory, setFullHistory] = useState(initialView.fullHistory);
  const [autoRefresh, setAutoRefresh] = useState<AutoRefreshInterval>(5);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        VIEW_STATE_STORAGE_KEY,
        JSON.stringify({ marketType, symbol, stylePreset, timeframe, fullHistory })
      );
    } catch {
      // ignore
    }
  }, [marketType, symbol, stylePreset, timeframe, fullHistory]);

  const [btcEvents, setBtcEvents] = useState<BtcEvent[]>([]);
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
  const [simEntryTime, setSimEntryTime] = useState<number | null>(null);
  const [simTpPrice, setSimTpPrice] = useState<number | null>(null);
  const [simSlPrice, setSimSlPrice] = useState<number | null>(null);
  const [simLeverage, setSimLeverage] = useState<number>(10);
  const [simMargin, setSimMargin] = useState<number>(1000);
  const [simOrderType, setSimOrderType] = useState<OrderType>("maker");
  const [simUseBnb, setSimUseBnb] = useState<boolean>(false);
  const [simFeePct, setSimFeePct] = useState<number>(() =>
    getBinanceFeeRate(initialView.marketType, "maker", false)
  );
  const [simShowOnChart, setSimShowOnChart] = useState<boolean>(true);
  const [activePosition, setActivePosition] = useState<ActiveSimPosition | null>(null);
  const [simOverlay, setSimOverlay] = useState<SimulationOverlay>({
    enabled: false,
    direction: "LONG",
    entryPrice: 0,
    entryTime: null,
    tpPrice: null,
    slPrice: null,
    liquidationPrice: null,
  });

  // Virtual Trade Journal
  const [tradeJournal, setTradeJournal] = useState<TradeJournalEntry[]>(() => {
    try {
      const raw = localStorage.getItem(TRADE_JOURNAL_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as TradeJournalEntry[]) : [];
    } catch {
      return [];
    }
  });

  const persistJournal = useCallback(
    (updater: (prev: TradeJournalEntry[]) => TradeJournalEntry[]) => {
      setTradeJournal((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(TRADE_JOURNAL_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  // Price Alerts
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => {
    try {
      const raw = localStorage.getItem(PRICE_ALERTS_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PriceAlert[]) : [];
    } catch {
      return [];
    }
  });
  const [triggeredToast, setTriggeredToast] = useState<string | null>(null);

  const persistAlerts = useCallback(
    (updater: (prev: PriceAlert[]) => PriceAlert[]) => {
      setPriceAlerts((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(PRICE_ALERTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );

  // Settings State
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        const merged = {
          ...DEFAULT_SETTINGS,
          ...(JSON.parse(saved) as Partial<AppSettings>),
        };
        return { ...merged, geminiModel: normalizeGeminiModel(merged.geminiModel) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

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
          setSettings((prev) => ({
            ...prev,
            ...saved,
            geminiModel: normalizeGeminiModel(saved.geminiModel ?? prev.geminiModel),
          }));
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

  // 현재 화면의 조회 조건. 늦게 도착한 이전 종목·주기의 응답을 버리는 데 쓴다.
  const viewKey = `${symbol}::${marketType}::${timeframe}::${fullHistory ? "all" : "recent"}`;
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;
  const fullLoadedKeyRef = useRef("");
  const pendingKeyRef = useRef("");
  const [analysisKey, setAnalysisKey] = useState("");

  const fetchAnalysis = useCallback(
    async (silent = false) => {
      // 같은 화면의 요청이 진행 중이면 자동 갱신은 건너뛴다
      if (silent && pendingKeyRef.current === viewKey) return;
      pendingKeyRef.current = viewKey;
      if (!silent) {
        setIsLoading(true);
      }
      setErrorMsg(null);
      // 전체 기간은 첫 로드와 수동 새로고침에서만 모두 받고, 자동 갱신은 최근 봉만 받아 이어 붙인다
      const needFull =
        fullHistory && (!silent || fullLoadedKeyRef.current !== viewKey);
      try {
        const res = await fetch(
          apiUrl(
            `/api/analysis?symbol=${encodeURIComponent(
              symbol
            )}&market_type=${marketType}&timeframe=${timeframe}${
              needFull ? "&full=true" : ""
            }`
          )
        );
        if (!res.ok) {
          throw new Error(`API 오류 (${res.status})`);
        }
        const data = (await res.json()) as AnalysisResponse;
        if (viewKeyRef.current !== viewKey) return;
        if (needFull) fullLoadedKeyRef.current = viewKey;
        const mergeTail = fullHistory && !needFull;
        setAnalysis((prev) => {
          if (!mergeTail || !prev || prev.is_demo !== data.is_demo) return data;
          const cut = data.candles[0]?.time ?? Infinity;
          return {
            ...data,
            candles: [...prev.candles.filter((c) => c.time < cut), ...data.candles],
          };
        });
        setAnalysisKey(viewKey);
        setCloudStatus(data.cloud_status);
        setLastUpdatedAt(new Date());
        setSimEntryPrice((prev) =>
          prev > 0 ? prev : Number(data.indicators.price.toFixed(6))
        );
      } catch (err) {
        if (!silent && viewKeyRef.current === viewKey) {
          setErrorMsg(
            err instanceof Error ? err.message : "데이터 조회에 실패했습니다."
          );
        }
      } finally {
        if (pendingKeyRef.current === viewKey) pendingKeyRef.current = "";
        if (!silent && viewKeyRef.current === viewKey) {
          setIsLoading(false);
        }
      }
    },
    [apiUrl, fullHistory, marketType, symbol, timeframe, viewKey]
  );

  useEffect(() => {
    void fetchMarkets();
  }, [fetchMarkets]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(apiUrl("/api/events"));
        if (res.ok) setBtcEvents(((await res.json()) as { events: BtcEvent[] }).events);
      } catch {
        // 이벤트 없이도 차트는 동작
      }
    })();
  }, [apiUrl]);

  // 진행 중인 모의 포지션은 종목·마켓이 바뀔 때만 초기화한다 (차트 주기·전체 기간 전환 시 유지)
  useEffect(() => {
    setActivePosition(null);
  }, [symbol, marketType]);

  useEffect(() => {
    setSimEntryPrice(0);
    setSimEntryTime(null);
    setSimTpPrice(null);
    setSimSlPrice(null);
    void fetchAnalysis(false);
  }, [fetchAnalysis]);

  useEffect(() => {
    if (autoRefresh === 0) return;
    const timer = setInterval(() => {
      void fetchAnalysis(true);
    }, autoRefresh * 1000);
    return () => clearInterval(timer);
  }, [autoRefresh, fetchAnalysis]);

  // Evaluate Price Alerts on live price updates
  const currentPrice = analysis?.indicators.price ?? 0;
  useEffect(() => {
    if (currentPrice <= 0) return;
    let newlyTriggeredMsg: string | null = null;

    setPriceAlerts((prev) => {
      let changed = false;
      const next = prev.map((a) => {
        if (a.triggered || a.symbol !== symbol || a.marketType !== marketType) {
          return a;
        }
        const hit =
          (a.condition === "above" && currentPrice >= a.targetPrice) ||
          (a.condition === "below" && currentPrice <= a.targetPrice);
        if (hit) {
          changed = true;
          newlyTriggeredMsg = `${symbol} 목표가 $${formatPrice(a.targetPrice)} ${
            a.condition === "above" ? "상향 돌파" : "하향 돌파"
          } (현재 $${formatPrice(currentPrice)})`;
          return { ...a, triggered: true };
        }
        return a;
      });
      if (changed) {
        try {
          localStorage.setItem(PRICE_ALERTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      }
      return prev;
    });

    if (newlyTriggeredMsg) {
      setTriggeredToast(newlyTriggeredMsg);
      playAlertBeep();
    }
  }, [currentPrice, marketType, symbol]);

  const handleStyleChange = (style: TradingStyle) => {
    setStylePreset(style);
    setFullHistory(false);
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
        void fetchAnalysis(true);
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

  const handleResetSimulation = () => {
    setActivePosition(null);
    setSimDirection("LONG");
    setSimEntryPrice(currentPrice > 0 ? Number(currentPrice.toFixed(6)) : 0);
    setSimEntryTime(null);
    setSimTpPrice(null);
    setSimSlPrice(null);
    setSimLeverage(marketType === "spot" ? 1 : 10);
    setSimMargin(1000);
    setSimOrderType("maker");
    setSimUseBnb(false);
    setSimFeePct(getBinanceFeeRate(marketType, "maker", false));
  };

  const handleOpenPosition = () => {
    const safeEntry = simEntryPrice > 0 ? simEntryPrice : Number(currentPrice.toFixed(6));
    if (safeEntry <= 0) return;
    const effDir = marketType === "spot" ? "LONG" : simDirection;
    const effLev = marketType === "spot" ? 1 : simLeverage;
    const effTime = simEntryTime ?? latestCandleTime;
    setSimEntryPrice(safeEntry);
    setSimEntryTime(effTime);
    setSimShowOnChart(true);
    setActivePosition({
      id: `pos-${Date.now()}`,
      symbol,
      marketType,
      direction: effDir,
      entryPrice: safeEntry,
      entryTime: effTime,
      leverage: effLev,
      marginUsdt: simMargin,
      feeRatePct: simFeePct,
      tpPrice: simTpPrice,
      slPrice: simSlPrice,
      openedAt: new Date().toLocaleTimeString("ko-KR", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
      openedAtMs: Date.now(),
      entryRsi: analysis?.indicators.rsi ?? null,
      entryAiUp: analysis?.prediction.up_probability ?? null,
    });
  };

  const handleClosePosition = (closeInfo: {
    exitPrice: number;
    roundtripFee: number;
    netPnl: number;
    netRoePct: number;
  }) => {
    if (!activePosition) return;
    const closedEntry: TradeJournalEntry = {
      id: `trade-${Date.now()}`,
      symbol: activePosition.symbol,
      marketType: activePosition.marketType,
      direction: activePosition.direction,
      entryPrice: activePosition.entryPrice,
      exitPrice: closeInfo.exitPrice,
      leverage: activePosition.leverage,
      marginUsdt: activePosition.marginUsdt,
      roundtripFee: closeInfo.roundtripFee,
      netPnl: closeInfo.netPnl,
      netRoePct: closeInfo.netRoePct,
      closedAt: new Date().toLocaleTimeString("ko-KR", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
      entryRsi: activePosition.entryRsi,
      entryAiUp: activePosition.entryAiUp,
      holdMinutes: Number(((Date.now() - activePosition.openedAtMs) / 60000).toFixed(1)),
    };
    persistJournal((prev) => [closedEntry, ...prev]);
    setActivePosition(null);
  };

  const latestCandleTime =
    analysis && analysis.candles.length > 0
      ? analysis.candles[analysis.candles.length - 1].time
      : null;

  const activeSymbolAlerts = useMemo(
    () =>
      priceAlerts.filter(
        (a) => a.symbol === symbol && a.marketType === marketType
      ),
    [marketType, priceAlerts, symbol]
  );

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
        fullHistory={fullHistory}
        onSelectFullHistory={() => {
          setFullHistory(true);
          if (timeframe !== "1w") setTimeframe("1d");
        }}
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

      {/* Price Alert Triggered Toast Banner */}
      {triggeredToast && (
        <div
          data-testid="price-alert-toast"
          className="flex items-center justify-between border-b border-yellow-500/40 bg-yellow-950/50 px-4 py-2 text-xs font-semibold text-yellow-200"
        >
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 animate-bounce text-yellow-400" />
            <span>[목표가 알림 도달] {triggeredToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setTriggeredToast(null)}
            aria-label="알림 배너 닫기"
            className="text-yellow-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Demo / Error Notice */}
      {(analysis?.notice || errorMsg) && (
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
            candles={analysis?.candles ?? EMPTY_CANDLES}
            dataKey={analysisKey}
            fullHistory={fullHistory}
            autoLevels={analysis?.auto_levels ?? null}
            forecast={analysis?.forecast ?? EMPTY_FORECAST}
            events={btcEvents}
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
            onClearMarkers={() =>
              persistDrawings((prev) => prev.filter((item) => item.type !== "marker"))
            }
            onClearTrendlines={() =>
              persistDrawings((prev) => prev.filter((item) => item.type !== "trendline"))
            }
            onClearLines={() => {
              persistDrawings((prev) =>
                prev.filter((item) => item.type !== "horizontal")
              );
              setShowSignalOverlay(false);
              setSimShowOnChart(false);
            }}
            onClearAllChart={() => {
              persistDrawings(() => []);
              setShowSignalOverlay(false);
              setSimShowOnChart(false);
              setSimEntryTime(null);
            }}
            onSelectCandlePoint={({ price, time }) => {
              setSimEntryPrice(price);
              setSimEntryTime(time);
              setSimShowOnChart(true);
            }}
            priceAlerts={activeSymbolAlerts}
            currentPrice={currentPrice}
            onAddPriceAlert={(targetPrice) => {
              const condition = targetPrice >= currentPrice ? "above" : "below";
              persistAlerts((prev) => [
                ...prev,
                {
                  id: `alert-${Date.now()}`,
                  symbol,
                  marketType,
                  targetPrice,
                  condition,
                  triggered: false,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }}
            onDeletePriceAlert={(id) =>
              persistAlerts((prev) => prev.filter((a) => a.id !== id))
            }
            onClearPriceAlerts={() =>
              persistAlerts((prev) =>
                prev.filter(
                  (a) => !(a.symbol === symbol && a.marketType === marketType)
                )
              )
            }
          />

          <SimulationPanel
            symbol={symbol}
            currentPrice={currentPrice}
            latestCandleTime={latestCandleTime}
            marketType={marketType}
            fundingRatePct={analysis?.market_info.funding_rate_pct ?? null}
            direction={simDirection}
            onDirectionChange={setSimDirection}
            entryPrice={simEntryPrice}
            entryTime={simEntryTime}
            onSelectCurrentEntry={(p, t) => {
              setSimEntryPrice(p);
              setSimEntryTime(t);
              setSimShowOnChart(true);
            }}
            onEntryPriceChange={setSimEntryPrice}
            tpPrice={simTpPrice}
            onTpPriceChange={setSimTpPrice}
            slPrice={simSlPrice}
            onSlPriceChange={setSimSlPrice}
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
            onResetSimulation={handleResetSimulation}
            activePosition={activePosition}
            onOpenPosition={handleOpenPosition}
            onClosePosition={handleClosePosition}
            tradeJournal={tradeJournal}
            onDeleteJournalEntry={(id) =>
              persistJournal((prev) => prev.filter((item) => item.id !== id))
            }
            onResetPnl={() => persistJournal(() => [])}
            coachingPanel={
              <CoachingPanel
                trades={tradeJournal}
                settings={settings}
                apiUrl={apiUrl}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            }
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
              const fallbackDir =
                analysis.signal.direction === "WAIT"
                  ? analysis.prediction.up_probability >= 50
                    ? "LONG"
                    : "SHORT"
                  : analysis.signal.direction;
              setSimDirection(marketType === "spot" ? "LONG" : fallbackDir);
              setSimEntryPrice(analysis.signal.entry_price);
              setSimEntryTime(latestCandleTime);
              setSimTpPrice(analysis.signal.take_profit_1);
              setSimSlPrice(analysis.signal.stop_loss);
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
