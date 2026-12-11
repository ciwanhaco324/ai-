from __future__ import annotations

from typing import Any, Dict, List

import numpy as np
import pandas as pd


def _cluster_levels(levels: List[float], tolerance_pct: float = 0.004) -> List[float]:
    if not levels:
        return []
    sorted_lvls = sorted(levels)
    clusters: List[List[float]] = [[sorted_lvls[0]]]
    for lvl in sorted_lvls[1:]:
        if abs(lvl - clusters[-1][-1]) / max(clusters[-1][-1], 1e-8) <= tolerance_pct:
            clusters[-1].append(lvl)
        else:
            clusters.append([lvl])
    return [float(np.mean(c)) for c in clusters]


def _detect_swing_levels(df: pd.DataFrame, lookback: int = 120, pivot: int = 4) -> tuple[List[float], List[float]]:
    sub = df.tail(lookback).reset_index(drop=True)
    highs = sub["high"].astype(float).values
    lows = sub["low"].astype(float).values
    current_price = float(sub["close"].iloc[-1])

    swing_highs: List[float] = []
    swing_lows: List[float] = []

    for i in range(pivot, len(sub) - pivot):
        if highs[i] == np.max(highs[i - pivot : i + pivot + 1]):
            swing_highs.append(float(highs[i]))
        if lows[i] == np.min(lows[i - pivot : i + pivot + 1]):
            swing_lows.append(float(lows[i]))

    supports = _cluster_levels([x for x in swing_lows if x < current_price * 0.999])
    resistances = _cluster_levels([x for x in swing_highs if x > current_price * 1.001])

    supports_sorted = sorted(supports, reverse=True)[:3]
    resistances_sorted = sorted(resistances)[:3]
    return supports_sorted, resistances_sorted


def compute_auto_levels(
    df: pd.DataFrame, lookback: int = 400, pivot: int = 4, max_levels: int = 5
) -> Dict[str, List[Dict[str, Any]]]:
    """피벗 고점·저점을 가격대별로 묶어 지지/저항 3~5개와 터치 횟수·강도(0~100)를 계산한다.

    저항이 뚫리면 지지가 되는 역할 전환을 반영하려고 고점·저점 피벗을 함께 묶는다.
    """
    sub = df.tail(lookback).reset_index(drop=True)
    price = float(sub["close"].iloc[-1])
    highs = sub["high"].astype(float).values
    lows = sub["low"].astype(float).values
    n = len(sub)
    atr = float(sub["atr"].iloc[-1]) if "atr" in sub and pd.notna(sub["atr"].iloc[-1]) else 0.0
    tolerance = float(np.clip(0.5 * atr / max(price, 1e-12), 0.003, 0.03))

    def find_pivots(hi: np.ndarray, lo: np.ndarray, width: int) -> List[tuple[float, int]]:
        found = []
        for i in range(width, len(hi) - width):
            if hi[i] >= hi[i - width : i + width + 1].max():
                found.append((float(hi[i]), i))
            if lo[i] <= lo[i - width : i + width + 1].min():
                found.append((float(lo[i]), i))
        return sorted(found)

    pivots = find_pivots(highs, lows, pivot)

    # 묶음의 '시작 가격' 기준 폭을 제한해 가격대가 사슬처럼 늘어지지 않게 한다
    clusters: List[List[tuple[float, int]]] = []
    for p in pivots:
        if clusters and p[0] <= clusters[-1][0][0] * (1.0 + tolerance * 2):
            clusters[-1].append(p)
        else:
            clusters.append([p])

    scored = []
    for c in clusters:
        # 최근 피벗일수록 가중 (0.4 ~ 1.0)
        raw = sum(0.4 + 0.6 * idx / max(n - 1, 1) for _, idx in c)
        scored.append({"price": float(np.mean([x for x, _ in c])), "touches": len(c), "raw": raw})
    top_raw = max((c["raw"] for c in scored), default=1.0)

    def pick(is_support: bool) -> List[Dict[str, Any]]:
        side = [
            c for c in scored if (c["price"] < price * 0.9995 if is_support else c["price"] > price * 1.0005)
        ]
        # 강도가 같다면 현재가에 가까운 가격대를 우선
        side.sort(key=lambda c: -c["raw"] / (1.0 + abs(c["price"] / price - 1.0) / (tolerance * 8)))
        levels = [
            {
                "price": float(f"{c['price']:.8g}"),
                "touches": c["touches"],
                "strength": int(round(100 * c["raw"] / top_raw)),
            }
            for c in side[:max_levels]
        ]
        def beyond(target: float) -> bool:
            """기존 레벨보다 확실히 더 바깥쪽에 있는 가격인지"""
            edge = min if is_support else max
            ref = edge([x["price"] for x in levels] + [price])
            return target < ref * (1 - tolerance) if is_support else target > ref * (1 + tolerance)

        # 신고가·신저가 부근처럼 최근 피벗이 부족하면 전체 이력의 피벗에서 가까운 순으로 보충
        if len(levels) < 3 and len(df) > lookback:
            older = find_pivots(df["high"].astype(float).values, df["low"].astype(float).values, 10)
            for value, _ in sorted(older, key=lambda x: abs(x[0] - price)):
                if len(levels) >= 3:
                    break
                if beyond(value):
                    levels.append({"price": float(f"{value:.8g}"), "touches": 1, "strength": 10})
        # 그래도 부족하면 변동성 간격의 추정선(터치 0)으로 최소 3개를 채운다
        ratio = float(np.clip(2.0 * atr / max(price, 1e-12), 0.01, 0.08))
        while len(levels) < 3:
            prices = [x["price"] for x in levels] + [price]
            edge = min(prices) * (1 - ratio) if is_support else max(prices) * (1 + ratio)
            levels.append({"price": float(f"{edge:.8g}"), "touches": 0, "strength": 10})
        return sorted(levels, key=lambda x: abs(x["price"] - price))

    return {"support": pick(True), "resistance": pick(False)}


