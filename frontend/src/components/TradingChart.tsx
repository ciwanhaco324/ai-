import React, { useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
  SeriesMarker,
  Time,
  createChart,
} from "lightweight-charts";
import {
  BookmarkPlus,
  Check,
  Minus,
  MousePointer,
  Pencil,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import {
  CandlePoint,
  ChartDrawing,
  DrawingTool,
  SimulationOverlay,
  TradeSignal,
  TrendlinePoint,
} from "../types/trading";
import { formatPrice } from "../utils/format";

interface TradingChartProps {
  symbol: string;
  timeframe: string;
  candles: CandlePoint[];
  signal: TradeSignal | null;
  showSignalOverlay: boolean;
  simulationOverlay: SimulationOverlay;
  drawings: ChartDrawing[];
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (drawing: ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onClearDrawings: () => void;
  onSelectCandlePrice: (price: number) => void;
}

export const TradingChart: React.FC<TradingChartProps> = ({
  symbol,
  timeframe,
  candles,
  signal,
  showSignalOverlay,
  simulationOverlay,
  drawings,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onClearDrawings,
  onSelectCandlePrice,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const trendSeriesRef = useRef<ISeriesApi<"Line">[]>([]);

  const [activeTool, setActiveTool] = useState<DrawingTool>("none");
  const [noteInput, setNoteInput] = useState("핵심 매물대");
  const [lineLabelInput, setLineLabelInput] = useState("지지/저항");
  const [pendingTrendPoint, setPendingTrendPoint] = useState<TrendlinePoint | null>(null);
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
  const hadDataRef = useRef(false);
  const onAddDrawingRef = useRef(onAddDrawing);
  const onSelectCandlePriceRef = useRef(onSelectCandlePrice);

  toolRef.current = activeTool;
  noteRef.current = noteInput;
  lineLabelRef.current = lineLabelInput;
  pendingTrendRef.current = pendingTrendPoint;
  candlesRef.current = candles;
  onAddDrawingRef.current = onAddDrawing;
  onSelectCandlePriceRef.current = onSelectCandlePrice;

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

    chart.subscribeCrosshairMove((param) => {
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
        onSelectCandlePriceRef.current(Number(matchedCandle.close.toFixed(6)));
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

    const chartKey = `${symbol}::${timeframe}`;
    if (prevChartKeyRef.current !== chartKey || !hadDataRef.current) {
      chartRef.current?.timeScale().fitContent();
      prevChartKeyRef.current = chartKey;
      hadDataRef.current = true;
    }
  }, [candles, symbol, timeframe]);

  // Update drawings, signal overlays, and simulation price lines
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

    // 1. User Horizontal Lines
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
        const p1 = sorted[0];
        const p2 =
          sorted[1].time === p1.time
            ? { ...sorted[1], time: p1.time + 60 }
            : sorted[1];
        const lineSeries = chart.addLineSeries({
          color: d.color,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        lineSeries.setData([
          { time: p1.time as Time, value: p1.price },
          { time: p2.time as Time, value: p2.price },
        ]);
        trendSeriesRef.current.push(lineSeries);
      }
    }

    // 2. User Markers
    const markers: SeriesMarker<Time>[] = drawings
      .filter((d): d is Extract<ChartDrawing, { type: "marker" }> => d.type === "marker")
      .sort((a, b) => a.time - b.time)
      .map((m) => ({
        time: m.time as Time,
        position: m.position,
        color: m.color,
        shape: m.position === "belowBar" ? "arrowUp" : "arrowDown",
        text: m.note,
      }));
    candleSeries.setMarkers(markers);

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

      addSignalLine(signal.entry_price, `추천 진입 (${signal.direction})`, "#38bdf8");
      addSignalLine(signal.take_profit_1, "1차 익절(TP)", "#10b981");
      addSignalLine(signal.stop_loss, "손절(SL)", "#ef4444");
      signal.support_levels.slice(0, 1).forEach((s) => addSignalLine(s, "주요 지지", "#06b6d4"));
      signal.resistance_levels.slice(0, 1).forEach((r) => addSignalLine(r, "주요 저항", "#f97316"));
    }

    // 4. Simulation Entry & Liquidation Lines
    if (simulationOverlay.enabled && simulationOverlay.entryPrice > 0) {
      priceLinesRef.current.push(
        candleSeries.createPriceLine({
          price: simulationOverlay.entryPrice,
          color: "#c084fc",
          lineWidth: 2,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `모의 진입 (${simulationOverlay.direction})`,
        })
      );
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
    }
  }, [drawings, showSignalOverlay, signal, simulationOverlay, candles]);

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
      {/* Chart Top Bar & Drawing Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-bold text-slate-100">
            {symbol} · {timeframe}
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
            title="커서 모드 (캔들 클릭 시 모의투자 진입가 입력)"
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

      {/* Tool instruction banner */}
      {activeTool !== "none" && (
        <div className="flex items-center justify-between bg-cyan-950/40 px-3 py-1 text-[11px] text-cyan-200 border-b border-cyan-900/40">
          <span>
            {activeTool === "horizontal" &&
              "차트 위 원하는 가격대를 클릭하면 지지/저항 수평선이 추가됩니다."}
            {activeTool === "trendline" &&
              (pendingTrendPoint
                ? "두 번째 점을 클릭해 추세선을 완성하세요."
                : "첫 번째 기준점을 차트 위에서 클릭하세요.")}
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
      <div
        ref={containerRef}
        data-testid="trading-chart-container"
        className="h-[380px] w-full cursor-crosshair"
      />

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
                  {d.type === "trendline" && `추세선 ($${formatPrice(d.p1.price)} → $${formatPrice(d.p2.price)})`}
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
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                onClearDrawings();
              }}
              className="ml-auto text-[11px] text-rose-400 hover:underline"
            >
              전체 삭제
            </button>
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
