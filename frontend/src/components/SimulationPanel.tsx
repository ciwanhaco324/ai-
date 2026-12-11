import React, { useEffect, useMemo, useState } from "react";
import {
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  ActiveSimPosition,
  MarketType,
  OrderType,
  SimulationOverlay,
  TradeJournalEntry,
} from "../types/trading";
import { formatPrice } from "../utils/format";

interface SimulationPanelProps {
  symbol: string;
  currentPrice: number;
  latestCandleTime: number | null;
  marketType: MarketType;
  fundingRatePct: number | null;
  direction: "LONG" | "SHORT";
  onDirectionChange: (d: "LONG" | "SHORT") => void;
  entryPrice: number;
  entryTime: number | null;
  onSelectCurrentEntry: (price: number, time: number | null) => void;
  onEntryPriceChange: (p: number) => void;
  tpPrice: number | null;
  onTpPriceChange: (p: number | null) => void;
  slPrice: number | null;
  onSlPriceChange: (p: number | null) => void;
  leverage: number;
  onLeverageChange: (lev: number) => void;
  marginUsdt: number;
  onMarginUsdtChange: (m: number) => void;
  orderType: OrderType;
  onOrderTypeChange: (ot: OrderType) => void;
  useBnbDiscount: boolean;
  onUseBnbDiscountChange: (v: boolean) => void;
  feeRatePct: number;
  onFeeRatePctChange: (fee: number) => void;
  showOnChart: boolean;
  onShowOnChartChange: (v: boolean) => void;
  onOverlayChange: (overlay: SimulationOverlay) => void;
  onResetSimulation: () => void;
  activePosition: ActiveSimPosition | null;
  onOpenPosition: () => void;
  onClosePosition: (closeInfo: {
    exitPrice: number;
    roundtripFee: number;
    netPnl: number;
    netRoePct: number;
  }) => void;
  tradeJournal: TradeJournalEntry[];
  onDeleteJournalEntry: (id: string) => void;
  onResetPnl: () => void;
  coachingPanel: React.ReactNode;
}

const BINANCE_TIER1_MMR = 0.004;

export function getBinanceFeeRate(
  marketType: MarketType,
  orderType: OrderType,
  useBnbDiscount: boolean
): number {
  if (marketType === "spot") {
    const base = 0.1;
    return useBnbDiscount ? Number((base * 0.75).toFixed(4)) : base;
  }
  const base = orderType === "maker" ? 0.02 : 0.05;
  return useBnbDiscount ? Number((base * 0.9).toFixed(4)) : base;
}