def generate_trade_signal(
    df: pd.DataFrame,
    indicators_summary: Dict[str, Any],
    prediction: Dict[str, Any],
    futures_info: Dict[str, Any],
) -> Dict[str, Any]:
    price = float(indicators_summary["price"])
    ema20 = float(indicators_summary["ema20"])
    ema50 = float(indicators_summary["ema50"])
    ema200 = float(indicators_summary["ema200"])
    rsi = float(indicators_summary["rsi"])
    bb_upper = float(indicators_summary["bb_upper"])
    bb_lower = float(indicators_summary["bb_lower"])
    atr = max(float(indicators_summary["atr"]), price * 0.002)

    supports, resistances = _detect_swing_levels(df)
    if not supports:
        supports = [round(min(price - 1.5 * atr, bb_lower), 6), round(price - 3.0 * atr, 6)]
    if not resistances:
        resistances = [round(max(price + 1.5 * atr, bb_upper), 6), round(price + 3.0 * atr, 6)]

    score = 0.0
    rationales: List[str] = []

    up_prob = float(prediction["up_probability"])
    down_prob = float(prediction["down_probability"])
    stance = prediction.get("stance", "NEUTRAL")

    if stance == "BULLISH":
        score += 2.0
        rationales.append(f"보수적 AI 상승 확률 {up_prob:.1f}% (58% 이상 우세 기준 충족)")
    elif stance == "BEARISH":
        score -= 2.0
        rationales.append(f"보수적 AI 하락 확률 {down_prob:.1f}% (58% 이상 우세 기준 충족)")
    else:
        rationales.append(
            f"보수적 AI 확률 {up_prob:.1f}% vs {down_prob:.1f}% — 중립/관망 구간(42%~58%)"
        )

    if ema20 > ema50:
        score += 1.0
        if price > ema200:
            score += 0.5
            rationales.append("EMA 20 > EMA 50 및 EMA 200 상단 안착으로 상승 추세 지지")
        else:
            rationales.append("단기 EMA 20이 EMA 50을 상회하나 장기 EMA 200 저항 유의")
    else:
        score -= 1.0
        if price < ema200:
            score -= 0.5
            rationales.append("EMA 20 < EMA 50 및 EMA 200 하단 위치로 하락 추세 우위")
        else:
            rationales.append("단기 EMA 20이 EMA 50 하단에서 저항을 받는 구간")

    if rsi <= 33:
        score += 1.0
        rationales.append(f"RSI {rsi:.1f} 과매도 영역 — 지지 확인 시 기술적 반등 가능")
    elif rsi >= 68:
        score -= 1.0
        rationales.append(f"RSI {rsi:.1f} 과매수 영역 — 추격 매수 자제 및 차익 매물 주의")
    else:
        rationales.append(f"RSI {rsi:.1f} ({indicators_summary['rsi_status']}) 구간")

    if indicators_summary["macd_hist"] > 0:
        score += 0.5
    elif indicators_summary["macd_hist"] < 0:
        score -= 0.5

    bb_pct = float(indicators_summary["bb_pct"])
    if bb_pct <= 18.0:
        score += 0.5
        rationales.append("볼린저밴드 하단 지지선 부근 반발 매수 유입 가능")
    elif bb_pct >= 85.0:
        score -= 0.5
        rationales.append("볼린저밴드 상단 저항 도달로 눌림목 경계")

    fr_pct = futures_info.get("funding_rate_pct")
    if fr_pct is not None:
        if fr_pct > 0.04:
            score -= 0.4
            rationales.append(f"선물 펀딩비 +{fr_pct:.4f}% 롱 과열 — 급락 스퀴즈 주의")
        elif fr_pct < -0.02:
            score += 0.4
            rationales.append(f"선물 펀딩비 {fr_pct:.4f}% 숏 쏠림 — 숏 스퀴즈 가능성")

    # Conservative decision gate: WAIT if neutral stance, weak composite score, or chasing extreme RSI
    overextended_long = score > 0 and rsi >= 72.0
    overextended_short = score < 0 and rsi <= 28.0
    is_wait = stance == "NEUTRAL" or abs(score) < 1.8 or overextended_long or overextended_short

    if is_wait:
        direction = "WAIT"
        if overextended_long:
            rationales.insert(0, "RSI 과열 구간 추격 매수 방지를 위해 눌림목 확인까지 관망(WAIT) 권장")
        elif overextended_short:
            rationales.insert(0, "RSI 과매도 구간 추격 숏 방지를 위해 반등 저항 확인까지 관망(WAIT) 권장")
        else:
            rationales.insert(0, "보수적 기준 미달 — 확실한 추세/지지 돌파 확인 전까지 관망(WAIT) 권장")

        # Provide reference conservative watch levels (pullback entry & R:R >= 2.0)
        lean_long = up_prob >= 50.0
        if lean_long:
            nearest_sup = supports[0]
            entry_price = min(price, max(nearest_sup, min(ema20, price * 0.996)))
            stop_loss = max(min(nearest_sup - 0.5 * atr, entry_price - 1.2 * atr), entry_price * 0.85)
            risk = max(entry_price - stop_loss, atr * 0.8)
            take_profit_1 = max(resistances[0], entry_price + risk * 2.0)
        else:
            nearest_res = resistances[0]
            entry_price = max(price, min(nearest_res, max(ema20, price * 1.004)))
            stop_loss = max(nearest_res + 0.5 * atr, entry_price + 1.2 * atr)
            risk = max(stop_loss - entry_price, atr * 0.8)
            take_profit_1 = max(min(supports[0], entry_price - risk * 2.0), entry_price * 0.5)
    elif score > 0:
        direction = "LONG"
        nearest_sup = supports[0]
        # Conservative pullback entry toward EMA20 or nearest support
        pullback_target = max(nearest_sup, min(ema20, price * 0.997))
        entry_price = min(price, price * 0.45 + pullback_target * 0.55)
        sl_candidate = min(nearest_sup - 0.4 * atr, entry_price - 1.25 * atr)
        stop_loss = max(sl_candidate, entry_price * 0.85)
        risk = max(entry_price - stop_loss, atr * 0.8)
        take_profit_1 = max(resistances[0], entry_price + risk * 2.0)
        rationales.append(
            f"눌림목 보수적 진입(${entry_price:,.4f}) 기준 최소 손익비 1:{((take_profit_1 - entry_price) / risk):.2f} 롱 셋업"
        )
    else:
        direction = "SHORT"
        nearest_res = resistances[0]
        rebound_target = min(nearest_res, max(ema20, price * 1.003))
        entry_price = max(price, price * 0.45 + rebound_target * 0.55)
        stop_loss = max(nearest_res + 0.4 * atr, entry_price + 1.25 * atr)
        risk = max(stop_loss - entry_price, atr * 0.8)
        take_profit_1 = max(min(supports[0], entry_price - risk * 2.0), entry_price * 0.5)
        rationales.append(
            f"되돌림 보수적 진입(${entry_price:,.4f}) 기준 최소 손익비 1:{((entry_price - take_profit_1) / risk):.2f} 숏 셋업"
        )

    reward = abs(take_profit_1 - entry_price)
    rr_ratio = max(2.0, round(reward / max(risk, 1e-8), 2)) if direction != "WAIT" else round(reward / max(risk, 1e-8), 2)

    return {
        "direction": direction,
        "confidence": "관망 (보수적 대기)" if direction == "WAIT" else ("높음" if abs(score) >= 3.0 else "보통 (신중 진입)"),
        "entry_price": float(round(entry_price, 6)),
        "take_profit_1": float(round(take_profit_1, 6)),
        "stop_loss": float(round(stop_loss, 6)),
        "risk_reward_ratio": f"1 : {rr_ratio:.2f}",
        "support_levels": [float(round(x, 6)) for x in supports],
        "resistance_levels": [float(round(x, 6)) for x in resistances],
        "rationales": rationales[:5],
    }
