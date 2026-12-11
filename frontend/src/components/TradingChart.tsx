import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
  PriceScaleMode,
  SeriesMarker,
  Time,
  createChart,
} from "lightweight-charts";
import {
  Activity,
  Bell,
  BookmarkPlus,
  CalendarClock,
  Check,
  Eraser,
  Minus,
  MousePointer,
  Pencil,
  Ruler,
  RotateCcw,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import {
  AutoLevels,
  BtcEvent,
  CandlePoint,
  ChartDrawing,
  DrawingTool,
  ForecastPoint,
  PriceAlert,
  SimulationOverlay,
  TradeSignal,
  TrendlinePoint,
} from "../types/trading";
import { ForecastBand } from "../utils/forecastBand";
import { formatPrice } from "../utils/format";

interface TradingChartProps {
  symbol: string;
  timeframe: string;
  candles: CandlePoint[];
  /** candles가 속한 종목·마켓·주기. 바뀌면 화면에 맞춰 다시 배치한다. */
  dataKey: string;
  fullHistory: boolean;
  autoLevels: AutoLevels | null;
  forecast: ForecastPoint[];
  events: BtcEvent[];
  signal: TradeSignal | null;
  showSignalOverlay: boolean;
  simulationOverlay: SimulationOverlay;
  drawings: ChartDrawing[];
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (drawing: ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onClearMarkers: () => void;
  onClearTrendlines: () => void;
  onClearLines: () => void;
  onClearAllChart: () => void;
  onSelectCandlePoint: (point: { price: number; time: number }) => void;
  priceAlerts: PriceAlert[];
  currentPrice: number;
  onAddPriceAlert: (targetPrice: number) => void;
  onDeletePriceAlert: (id: string) => void;
  onClearPriceAlerts: () => void;
}

const TOGGLES_STORAGE_KEY = "crypto_ai_chart_toggles_v1";

interface ChartToggles {
  levels: boolean;
  forecast: boolean;
  events: boolean;
}

function loadToggles(): ChartToggles {
  const defaults = { levels: false, forecast: false, events: true };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(TOGGLES_STORAGE_KEY) ?? "{}") };
  } catch {
    return defaults;
  }
}

function priceFormatFor(candles: CandlePoint[]) {
  const price = candles[candles.length - 1]?.close ?? 1;
  const precision = price >= 100 ? 2 : price >= 1 ? 4 : price >= 0.01 ? 5 : 8;
  return { type: "price" as const, precision, minMove: Number((10 ** -precision).toFixed(8)) };
}

/** 이벤트를 해당 날짜가 속한 캔들에 연결한다. 상장 전 이벤트는 제외. */
function placeEvents(events: BtcEvent[], candles: CandlePoint[]) {
  return events.flatMap((event) => {
    let lo = 0;
    let hi = candles.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time <= event.time) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return found >= 0 ? [{ event, candle: candles[found] }] : [];
  });
}