export const SimulationPanel: React.FC<SimulationPanelProps> = ({
  currentPrice,
  latestCandleTime,
  marketType,
  fundingRatePct,
  direction,
  onDirectionChange,
  entryPrice,
  entryTime,
  onSelectCurrentEntry,
  onEntryPriceChange,
  tpPrice,
  onTpPriceChange,
  slPrice,
  onSlPriceChange,
  leverage,
  onLeverageChange,
  marginUsdt,
  onMarginUsdtChange,
  orderType,
  onOrderTypeChange,
  useBnbDiscount,
  onUseBnbDiscountChange,
  feeRatePct,
  onFeeRatePctChange,
  showOnChart,
  onShowOnChartChange,
  onOverlayChange,
  onResetSimulation,
  activePosition,
  onOpenPosition,
  onClosePosition,
  tradeJournal,
  onDeleteJournalEntry,
  onResetPnl,
  coachingPanel,
}) => {
  const [journalOpen, setJournalOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<"journal" | "coaching">("journal");

  const calcDirection = activePosition
    ? activePosition.direction
    : marketType === "spot"
      ? "LONG"
      : direction;
  const calcLeverage = activePosition
    ? activePosition.leverage
    : marketType === "spot"
      ? 1
      : leverage;
  const calcEntry = activePosition
    ? activePosition.entryPrice
    : entryPrice > 0
      ? entryPrice
      : currentPrice;
  const calcEntryTime = activePosition ? activePosition.entryTime : entryTime;
  const calcMargin = activePosition ? activePosition.marginUsdt : Math.max(marginUsdt, 0);
  const calcFeePct = activePosition ? activePosition.feeRatePct : feeRatePct;
  const calcTp = activePosition ? activePosition.tpPrice : tpPrice;
  const calcSl = activePosition ? activePosition.slPrice : slPrice;

  const makerFeeLabel = getBinanceFeeRate(marketType, "maker", useBnbDiscount);
  const takerFeeLabel = getBinanceFeeRate(marketType, "taker", useBnbDiscount);

  const stats = useMemo(() => {
    const safeEntry = calcEntry;
    const safeMargin = Math.max(calcMargin, 0);
    const notional = safeMargin * calcLeverage;
    const qty = safeEntry > 0 ? notional / safeEntry : 0;

    const priceDiff =
      calcDirection === "LONG"
        ? currentPrice - safeEntry
        : safeEntry - currentPrice;

    const grossPnl = qty * priceDiff;
    const feeRateDecimal = Math.max(calcFeePct, 0) / 100;
    const roundtripFee = notional * feeRateDecimal * 2;
    const netPnl = grossPnl - roundtripFee;

    const evalValue = safeMargin + netPnl;
    const grossRoePct = safeMargin > 0 ? (grossPnl / safeMargin) * 100 : 0;
    const netRoePct = safeMargin > 0 ? (netPnl / safeMargin) * 100 : 0;

    let liquidationPrice: number | null = null;
    if (marketType === "future" && calcLeverage > 1 && safeEntry > 0) {
      if (calcDirection === "LONG") {
        liquidationPrice = Math.max(
          safeEntry * (1 - 1 / calcLeverage + BINANCE_TIER1_MMR),
          0
        );
      } else {
        liquidationPrice =
          safeEntry * (1 + 1 / calcLeverage - BINANCE_TIER1_MMR);
      }
    }

    let funding8hUsdt: number | null = null;
    if (marketType === "future" && fundingRatePct !== null) {
      const rawFunding = notional * (fundingRatePct / 100);
      funding8hUsdt = calcDirection === "LONG" ? -rawFunding : rawFunding;
    }

    let tpNetPnl: number | null = null;
    let tpNetRoePct: number | null = null;
    if (calcTp !== null && calcTp > 0 && safeEntry > 0) {
      const tpDiff =
        calcDirection === "LONG" ? calcTp - safeEntry : safeEntry - calcTp;
      tpNetPnl = qty * tpDiff - roundtripFee;
      tpNetRoePct = safeMargin > 0 ? (tpNetPnl / safeMargin) * 100 : 0;
    }

    let slNetPnl: number | null = null;
    let slNetRoePct: number | null = null;
    if (calcSl !== null && calcSl > 0 && safeEntry > 0) {
      const slDiff =
        calcDirection === "LONG" ? calcSl - safeEntry : safeEntry - calcSl;
      slNetPnl = qty * slDiff - roundtripFee;
      slNetRoePct = safeMargin > 0 ? (slNetPnl / safeMargin) * 100 : 0;
    }

    let rrRatioText: string | null = null;
    if (calcTp !== null && calcTp > 0 && calcSl !== null && calcSl > 0 && safeEntry > 0) {
      const rewardDist = Math.abs(calcTp - safeEntry);
      const riskDist = Math.abs(safeEntry - calcSl);
      if (riskDist > 0) {
        rrRatioText = `1 : ${(rewardDist / riskDist).toFixed(2)}`;
      }
    }

    return {
      safeEntry,
      notional,
      grossPnl,
      roundtripFee,
      netPnl,
      evalValue,
      grossRoePct,
      netRoePct,
      liquidationPrice,
      funding8hUsdt,
      tpNetPnl,
      tpNetRoePct,
      slNetPnl,
      slNetRoePct,
      rrRatioText,
    };
  }, [
    calcDirection,
    calcEntry,
    calcFeePct,
    calcLeverage,
    calcMargin,
    calcSl,
    calcTp,
    currentPrice,
    fundingRatePct,
    marketType,
  ]);

  useEffect(() => {
    onOverlayChange({
      enabled: showOnChart || Boolean(activePosition),
      direction: calcDirection,
      entryPrice: stats.safeEntry,
      entryTime: calcEntryTime,
      tpPrice: calcTp,
      slPrice: calcSl,
      liquidationPrice: stats.liquidationPrice,
    });
  }, [
    activePosition,
    calcDirection,
    calcEntryTime,
    calcSl,
    calcTp,
    onOverlayChange,
    showOnChart,
    stats.liquidationPrice,
    stats.safeEntry,
  ]);

  const journalStats = useMemo(() => {
    const total = tradeJournal.length;
    const wins = tradeJournal.filter((t) => t.netPnl > 0).length;
    const totalPnl = tradeJournal.reduce((acc, t) => acc + t.netPnl, 0);
    const totalFees = tradeJournal.reduce((acc, t) => acc + (t.roundtripFee ?? 0), 0);
    const winRate = total > 0 ? (wins / total) * 100 : 0;
    return { total, wins, totalPnl, totalFees, winRate };
  }, [tradeJournal]);

  const isLockedByActive = Boolean(activePosition);

  return (
    <section
      data-testid="simulation-panel"
      className="rounded-xl border border-slate-800 bg-[#111827] p-3.5"
    >
      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Calculator className="h-4 w-4 text-violet-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            시뮬레이션 모드 (바이낸스 VIP 0 기준 모의 투자)
          </h2>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-amber-300">
            {marketType === "spot"
              ? "현물 지정가/시장가 0.10% · BNB -25%"
              : "선물 지정가 0.02% / 시장가 0.05% · MMR 0.4% (Tier 1)"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            data-testid="bnb-discount-toggle"
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-950/20 px-2 py-1 text-[11px] text-amber-200"
          >
            <input
              type="checkbox"
              disabled={isLockedByActive}
              checked={useBnbDiscount}
              onChange={(e) => onUseBnbDiscountChange(e.target.checked)}
              className="rounded border-amber-500 bg-slate-900 text-amber-400 focus:ring-0"
            />
            <span>BNB 수수료 할인 ({marketType === "spot" ? "-25%" : "-10%"})</span>
          </label>

          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={showOnChart}
              onChange={(e) => onShowOnChartChange(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-violet-500 focus:ring-0"
            />
            <span>진입·TP/SL·청산 차트 표시</span>
          </label>

          <button
            type="button"
            data-testid="sim-reset-pnl-btn"
            onClick={onResetPnl}
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-950/40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>손익 계산 초기화</span>
          </button>

          <button
            type="button"
            data-testid="sim-reset-btn"
            onClick={onResetSimulation}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-[#0b0f19] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300"
          >
            <RotateCcw className="h-3 w-3" />
            <span>시뮬레이션 초기화</span>
          </button>
        </div>
      </div>

      {/* Live Active Position Banner */}
      {activePosition && (
        <div
          data-testid="sim-live-position-badge"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/25 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
            <span className="font-bold text-emerald-300">진행 중인 모의 포지션 (LIVE)</span>
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-black ${
                activePosition.direction === "LONG"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {activePosition.direction} {activePosition.leverage}x
            </span>
            <span className="font-mono text-slate-200">
              진입 ${formatPrice(activePosition.entryPrice)} · 투입 ${activePosition.marginUsdt.toLocaleString()}
            </span>
          </div>
          <div
            className={`font-mono text-sm font-black ${
              stats.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            미실현 순손익 {stats.netPnl >= 0 ? "+" : ""}
            {stats.netPnl.toFixed(2)} USDT ({stats.netRoePct >= 0 ? "+" : ""}
            {stats.netRoePct.toFixed(2)}%)
          </div>
        </div>
      )}

      {/* Controls Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">
        {/* Direction */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1.5 text-[11px] text-slate-400">포지션 방향</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={isLockedByActive}
              onClick={() => onDirectionChange("LONG")}
              className={`rounded-md py-1.5 text-xs font-black transition ${
                calcDirection === "LONG"
                  ? "bg-emerald-500 text-slate-950"
                  : "bg-slate-800 text-slate-400 hover:text-white"
              } disabled:opacity-60`}
            >
              LONG
            </button>
            <button
              type="button"
              disabled={isLockedByActive || marketType === "spot"}
              onClick={() => onDirectionChange("SHORT")}
              className={`rounded-md py-1.5 text-xs font-black transition ${
                calcDirection === "SHORT"
                  ? "bg-rose-500 text-white"
                  : "bg-slate-800 text-slate-400 hover:text-white"
              } disabled:opacity-40`}
            >
              SHORT
            </button>
          </div>
        </div>

        {/* Entry Price */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>진입가 (USDT)</span>
            <button
              type="button"
              disabled={isLockedByActive}
              onClick={() =>
                onSelectCurrentEntry(Number(currentPrice.toFixed(6)), latestCandleTime)
              }
              className="inline-flex items-center gap-0.5 text-[10px] text-cyan-400 hover:underline disabled:opacity-40"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              현재가
            </button>
          </div>
          <input
            type="number"
            step="any"
            disabled={isLockedByActive}
            value={calcEntry || ""}
            onChange={(e) => onEntryPriceChange(Number(e.target.value) || 0)}
            aria-label="모의투자 진입가"
            data-testid="sim-entry-input"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
          />
          {calcEntryTime !== null && (
            <div className="mt-1 text-[10px] text-violet-300">
              차트 진입 마커 고정됨
            </div>
          )}
        </div>

        {/* Leverage */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>레버리지</span>
            <span className="font-mono font-bold text-amber-300">
              {calcLeverage}x {marketType === "spot" ? "(현물 1x)" : ""}
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={125}
            disabled={isLockedByActive || marketType === "spot"}
            value={calcLeverage}
            onChange={(e) => onLeverageChange(Number(e.target.value))}
            aria-label="레버리지 슬라이더"
            className="w-full accent-amber-400 disabled:opacity-40"
          />
          <div className="mt-1 flex justify-between gap-1 text-[10px]">
            {[1, 5, 10, 20, 50, 125].map((lv) => (
              <button
                key={lv}
                type="button"
                disabled={isLockedByActive || marketType === "spot"}
                onClick={() => onLeverageChange(lv)}
                className={`rounded px-1 py-0.5 font-mono ${
                  calcLeverage === lv
                    ? "bg-amber-500/25 text-amber-300"
                    : "text-slate-400 hover:text-white"
                } disabled:opacity-40`}
              >
                {lv}x
              </button>
            ))}
          </div>
        </div>

        {/* Margin USDT */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>투입 금액 (USDT)</span>
            <span className="text-[10px] text-slate-500">
              규모 ${Math.round(stats.notional).toLocaleString()}
            </span>
          </div>
          <input
            type="number"
            min={1}
            step="10"
            disabled={isLockedByActive}
            value={calcMargin}
            onChange={(e) => onMarginUsdtChange(Math.max(0, Number(e.target.value)))}
            aria-label="투입 금액"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
          />
        </div>

        {/* Binance Official Fee Presets & Custom */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400">
            <span>편도 수수료(%)</span>
            <div className="flex gap-1">
              <button
                type="button"
                disabled={isLockedByActive}
                data-testid="fee-preset-maker"
                onClick={() => onOrderTypeChange("maker")}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  orderType === "maker"
                    ? "bg-cyan-500/20 text-cyan-300"
                    : "bg-slate-800 text-slate-400 hover:text-white"
                } disabled:opacity-50`}
              >
                지정가 {makerFeeLabel}%
              </button>
              <button
                type="button"
                disabled={isLockedByActive}
                data-testid="fee-preset-taker"
                onClick={() => onOrderTypeChange("taker")}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  orderType === "taker"
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-slate-800 text-slate-400 hover:text-white"
                } disabled:opacity-50`}
              >
                시장가 {takerFeeLabel}%
              </button>
            </div>
          </div>
          <input
            type="number"
            step="0.001"
            min={0}
            disabled={isLockedByActive}
            value={calcFeePct}
            onChange={(e) => onFeeRatePctChange(Math.max(0, Number(e.target.value)))}
            aria-label="수수료율"
            data-testid="fee-rate-input"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-60"
          />
        </div>
      </div>

      {/* Target TP / SL + Trade Action Button (Open <-> Close) */}
      <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-4">
        <div className="rounded-lg border border-emerald-500/25 bg-[#0b0f19] p-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-emerald-300">
            <span>목표 익절가 (TP)</span>
            {stats.tpNetPnl !== null && (
              <span data-testid="sim-tp-pnl" className="font-mono font-bold">
                {stats.tpNetPnl >= 0 ? "+" : ""}
                {stats.tpNetPnl.toFixed(2)} ({stats.tpNetRoePct?.toFixed(1)}%)
              </span>
            )}
          </div>
          <input
            type="number"
            step="any"
            disabled={isLockedByActive}
            value={calcTp ?? ""}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTpPriceChange(e.target.value === "" || !Number.isFinite(v) || v <= 0 ? null : v);
            }}
            placeholder="선택 입력 (예: 목표가)"
            data-testid="sim-tp-input"
            aria-label="목표 익절가 TP"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs text-emerald-200 placeholder-slate-600 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="rounded-lg border border-rose-500/25 bg-[#0b0f19] p-2">
          <div className="mb-1 flex items-center justify-between text-[11px] text-rose-300">
            <span>손절가 (SL)</span>
            {stats.slNetPnl !== null && (
              <span data-testid="sim-sl-pnl" className="font-mono font-bold">
                {stats.slNetPnl >= 0 ? "+" : ""}
                {stats.slNetPnl.toFixed(2)} ({stats.slNetRoePct?.toFixed(1)}%)
              </span>
            )}
          </div>
          <input
            type="number"
            step="any"
            disabled={isLockedByActive}
            value={calcSl ?? ""}
            onChange={(e) => {
              const v = Number(e.target.value);
              onSlPriceChange(e.target.value === "" || !Number.isFinite(v) || v <= 0 ? null : v);
            }}
            placeholder="선택 입력 (예: 손절가)"
            data-testid="sim-sl-input"
            aria-label="손절가 SL"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs text-rose-200 placeholder-slate-600 focus:border-rose-500 focus:outline-none disabled:opacity-60"
          />
        </div>

        <div className="flex flex-col justify-center rounded-lg border border-slate-800 bg-[#0b0f19] p-2">
          <div className="text-[11px] text-slate-400">실제 손익비 (R:R)</div>
          <div
            data-testid="sim-rr-ratio"
            className="mt-0.5 font-mono text-sm font-bold text-cyan-300"
          >
            {stats.rrRatioText ?? "TP·SL 입력 시 계산"}
          </div>
        </div>

        <div className="flex items-stretch">
          {!activePosition ? (
            <button
              type="button"
              data-testid="sim-open-trade-btn"
              disabled={currentPrice <= 0 || stats.safeEntry <= 0}
              onClick={onOpenPosition}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 px-3 py-2 text-xs font-black text-slate-950 shadow-sm hover:brightness-110 disabled:opacity-40"
            >
              <Play className="h-4 w-4" />
              <span>거래(시뮬레이션) 진입</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="sim-close-trade-btn"
              disabled={currentPrice <= 0}
              onClick={() =>
                onClosePosition({
                  exitPrice: Number(currentPrice.toFixed(6)),
                  roundtripFee: Number(stats.roundtripFee.toFixed(2)),
                  netPnl: Number(stats.netPnl.toFixed(2)),
                  netRoePct: Number(stats.netRoePct.toFixed(2)),
                })
              }
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-rose-500 px-3 py-2 text-xs font-black text-white shadow-sm hover:brightness-110 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>현재가로 거래 청산 (손익 확정)</span>
            </button>
          )}
        </div>
      </div>

      {/* Real-time Outputs */}
      <div
        className={`mt-3 grid grid-cols-2 gap-2.5 ${
          marketType === "future" ? "sm:grid-cols-6" : "sm:grid-cols-5"
        }`}
      >
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="text-[11px] text-slate-400">현재 평가 금액</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-slate-100">
            $
            {stats.evalValue.toLocaleString("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="text-[11px] text-slate-400">미실현 손익 (수수료 전)</div>
          <div
            className={`mt-0.5 font-mono text-sm font-bold ${
              stats.grossPnl >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {stats.grossPnl >= 0 ? "+" : ""}
            {stats.grossPnl.toFixed(2)} USDT ({stats.grossRoePct >= 0 ? "+" : ""}
            {stats.grossRoePct.toFixed(2)}%)
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="text-[11px] text-slate-400">왕복 예상 수수료</div>
          <div className="mt-0.5 font-mono text-sm font-bold text-amber-300">
            -${stats.roundtripFee.toFixed(2)} USDT
          </div>
        </div>

        <div className="rounded-lg border border-violet-500/30 bg-violet-950/20 p-2.5">
          <div className="text-[11px] text-violet-200">실제 순이익 (Net PnL)</div>
          <div
            data-testid="sim-net-pnl"
            className={`mt-0.5 font-mono text-sm font-black ${
              stats.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {stats.netPnl >= 0 ? "+" : ""}
            {stats.netPnl.toFixed(2)} USDT ({stats.netRoePct >= 0 ? "+" : ""}
            {stats.netRoePct.toFixed(2)}%)
          </div>
        </div>

        <div className="rounded-lg border border-orange-500/30 bg-orange-950/20 p-2.5">
          <div className="flex items-center gap-1 text-[11px] text-orange-300">
            <Flame className="h-3 w-3" />
            예상 강제청산가 (MMR 0.4%)
          </div>
          <div
            data-testid="sim-liq-price"
            className="mt-0.5 font-mono text-sm font-black text-orange-300"
          >
            {stats.liquidationPrice !== null
              ? `$${formatPrice(stats.liquidationPrice)}`
              : marketType === "spot"
                ? "현물 없음"
                : "1x 청산 없음"}
          </div>
        </div>

        {marketType === "future" && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2.5">
            <div className="text-[11px] text-amber-300">8시간 예상 펀딩비</div>
            <div
              data-testid="sim-funding-fee"
              className={`mt-0.5 font-mono text-sm font-bold ${
                stats.funding8hUsdt === null
                  ? "text-slate-400"
                  : stats.funding8hUsdt >= 0
                    ? "text-emerald-400"
                    : "text-amber-300"
              }`}
            >
              {stats.funding8hUsdt !== null
                ? `${stats.funding8hUsdt >= 0 ? "+" : ""}${stats.funding8hUsdt.toFixed(2)} USDT`
                : "-"}
            </div>
          </div>
        )}
      </div>

      {/* Journal / AI Coaching Tabs */}
      <div className="mt-3 flex gap-1.5 text-[11px]" role="tablist">
        {(
          [
            { id: "journal", label: "거래별 손익 내역" },
            { id: "coaching", label: "내 매매 AI 코칭" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={bottomTab === tab.id}
            data-testid={`sim-tab-${tab.id}`}
            onClick={() => setBottomTab(tab.id)}
            className={`rounded-md px-3 py-1 font-bold transition ${
              bottomTab === tab.id
                ? "bg-violet-500 text-slate-950"
                : "bg-[#0b0f19] text-slate-400 hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {bottomTab === "coaching" && (
        <div className="mt-2 rounded-lg border border-slate-800 bg-[#0b0f19] px-3 py-2.5">
          {coachingPanel}
        </div>
      )}

      {/* Per-Trade PnL History & Cumulative Summary */}
      {bottomTab === "journal" && (
      <div
        data-testid="trade-journal-section"
        className="mt-2 rounded-lg border border-slate-800 bg-[#0b0f19] px-3 py-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => setJournalOpen((v) => !v)}
            className="flex flex-wrap items-center gap-2 font-bold text-slate-200 hover:text-cyan-300"
          >
            {journalOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span data-testid="journal-summary-count">
              거래별 손익 내역 ({journalStats.total}건)
            </span>
            <span className="font-normal text-slate-400">
              승률 {journalStats.winRate.toFixed(1)}%
            </span>
            <span
              data-testid="journal-summary-pnl"
              className={`font-mono ${
                journalStats.totalPnl >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              누적 실현 순손익 {journalStats.totalPnl >= 0 ? "+" : ""}
              {journalStats.totalPnl.toFixed(2)} USDT
            </span>
            <span className="font-mono font-normal text-amber-300">
              총 지불 수수료 -${journalStats.totalFees.toFixed(2)}
            </span>
          </button>

          {tradeJournal.length > 0 && (
            <button
              type="button"
              data-testid="clear-journal-btn"
              onClick={onResetPnl}
              className="text-[11px] text-rose-400 hover:underline"
            >
              손익 계산 초기화
            </button>
          )}
        </div>

        {journalOpen && (
          <div className="mt-2 max-h-40 space-y-1 overflow-y-auto text-[11px]">
            {tradeJournal.length === 0 ? (
              <div className="py-2 text-center text-slate-500">
                아직 확정된 거래 손익 내역이 없습니다. [거래(시뮬레이션) 진입] 후 [현재가로 거래 청산]을 누르면 매 거래 손익이 누적됩니다.
              </div>
            ) : (
              tradeJournal.map((t) => (
                <div
                  key={t.id}
                  data-testid="trade-journal-row"
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/80 bg-[#111827] px-2.5 py-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-500">{t.closedAt}</span>
                    <span className="font-bold text-slate-100">{t.symbol}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        t.direction === "LONG"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {t.direction} {t.leverage}x
                    </span>
                    <span className="font-mono text-slate-300">
                      ${formatPrice(t.entryPrice)} → ${formatPrice(t.exitPrice)}
                    </span>
                    <span className="font-mono text-amber-300/90">
                      수수료 -${(t.roundtripFee ?? 0).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono font-bold ${
                        t.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {t.netPnl >= 0 ? "+" : ""}
                      {t.netPnl.toFixed(2)} USDT ({t.netRoePct >= 0 ? "+" : ""}
                      {t.netRoePct.toFixed(2)}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteJournalEntry(t.id)}
                      aria-label="매매일지 항목 삭제"
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      )}
    </section>
  );
};
