import React, { useEffect, useMemo } from "react";
import { Calculator, Flame, RotateCcw } from "lucide-react";
import { MarketType, OrderType, SimulationOverlay } from "../types/trading";
import { formatPrice } from "../utils/format";

interface SimulationPanelProps {
  currentPrice: number;
  marketType: MarketType;
  fundingRatePct: number | null;
  direction: "LONG" | "SHORT";
  onDirectionChange: (d: "LONG" | "SHORT") => void;
  entryPrice: number;
  onEntryPriceChange: (p: number) => void;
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
}

// Binance USDT-M Futures Tier 1 Maintenance Margin Rate (0.4%)
const BINANCE_TIER1_MMR = 0.004;

export function getBinanceFeeRate(
  marketType: MarketType,
  orderType: OrderType,
  useBnbDiscount: boolean
): number {
  if (marketType === "spot") {
    // Binance VIP 0 Spot: Maker 0.10%, Taker 0.10% (BNB -25% => 0.075%)
    const base = 0.1;
    return useBnbDiscount ? Number((base * 0.75).toFixed(4)) : base;
  }
  // Binance VIP 0 USDT-M Futures: Maker 0.02%, Taker 0.05% (BNB -10% => 0.018% / 0.045%)
  const base = orderType === "maker" ? 0.02 : 0.05;
  return useBnbDiscount ? Number((base * 0.9).toFixed(4)) : base;
}