const ToggleButton: React.FC<{
  on: boolean;
  onToggle: () => void;
  testId: string;
  label: string;
  title: string;
  icon: React.ReactNode;
  activeClass: string;
}> = ({ on, onToggle, testId, label, title, icon, activeClass }) => (
  <button
    type="button"
    data-testid={testId}
    aria-pressed={on}
    onClick={onToggle}
    title={title}
    className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition ${
      on ? activeClass : "bg-[#0b0f19] text-slate-400 hover:bg-slate-800"
    }`}
  >
    {icon}
    <span>
      {label} {on ? "ON" : "OFF"}
    </span>
  </button>
);

export const TradingChart: React.FC<TradingChartProps> = ({
  symbol,
  timeframe,
  candles,
  dataKey,
  fullHistory,
  autoLevels,
  forecast,
  events,
  signal,
  showSignalOverlay,
  simulationOverlay,
  drawings,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onClearMarkers,
  onClearTrendlines,
  onClearLines,
  onClearAllChart,
  onSelectCandlePoint,
  priceAlerts,
  currentPrice,
  onAddPriceAlert,
  onDeletePriceAlert,
  onClearPriceAlerts,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const trendSeriesRef = useRef<ISeriesApi<"Line">[]>([]);

  const autoLinesRef = useRef<IPriceLine[]>([]);
  const forecastRef = useRef<{
    upper: ISeriesApi<"Line">;
    mid: ISeriesApi<"Line">;
    lower: ISeriesApi<"Line">;
    band: ForecastBand;
  } | null>(null);

  const [toggles, setToggles] = useState<ChartToggles>(loadToggles);
  const flip = (key: keyof ChartToggles) => setToggles((t) => ({ ...t, [key]: !t[key] }));
  useEffect(() => {
    try {
      localStorage.setItem(TOGGLES_STORAGE_KEY, JSON.stringify(toggles));
    } catch {
      // ignore
    }
  }, [toggles]);

  const eventsVisible = fullHistory && toggles.events;
  const placedEvents = useMemo(
    () => (eventsVisible ? placeEvents(events, candles) : []),
    [candles, events, eventsVisible]
  );
  const placedEventsRef = useRef(placedEvents);
  placedEventsRef.current = placedEvents;
  const [eventPopup, setEventPopup] = useState<{
    event: BtcEvent;
    x: number;
    y: number;
    pinned: boolean;
  } | null>(null);

  const [activeTool, setActiveTool] = useState<DrawingTool>("none");
  const [noteInput, setNoteInput] = useState("핵심 매물대");
  const [lineLabelInput, setLineLabelInput] = useState("지지/저항");
  const [pendingTrendPoint, setPendingTrendPoint] = useState<TrendlinePoint | null>(null);
  const [alertPriceInput, setAlertPriceInput] = useState("");
  const [hoverInfo, setHoverInfo] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editPrice1, setEditPrice1] = useState("");
  const [editPrice2, setEditPrice2] = useState("");

  // Refs for latest click handler state & callbacks without recreating chart
  const toolRef = useRef(activeTool);
  const noteRef = useRef(noteInput);
  const lineLabelRef = useRef(lineLabelInput);
  const pendingTrendRef = useRef(pendingTrendPoint);
  const candlesRef = useRef(candles);
  const prevChartKeyRef = useRef("");
  const focusForecastRef = useRef(false);
  const onAddDrawingRef = useRef(onAddDrawing);
  const onSelectCandlePointRef = useRef(onSelectCandlePoint);

  toolRef.current = activeTool;
  noteRef.current = noteInput;
  lineLabelRef.current = lineLabelInput;
  pendingTrendRef.current = pendingTrendPoint;
  candlesRef.current = candles;
  onAddDrawingRef.current = onAddDrawing;
  onSelectCandlePointRef.current = onSelectCandlePoint;

  // Initialize chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "#0b0f19" },
        textColor: "#94a3b8",
      },
      grid: {
        vertLines: { color: "rgba(30, 41, 59, 0.55)" },
        horzLines: { color: "rgba(30, 41, 59, 0.55)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: "#1e293b",
      },
      timeScale: {
        borderColor: "#1e293b",
        timeVisible: true,
        secondsVisible: false,
        // 기본값 0.5px이면 5,500봉 전체 기간이 한 화면에 들어오지 않는다
        minBarSpacing: 0.02,
      },
      width: el.clientWidth,
      height: el.clientHeight,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#10b981",
      downColor: "#ef4444",
      borderUpColor: "#10b981",
      borderDownColor: "#ef4444",
      wickUpColor: "#10b981",
      wickDownColor: "#ef4444",
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema20Series = chart.addLineSeries({
      color: "#22d3ee",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema50Series = chart.addLineSeries({
      color: "#f59e0b",
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;

    // 마커 주변(가로 8px, 봉 끝에서 세로 34px)에 커서가 있으면 해당 이벤트를 찾는다
    const hitEvent = (point: { x: number; y: number } | undefined): BtcEvent | null => {
      if (!point) return null;
      let best: BtcEvent | null = null;
      let bestDx = 8;
      for (const { event, candle } of placedEventsRef.current) {
        const x = chart.timeScale().timeToCoordinate(candle.time as Time);
        const isCrash = event.type === "crash";
        const y = candleSeries.priceToCoordinate(isCrash ? candle.high : candle.low);
        if (x === null || y === null) continue;
        const dx = Math.abs(x - point.x);
        const dy = isCrash ? y - point.y : point.y - y;
        if (dx <= bestDx && dy >= -8 && dy <= 34) {
          best = event;
          bestDx = dx;
        }
      }
      return best;
    };

    chart.subscribeCrosshairMove((param) => {
      const hovered = hitEvent(param.point);
      setEventPopup((prev) => {
        if (prev?.pinned) return prev;
        if (!hovered || !param.point) return null;
        return prev?.event === hovered
          ? prev
          : { event: hovered, x: param.point.x, y: param.point.y, pinned: false };
      });
      if (!param.time || !candleSeriesRef.current) {
        return;
      }
      const data = param.seriesData.get(candleSeriesRef.current) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (data) {
        setHoverInfo(data);
      }
    });

    chart.subscribeClick((param) => {
      if (!param.point || !candleSeriesRef.current) return;
      const clickedPrice = candleSeriesRef.current.coordinateToPrice(param.point.y);
      if (clickedPrice === null || Number.isNaN(clickedPrice)) return;

      const list = candlesRef.current;
      if (list.length === 0) return;

      const clickedTime =
        typeof param.time === "number"
          ? param.time
          : list[list.length - 1].time;

      const matchedCandle =
        list.find((c) => c.time === clickedTime) ?? list[list.length - 1];

      const currentTool = toolRef.current;
      if (currentTool === "none") {
        const clickedEvent = hitEvent(param.point);
        if (clickedEvent) {
          setEventPopup({
            event: clickedEvent,
            x: param.point.x,
            y: param.point.y,
            pinned: true,
          });
          return;
        }
        setEventPopup(null);
        onSelectCandlePointRef.current({
          price: Number(matchedCandle.close.toFixed(6)),
          time: matchedCandle.time,
        });
        return;
      }

      if (currentTool === "horizontal") {
        onAddDrawingRef.current({
          id: `h-${Date.now()}`,
          type: "horizontal",
          price: Number(clickedPrice.toFixed(6)),
          label: lineLabelRef.current.trim() || "수평선",
          color: "#38bdf8",
        });
        setActiveTool("none");
        return;
      }

      if (currentTool === "marker") {
        const isAbove = clickedPrice >= matchedCandle.close;
        onAddDrawingRef.current({
          id: `m-${Date.now()}`,
          type: "marker",
          time: matchedCandle.time,
          price: Number(clickedPrice.toFixed(6)),
          note: noteRef.current.trim() || "메모",
          position: isAbove ? "aboveBar" : "belowBar",
          color: isAbove ? "#f59e0b" : "#22d3ee",
        });
        setActiveTool("none");
        return;
      }

      if (currentTool === "trendline") {
        const pt: TrendlinePoint = {
          time: matchedCandle.time,
          price: Number(clickedPrice.toFixed(6)),
        };
        const first = pendingTrendRef.current;
        if (!first) {
          setPendingTrendPoint(pt);
        } else {
          onAddDrawingRef.current({
            id: `t-${Date.now()}`,
            type: "trendline",
            p1: first,
            p2: pt,
            color: "#a78bfa",
          });
          setPendingTrendPoint(null);
          setActiveTool("none");
        }
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      priceLinesRef.current = [];
      trendSeriesRef.current = [];
      autoLinesRef.current = [];
      forecastRef.current = null;
      prevChartKeyRef.current = "";
    };
  }, []);

  // Update candle, volume, and EMA data
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const ema20Series = ema20SeriesRef.current;
    const ema50Series = ema50SeriesRef.current;
    if (!candleSeries || !volumeSeries || !ema20Series || !ema50Series) return;
    if (candles.length === 0) return;

    // 저가 코인(PEPE 등)도 가격 축과 라벨이 0.00으로 뭉개지지 않게 자릿수를 맞춘다
    candleSeries.applyOptions({ priceFormat: priceFormatFor(candles) });
    // 10달러대부터 시작하는 전체 기간은 로그 축이어야 초기 흐름이 보인다
    chartRef.current?.priceScale("right").applyOptions({
      mode: fullHistory ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? "rgba(16, 185, 129, 0.35)" : "rgba(239, 68, 68, 0.35)",
      }))
    );

    ema20Series.setData(
      candles
        .filter((c) => c.ema20 !== null)
        .map((c) => ({ time: c.time as Time, value: c.ema20 as number }))
    );

    ema50Series.setData(
      candles
        .filter((c) => c.ema50 !== null)
        .map((c) => ({ time: c.time as Time, value: c.ema50 as number }))
    );

    if (prevChartKeyRef.current !== dataKey) {
      chartRef.current?.priceScale("right").applyOptions({ autoScale: true });
      chartRef.current?.timeScale().fitContent();
      prevChartKeyRef.current = dataKey;
      focusForecastRef.current = true;
      setEventPopup(null);
    }
  }, [candles, dataKey, fullHistory]);

  useEffect(() => {
    if (!eventsVisible) setEventPopup(null);
  }, [eventsVisible]);

  // 자동 지지/저항선 (사용자 드로잉과 별도로 관리해 토글해도 수동 선은 그대로 유지)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;
    for (const line of autoLinesRef.current) candleSeries.removePriceLine(line);
    autoLinesRef.current = [];
    if (!toggles.levels || !autoLevels) return;

    const draw = (levels: AutoLevels["support"], color: string, name: string) =>
      levels.forEach((lvl, idx) => {
        autoLinesRef.current.push(
          candleSeries.createPriceLine({
            price: lvl.price,
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: lvl.touches > 0 ? `${name}${idx + 1} · ${lvl.touches}회` : `${name}${idx + 1} (추정)`,
          })
        );
      });
    draw(autoLevels.support, "#22c55e", "지지");
    draw(autoLevels.resistance, "#ef4444", "저항");
  }, [toggles.levels, autoLevels]);

  // 예상 그래프: 점선 중심선 + 반투명 상·하단 밴드
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const lastCandle = candles[candles.length - 1];
    // 응답이 엇갈려도 과거 시점에 예상선을 그리지 않도록 마지막 캔들 이후만 사용
    const future = lastCandle ? forecast.filter((p) => p.time > lastCandle.time) : [];

    if (!toggles.forecast || !lastCandle || future.length === 0) {
      const old = forecastRef.current;
      forecastRef.current = null;
      if (old) [old.upper, old.mid, old.lower].forEach((s) => chart.removeSeries(s));
      return;
    }

    if (!forecastRef.current) {
      focusForecastRef.current = true;
      const base = { priceLineVisible: false, crosshairMarkerVisible: false } as const;
      const upper = chart.addLineSeries({
        ...base,
        color: "rgba(52, 211, 153, 0.7)",
        lineWidth: 1,
        title: "예상 고점",
      });
      const lower = chart.addLineSeries({
        ...base,
        color: "rgba(251, 113, 133, 0.7)",
        lineWidth: 1,
        title: "예상 저점",
      });
      const mid = chart.addLineSeries({
        ...base,
        color: "#a78bfa",
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        title: "예상",
      });
      const band = new ForecastBand();
      mid.attachPrimitive(band);
      forecastRef.current = { upper, mid, lower, band };
    }

    const { upper, mid, lower, band } = forecastRef.current;
    const price = lastCandle.close;
    const points = [{ time: lastCandle.time, upper: price, mid: price, lower: price }, ...future];
    const priceFormat = priceFormatFor(candles);
    (
      [
        [upper, "upper"],
        [mid, "mid"],
        [lower, "lower"],
      ] as const
    ).forEach(([series, key]) => {
      series.applyOptions({ priceFormat });
      series.setData(points.map((p) => ({ time: p.time as Time, value: p[key] })));
    });
    band.setPoints(points);

    // 켜는 순간과 종목·주기 전환 시, 예상 구간이 가격 라벨에 가리지 않게 최근 구간을 확대한다
    if (focusForecastRef.current && !fullHistory) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, candles.length - 110),
        to: candles.length + future.length + 32,
      });
    }
    focusForecastRef.current = false;
  }, [toggles.forecast, forecast, candles, fullHistory]);

  // Update drawings, signal overlays, price alerts, and simulation price lines & entry marker
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    // Clear old price lines
    for (const pl of priceLinesRef.current) {
      try {
        candleSeries.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    priceLinesRef.current = [];

    // Clear old trendline series
    for (const ts of trendSeriesRef.current) {
      try {
        chart.removeSeries(ts);
      } catch {
        // ignore
      }
    }
    trendSeriesRef.current = [];

    // 1. User Horizontal Lines & Trendlines
    for (const d of drawings) {
      if (d.type === "horizontal") {
        const pl = candleSeries.createPriceLine({
          price: d.price,
          color: d.color,
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: d.label,
        });
        priceLinesRef.current.push(pl);
      } else if (d.type === "trendline") {
        const sorted = [d.p1, d.p2].sort((a, b) => a.time - b.time);
        const t1 = sorted[0].time;
        const y1 = sorted[0].price;
        const t2 = sorted[1].time === t1 ? t1 + 60 : sorted[1].time;
        const y2 = sorted[1].price;
        const slope = (y2 - y1) / (t2 - t1);

        const tfSec =
          candles.length >= 2
            ? Math.max(60, candles[candles.length - 1].time - candles[candles.length - 2].time)
            : 900;
        let startTime = candles.length > 0 ? Math.min(candles[0].time, t1) : t1;
        let endTime =
          (candles.length > 0 ? Math.max(candles[candles.length - 1].time, t2) : t2) +
          60 * tfSec;

        const evalY = (t: number) => y1 + slope * (t - t1);
        let yStart = evalY(startTime);
        let yEnd = evalY(endTime);

        // Clamp line endpoints so price never goes <= 0
        if (yStart <= 0 && slope > 0) {
          const tZero = Math.ceil(t1 - y1 / slope) + 1;
          startTime = Math.min(Math.max(startTime, tZero), t1);
          yStart = Math.max(evalY(startTime), 1e-6);
        }
        if (yEnd <= 0 && slope < 0) {
          const tZero = Math.floor(t1 - y1 / slope) - 1;
          endTime = Math.max(Math.min(endTime, tZero), t2);
          yEnd = Math.max(evalY(endTime), 1e-6);
        }

        if (endTime <= startTime) {
          endTime = startTime + tfSec;
        }

        const lineSeries = chart.addLineSeries({
          color: d.color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          autoscaleInfoProvider: () => null,
        });
        lineSeries.setData([
          { time: startTime as Time, value: Math.max(yStart, 1e-6) },
          { time: endTime as Time, value: Math.max(yEnd, 1e-6) },
        ]);
        trendSeriesRef.current.push(lineSeries);
      }
    }

    // 2. Price Alert Lines (untriggered)
    for (const alert of priceAlerts) {
      if (!alert.triggered) {
        priceLinesRef.current.push(
          candleSeries.createPriceLine({
            price: alert.targetPrice,
            color: "#facc15",
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: `알림 (${alert.condition === "above" ? "상향" : "하향"})`,
          })
        );
      }
    }

    // 3. Recommended Signal Dashed Overlays
    if (showSignalOverlay && signal) {
      const addSignalLine = (price: number, title: string, color: string) => {
        const pl = candleSeries.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        });
        priceLinesRef.current.push(pl);
      };

      addSignalLine(
        signal.entry_price,
        signal.direction === "WAIT" ? "대기 기준가 (WAIT)" : `추천 진입 (${signal.direction})`,
        signal.direction === "WAIT" ? "#94a3b8" : "#38bdf8"
      );
      addSignalLine(signal.take_profit_1, "1차 익절(TP)", "#10b981");
      addSignalLine(signal.stop_loss, "손절(SL)", "#ef4444");
      signal.support_levels.slice(0, 1).forEach((s) => addSignalLine(s, "주요 지지", "#06b6d4"));
      signal.resistance_levels.slice(0, 1).forEach((r) => addSignalLine(r, "주요 저항", "#f97316"));
    }

    // 4. Simulation Entry Line, TP/SL Dashed Lines, Liquidation Line, and Entry Candle Marker
    const mergedMarkers: SeriesMarker<Time>[] = drawings
      .filter((d): d is Extract<ChartDrawing, { type: "marker" }> => d.type === "marker")
      .map((m) => ({
        time: m.time as Time,
        position: m.position,
        color: m.color,
        shape: m.position === "belowBar" ? "arrowUp" : "arrowDown",
        text: m.note,
      }));

    for (const { event, candle } of placedEvents) {
      const isCrash = event.type === "crash";
      mergedMarkers.push({
        time: candle.time as Time,
        position: isCrash ? "aboveBar" : "belowBar",
        color: isCrash ? "#f43f5e" : "#34d399",
        shape: isCrash ? "arrowDown" : "arrowUp",
      });
    }

    if (simulationOverlay.enabled && simulationOverlay.entryPrice > 0) {
      priceLinesRef.current.push(
        candleSeries.createPriceLine({
          price: simulationOverlay.entryPrice,
          color: "#a855f7",
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `내 진입 (${simulationOverlay.direction})`,
        })
      );

      if (simulationOverlay.tpPrice && simulationOverlay.tpPrice > 0) {
        priceLinesRef.current.push(
          candleSeries.createPriceLine({
            price: simulationOverlay.tpPrice,
            color: "#10b981",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: "모의 TP",
          })
        );
      }

      if (simulationOverlay.slPrice && simulationOverlay.slPrice > 0) {
        priceLinesRef.current.push(
          candleSeries.createPriceLine({
            price: simulationOverlay.slPrice,
            color: "#ef4444",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: "모의 SL",
          })
        );
      }

      if (
        simulationOverlay.liquidationPrice !== null &&
        simulationOverlay.liquidationPrice > 0
      ) {
        priceLinesRef.current.push(
          candleSeries.createPriceLine({
            price: simulationOverlay.liquidationPrice,
            color: "#fb923c",
            lineWidth: 2,
            lineStyle: LineStyle.LargeDashed,
            axisLabelVisible: true,
            title: "강제청산가",
          })
        );
      }

      if (simulationOverlay.entryTime !== null) {
        mergedMarkers.push({
          time: simulationOverlay.entryTime as Time,
          position: simulationOverlay.direction === "LONG" ? "belowBar" : "aboveBar",
          color: "#a855f7",
          shape: simulationOverlay.direction === "LONG" ? "arrowUp" : "arrowDown",
          text: `내 진입 ${simulationOverlay.direction} ($${formatPrice(
            simulationOverlay.entryPrice
          )})`,
        });
      }
    }

    mergedMarkers.sort((a, b) => Number(a.time) - Number(b.time));
    candleSeries.setMarkers(mergedMarkers);
  }, [drawings, priceAlerts, showSignalOverlay, signal, simulationOverlay, candles, placedEvents]);

  const startEditing = (d: ChartDrawing) => {
    setEditingId(d.id);
    if (d.type === "horizontal") {
      setEditLabel(d.label);
      setEditPrice1(String(d.price));
      setEditPrice2("");
    } else if (d.type === "marker") {
      setEditLabel(d.note);
      setEditPrice1(String(d.price));
      setEditPrice2("");
    } else {
      setEditLabel("");
      setEditPrice1(String(d.p1.price));
      setEditPrice2(String(d.p2.price));
    }
  };

  const commitEditing = (d: ChartDrawing) => {
    const p1 = Number(editPrice1);
    if (d.type === "horizontal") {
      onUpdateDrawing({
        ...d,
        label: editLabel.trim() || "수평선",
        price: Number.isFinite(p1) && p1 > 0 ? Number(p1.toFixed(6)) : d.price,
      });
    } else if (d.type === "marker") {
      onUpdateDrawing({
        ...d,
        note: editLabel.trim() || "메모",
        price: Number.isFinite(p1) && p1 > 0 ? Number(p1.toFixed(6)) : d.price,
      });
    } else {
      const p2 = Number(editPrice2);
      onUpdateDrawing({
        ...d,
        p1: {
          ...d.p1,
          price: Number.isFinite(p1) && p1 > 0 ? Number(p1.toFixed(6)) : d.p1.price,
        },
        p2: {
          ...d.p2,
          price: Number.isFinite(p2) && p2 > 0 ? Number(p2.toFixed(6)) : d.p2.price,
        },
      });
    }
    setEditingId(null);
  };

  const editingDrawing = drawings.find((d) => d.id === editingId) ?? null;

  const latest = candles[candles.length - 1];
  const displayCandle = hoverInfo ?? latest;

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
      {/* Chart Top Bar & Drawing Tools */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-slate-100">
            {symbol} · {timeframe}
            {fullHistory ? " · 전체 기간" : ""}
          </span>
          {displayCandle && (
            <div className="hidden sm:flex items-center gap-2 font-mono text-[11px] text-slate-400">
              <span>O {formatPrice(displayCandle.open)}</span>
              <span>H {formatPrice(displayCandle.high)}</span>
              <span>L {formatPrice(displayCandle.low)}</span>
              <span
                className={
                  displayCandle.close >= displayCandle.open
                    ? "text-emerald-400"
                    : "text-rose-400"
                }
              >
                C {formatPrice(displayCandle.close)}
              </span>
            </div>
          )}
          <div className="flex items-center gap-2 text-[11px]">
            <span className="flex items-center gap-1 text-cyan-300">
              <span className="h-2 w-2 rounded-full bg-cyan-400" />
              EMA20
            </span>
            <span className="flex items-center gap-1 text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              EMA50
            </span>
          </div>
        </div>

        {/* Drawing Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <ToggleButton
            on={toggles.levels}
            onToggle={() => flip("levels")}
            testId="toggle-levels-btn"
            label="지지/저항선"
            title="자동 계산된 지지선(초록)·저항선(빨강) 표시"
            icon={<Ruler className="h-3 w-3" />}
            activeClass="bg-emerald-500 text-slate-950"
          />
          <ToggleButton
            on={toggles.forecast}
            onToggle={() => flip("forecast")}
            testId="toggle-forecast-btn"
            label="예상 그래프"
            title="AI 확률·변동성·지지/저항으로 추정한 앞으로의 가격 범위 (약 68% 구간, 참고용)"
            icon={<Activity className="h-3 w-3" />}
            activeClass="bg-violet-500 text-slate-950"
          />
          {fullHistory && (
            <ToggleButton
              on={toggles.events}
              onToggle={() => flip("events")}
              testId="toggle-events-btn"
              label="BTC 이벤트"
              title="주요 급등·급락 사건 마커 표시"
              icon={<CalendarClock className="h-3 w-3" />}
              activeClass="bg-amber-400 text-slate-950"
            />
          )}
          <button
            type="button"
            onClick={() => {
              setActiveTool("none");
              setPendingTrendPoint(null);
            }}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
              activeTool === "none"
                ? "bg-slate-700 text-white"
                : "bg-[#0b0f19] text-slate-400 hover:text-white"
            }`}
            title="커서 모드 (캔들 클릭 시 모의투자 진입가 & 진입 마커 입력)"
          >
            <MousePointer className="h-3 w-3" />
            <span>커서</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTool("horizontal");
              setPendingTrendPoint(null);
            }}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
              activeTool === "horizontal"
                ? "bg-cyan-500 text-slate-950 font-bold"
                : "bg-[#0b0f19] text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Minus className="h-3 w-3" />
            <span>수평선</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTool("trendline");
              setPendingTrendPoint(null);
            }}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
              activeTool === "trendline"
                ? "bg-violet-500 text-slate-950 font-bold"
                : "bg-[#0b0f19] text-slate-300 hover:bg-slate-800"
            }`}
          >
            <TrendingUp className="h-3 w-3" />
            <span>추세선</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTool("marker");
              setPendingTrendPoint(null);
            }}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
              activeTool === "marker"
                ? "bg-amber-400 text-slate-950 font-bold"
                : "bg-[#0b0f19] text-slate-300 hover:bg-slate-800"
            }`}
          >
            <BookmarkPlus className="h-3 w-3" />
            <span>마커</span>
          </button>

          {activeTool === "horizontal" && (
            <input
              type="text"
              value={lineLabelInput}
              onChange={(e) => setLineLabelInput(e.target.value)}
              placeholder="선 이름"
              aria-label="수평선 이름"
              className="w-24 rounded border border-cyan-500/50 bg-[#0b0f19] px-2 py-0.5 text-[11px] text-slate-100 focus:outline-none"
            />
          )}

          {activeTool === "marker" && (
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="마커 메모"
              aria-label="마커 메모"
              className="w-28 rounded border border-amber-400/50 bg-[#0b0f19] px-2 py-0.5 text-[11px] text-slate-100 focus:outline-none"
            />
          )}
        </div>
      </div>

      {/* Quick Reset Controls + Price Alert Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0d1322] px-3 py-1.5 text-[11px]">
        {/* Type-specific & Full Chart Reset Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500">초기화:</span>
          <button
            type="button"
            data-testid="clear-markers-btn"
            onClick={() => {
              setEditingId(null);
              onClearMarkers();
            }}
            className="rounded border border-slate-700/80 bg-[#111827] px-2 py-0.5 text-slate-300 hover:border-amber-500/60 hover:text-amber-300"
          >
            마커 초기화
          </button>
          <button
            type="button"
            data-testid="clear-trendlines-btn"
            onClick={() => {
              setEditingId(null);
              onClearTrendlines();
            }}
            className="rounded border border-slate-700/80 bg-[#111827] px-2 py-0.5 text-slate-300 hover:border-violet-500/60 hover:text-violet-300"
          >
            추세선 초기화
          </button>
          <button
            type="button"
            data-testid="clear-lines-btn"
            onClick={() => {
              setEditingId(null);
              onClearLines();
            }}
            className="rounded border border-slate-700/80 bg-[#111827] px-2 py-0.5 text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300"
          >
            점선/수평선 초기화
          </button>
          <button
            type="button"
            data-testid="clear-all-chart-btn"
            onClick={() => {
              setEditingId(null);
              setPendingTrendPoint(null);
              onClearAllChart();
            }}
            className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/25 px-2 py-0.5 font-semibold text-rose-300 hover:bg-rose-950/50"
          >
            <Eraser className="h-3 w-3" />
            <span>전체 초기화</span>
          </button>
        </div>

        {/* Real-time Price Alert Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const val = Number(alertPriceInput);
            if (Number.isFinite(val) && val > 0) {
              onAddPriceAlert(Number(val.toFixed(6)));
              setAlertPriceInput("");
            }
          }}
          className="flex flex-wrap items-center gap-1.5"
        >
          <Bell className="h-3.5 w-3.5 text-yellow-400" />
          <span className="text-slate-400">가격 알림:</span>
          <input
            type="number"
            step="any"
            value={alertPriceInput}
            onChange={(e) => setAlertPriceInput(e.target.value)}
            placeholder={currentPrice > 0 ? `목표가 (현재 $${formatPrice(currentPrice)})` : "목표가"}
            data-testid="price-alert-input"
            aria-label="목표가 알림 입력"
            className="w-36 rounded border border-slate-700 bg-[#0b0f19] px-2 py-0.5 font-mono text-[11px] text-slate-100 placeholder-slate-500 focus:border-yellow-400 focus:outline-none"
          />
          <button
            type="submit"
            data-testid="price-alert-add-btn"
            className="rounded bg-yellow-400/90 px-2 py-0.5 font-bold text-slate-950 hover:bg-yellow-300"
          >
            알림 등록
          </button>
        </form>
      </div>

      {/* Tool instruction banner */}
      {activeTool !== "none" && (
        <div className="flex items-center justify-between bg-cyan-950/40 px-3 py-1 text-[11px] text-cyan-200 border-b border-cyan-900/40">
          <span>
            {activeTool === "horizontal" &&
              "차트 위 원하는 가격대를 클릭하면 지지/저항 수평선이 추가됩니다."}
            {activeTool === "trendline" &&
              (pendingTrendPoint
                ? "두 번째 점을 클릭하면 과거와 미래로 뻗어 나가는 열린 추세선이 완성됩니다."
                : "두 점을 클릭하면 과거와 미래로 뻗어 나가는 열린 추세선이 그려집니다.")}
            {activeTool === "marker" &&
              "차트 위 원하는 캔들을 클릭하면 입력한 메모와 함께 마커가 고정됩니다."}
          </span>
          <button
            type="button"
            onClick={() => {
              setActiveTool("none");
              setPendingTrendPoint(null);
            }}
            className="text-slate-300 underline hover:text-white"
          >
            취소
          </button>
        </div>
      )}

      {/* Lightweight Charts Container */}
      <div className="relative">
        <div
          ref={containerRef}
          data-testid="trading-chart-container"
          className="h-[380px] w-full cursor-crosshair"
        />
        {eventPopup && (
          <div
            data-testid="event-popup"
            className={`absolute z-20 w-64 rounded-lg border border-slate-600 bg-[#0b0f19]/95 p-2.5 text-[11px] shadow-2xl ${
              eventPopup.pinned ? "" : "pointer-events-none"
            }`}
            style={{
              left: Math.max(
                8,
                Math.min(eventPopup.x + 14, (containerRef.current?.clientWidth ?? 600) - 340)
              ),
              top: Math.max(8, Math.min(eventPopup.y - 40, 240)),
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold text-slate-100">{eventPopup.event.title}</span>
              {eventPopup.pinned && (
                <button
                  type="button"
                  aria-label="이벤트 팝업 닫기"
                  onClick={() => setEventPopup(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-2 text-slate-400">
              <span>{eventPopup.event.date}</span>
              <span>{eventPopup.event.category}</span>
              <span
                title="전일 종가 대비 7일 내 최고가(급등) 또는 최저가(급락)"
                className={`font-mono font-bold ${
                  eventPopup.event.type === "crash" ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {eventPopup.event.type === "crash" ? "급락" : "급등"}{" "}
                {eventPopup.event.price_impact_pct > 0 ? "+" : ""}
                {eventPopup.event.price_impact_pct.toFixed(1)}% (7일 내)
              </span>
            </div>
            <p className="mt-1 leading-relaxed text-slate-200">{eventPopup.event.summary}</p>
          </div>
        )}
      </div>

      {/* Registered Price Alerts List */}
      {priceAlerts.length > 0 && (
        <div
          data-testid="price-alerts-bar"
          className="flex flex-wrap items-center gap-1.5 border-t border-slate-800 bg-[#0b0f19] px-3 py-1.5 text-[11px]"
        >
          <span className="text-yellow-300/90">등록된 알림 ({priceAlerts.length}):</span>
          {priceAlerts.map((a) => (
            <span
              key={a.id}
              data-testid="price-alert-chip"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 ${
                a.triggered
                  ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-300"
                  : "border-yellow-500/30 bg-yellow-950/20 text-yellow-200"
              }`}
            >
              <span>
                ${formatPrice(a.targetPrice)} ({a.condition === "above" ? "상향 돌파" : "하향 돌파"})
                {a.triggered ? " · 도달됨" : ""}
              </span>
              <button
                type="button"
                onClick={() => onDeletePriceAlert(a.id)}
                aria-label="알림 삭제"
                className="text-slate-400 hover:text-rose-400"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            data-testid="clear-alerts-btn"
            onClick={onClearPriceAlerts}
            className="ml-auto inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline"
          >
            <RotateCcw className="h-3 w-3" />
            <span>알림 초기화</span>
          </button>
        </div>
      )}

      {/* Saved Drawings List Bar */}
      {drawings.length > 0 && (
        <div className="border-t border-slate-800 bg-[#0d1322] px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400">내 드로잉 ({drawings.length}):</span>
            {drawings.map((d) => (
              <span
                key={d.id}
                data-testid={`drawing-chip-${d.type}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#111827] px-2 py-0.5 text-slate-200"
              >
                <span>
                  {d.type === "horizontal" && `수평 ${d.label} ($${formatPrice(d.price)})`}
                  {d.type === "trendline" &&
                    `추세선 ($${formatPrice(d.p1.price)} → $${formatPrice(d.p2.price)})`}
                  {d.type === "marker" && `마커 "${d.note}" ($${formatPrice(d.price)})`}
                </span>
                <button
                  type="button"
                  onClick={() => startEditing(d)}
                  aria-label="드로잉 수정"
                  title="수정"
                  className="text-slate-400 hover:text-cyan-300"
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (editingId === d.id) setEditingId(null);
                    onDeleteDrawing(d.id);
                  }}
                  aria-label="드로잉 삭제"
                  title="삭제"
                  className="text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>

          {editingDrawing && (
            <form
              data-testid="drawing-edit-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitEditing(editingDrawing);
              }}
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/40 bg-[#111827] px-2.5 py-1.5"
            >
              <span className="font-semibold text-cyan-300">
                {editingDrawing.type === "horizontal"
                  ? "수평선 수정"
                  : editingDrawing.type === "marker"
                    ? "마커 수정"
                    : "추세선 수정"}
              </span>

              {(editingDrawing.type === "horizontal" || editingDrawing.type === "marker") && (
                <input
                  type="text"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  placeholder={editingDrawing.type === "horizontal" ? "라벨" : "메모"}
                  aria-label="드로잉 라벨 또는 메모 수정"
                  data-testid="drawing-edit-label-input"
                  className="w-36 rounded border border-slate-700 bg-[#0b0f19] px-2 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              )}

              <label className="flex items-center gap-1 text-slate-400">
                <span>{editingDrawing.type === "trendline" ? "시작가" : "가격"}</span>
                <input
                  type="number"
                  step="any"
                  value={editPrice1}
                  onChange={(e) => setEditPrice1(e.target.value)}
                  data-testid="drawing-edit-price1-input"
                  className="w-28 rounded border border-slate-700 bg-[#0b0f19] px-2 py-1 font-mono text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              {editingDrawing.type === "trendline" && (
                <label className="flex items-center gap-1 text-slate-400">
                  <span>종료가</span>
                  <input
                    type="number"
                    step="any"
                    value={editPrice2}
                    onChange={(e) => setEditPrice2(e.target.value)}
                    data-testid="drawing-edit-price2-input"
                    className="w-28 rounded border border-slate-700 bg-[#0b0f19] px-2 py-1 font-mono text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none"
                  />
                </label>
              )}

              <button
                type="submit"
                data-testid="drawing-edit-save-btn"
                className="inline-flex items-center gap-1 rounded bg-cyan-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:brightness-110"
              >
                <Check className="h-3 w-3" />
                <span>저장</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                <X className="h-3 w-3" />
                <span>취소</span>
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