export const SimulationPanel: React.FC<SimulationPanelProps> = ({
  currentPrice,
  marketType,
  fundingRatePct,
  direction,
  onDirectionChange,
  entryPrice,
  onEntryPriceChange,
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
}) => {
  const effectiveLeverage = marketType === "spot" ? 1 : leverage;
  const effectiveDirection = marketType === "spot" ? "LONG" : direction;

  const makerFeeLabel = getBinanceFeeRate(marketType, "maker", useBnbDiscount);
  const takerFeeLabel = getBinanceFeeRate(marketType, "taker", useBnbDiscount);

  const stats = useMemo(() => {
    const safeEntry = entryPrice > 0 ? entryPrice : currentPrice;
    const safeMargin = Math.max(marginUsdt, 0);
    const notional = safeMargin * effectiveLeverage;
    const qty = safeEntry > 0 ? notional / safeEntry : 0;

    const priceDiff =
      effectiveDirection === "LONG"
        ? currentPrice - safeEntry
        : safeEntry - currentPrice;

    const grossPnl = qty * priceDiff;
    const feeRateDecimal = Math.max(feeRatePct, 0) / 100;
    // Entry + Exit roundtrip fee on notional position value
    const roundtripFee = notional * feeRateDecimal * 2;
    const netPnl = grossPnl - roundtripFee;

    const evalValue = safeMargin + netPnl;
    const grossRoePct = safeMargin > 0 ? (grossPnl / safeMargin) * 100 : 0;
    const netRoePct = safeMargin > 0 ? (netPnl / safeMargin) * 100 : 0;

    let liquidationPrice: number | null = null;
    if (marketType === "future" && effectiveLeverage > 1 && safeEntry > 0) {
      if (effectiveDirection === "LONG") {
        liquidationPrice = Math.max(
          safeEntry * (1 - 1 / effectiveLeverage + BINANCE_TIER1_MMR),
          0
        );
      } else {
        liquidationPrice =
          safeEntry * (1 + 1 / effectiveLeverage - BINANCE_TIER1_MMR);
      }
    }

    // 8-hour expected funding settlement in Futures mode
    // Positive funding rate: LONG pays (-), SHORT receives (+)
    let funding8hUsdt: number | null = null;
    if (marketType === "future" && fundingRatePct !== null) {
      const rawFunding = notional * (fundingRatePct / 100);
      funding8hUsdt = effectiveDirection === "LONG" ? -rawFunding : rawFunding;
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
    };
  }, [
    currentPrice,
    effectiveDirection,
    effectiveLeverage,
    entryPrice,
    feeRatePct,
    fundingRatePct,
    marginUsdt,
    marketType,
  ]);

  useEffect(() => {
    onOverlayChange({
      enabled: showOnChart,
      direction: effectiveDirection,
      entryPrice: stats.safeEntry,
      liquidationPrice: stats.liquidationPrice,
    });
  }, [
    effectiveDirection,
    onOverlayChange,
    showOnChart,
    stats.liquidationPrice,
    stats.safeEntry,
  ]);

  return (
    <section
      data-testid="simulation-panel"
      className="rounded-xl border border-slate-800 bg-[#111827] p-3.5"
    >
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

        <div className="flex flex-wrap items-center gap-3">
          <label
            data-testid="bnb-discount-toggle"
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-950/20 px-2 py-1 text-[11px] text-amber-200"
          >
            <input
              type="checkbox"
              checked={useBnbDiscount}
              onChange={(e) => onUseBnbDiscountChange(e.target.checked)}
              className="rounded border-amber-500 bg-slate-900 text-amber-400 focus:ring-0"
            />
            <span>
              BNB 수수료 할인 ({marketType === "spot" ? "-25%" : "-10%"})
            </span>
          </label>

          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={showOnChart}
              onChange={(e) => onShowOnChartChange(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-violet-500 focus:ring-0"
            />
            <span>진입가·청산가 차트 표시</span>
          </label>
        </div>
      </div>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">
        {/* Direction */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1.5 text-[11px] text-slate-400">포지션 방향</div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onDirectionChange("LONG")}
              className={`rounded-md py-1.5 text-xs font-black transition ${
                effectiveDirection === "LONG"
                  ? "bg-emerald-500 text-slate-950"
                  : "bg-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              LONG
            </button>
            <button
              type="button"
              disabled={marketType === "spot"}
              onClick={() => onDirectionChange("SHORT")}
              className={`rounded-md py-1.5 text-xs font-black transition ${
                effectiveDirection === "SHORT"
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
              onClick={() => onEntryPriceChange(Number(currentPrice.toFixed(6)))}
              className="inline-flex items-center gap-0.5 text-[10px] text-cyan-400 hover:underline"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              현재가
            </button>
          </div>
          <input
            type="number"
            step="any"
            value={entryPrice || ""}
            onChange={(e) => onEntryPriceChange(Number(e.target.value) || 0)}
            aria-label="모의투자 진입가"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        {/* Leverage */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
            <span>레버리지</span>
            <span className="font-mono font-bold text-amber-300">
              {effectiveLeverage}x {marketType === "spot" ? "(현물 1x)" : ""}
            </span>
          </div>
          <input
            type="range"
            min={1}
            max={125}
            disabled={marketType === "spot"}
            value={effectiveLeverage}
            onChange={(e) => onLeverageChange(Number(e.target.value))}
            aria-label="레버리지 슬라이더"
            className="w-full accent-amber-400 disabled:opacity-40"
          />
          <div className="mt-1 flex justify-between gap-1 text-[10px]">
            {[1, 5, 10, 20, 50, 125].map((lv) => (
              <button
                key={lv}
                type="button"
                disabled={marketType === "spot"}
                onClick={() => onLeverageChange(lv)}
                className={`rounded px-1 py-0.5 font-mono ${
                  effectiveLeverage === lv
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
            value={marginUsdt}
            onChange={(e) => onMarginUsdtChange(Math.max(0, Number(e.target.value)))}
            aria-label="투입 금액"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        {/* Binance Official Fee Presets & Custom */}
        <div className="rounded-lg border border-slate-800 bg-[#0b0f19] p-2.5">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400">
            <span>편도 수수료(%)</span>
            <div className="flex gap-1">
              <button
                type="button"
                data-testid="fee-preset-maker"
                onClick={() => onOrderTypeChange("maker")}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  orderType === "maker"
                    ? "bg-cyan-500/20 text-cyan-300"
                    : "bg-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                지정가 {makerFeeLabel}%
              </button>
              <button
                type="button"
                data-testid="fee-preset-taker"
                onClick={() => onOrderTypeChange("taker")}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  orderType === "taker"
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                시장가 {takerFeeLabel}%
              </button>
            </div>
          </div>
          <input
            type="number"
            step="0.001"
            min={0}
            value={feeRatePct}
            onChange={(e) => onFeeRatePctChange(Math.max(0, Number(e.target.value)))}
            aria-label="수수료율"
            data-testid="fee-rate-input"
            className="w-full rounded border border-slate-700 bg-[#111827] px-2 py-1 font-mono text-xs font-bold text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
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
    </section>
  );
};
