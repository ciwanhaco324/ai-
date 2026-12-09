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

    # Composite directional score
    score = 0.0
    rationales: List[str] = []

    up_prob = float(prediction["up_probability"])
    if up_prob >= 54.0:
        score += 2.0
        rationales.append(f"AI 예측 상승 확률 {up_prob:.1f}% (유사 패턴 적중률 {prediction['pattern_hit_rate']:.1f}%)")
    elif up_prob <= 46.0:
        score -= 2.0
        rationales.append(f"AI 예측 하락 확률 {prediction['down_probability']:.1f}% (유사 패턴 적중률 {prediction['pattern_hit_rate']:.1f}%)")
    else:
        rationales.append(f"AI 상승/하락 확률 균형 구간 ({up_prob:.1f}% vs {prediction['down_probability']:.1f}%)")

    if ema20 > ema50:
        score += 1.0
        if price > ema200:
            score += 0.5
            rationales.append("EMA 20 > EMA 50 및 EMA 200 상단 안착으로 상승 추세 우위")
        else:
            rationales.append("단기 EMA 20이 EMA 50을 상회하는 단기 반등 흐름")
    else:
        score -= 1.0
        if price < ema200:
            score -= 0.5
            rationales.append("EMA 20 < EMA 50 및 EMA 200 하단 위치로 하락 추세 우위")
        else:
            rationales.append("단기 EMA 20이 EMA 50 하단에서 저항을 받는 구간")

    if rsi <= 33:
        score += 1.2
        rationales.append(f"RSI {rsi:.1f} 과매도 영역 진입 — 단기 기술적 반등 가능성")
    elif rsi >= 68:
        score -= 1.2
        rationales.append(f"RSI {rsi:.1f} 과매수 영역 진입 — 단기 차익 실현 매물 출회 주의")
    else:
        rationales.append(f"RSI {rsi:.1f} ({indicators_summary['rsi_status']}) 구간으로 과열 부담 제한적")

    if indicators_summary["macd_hist"] > 0:
        score += 0.6
    elif indicators_summary["macd_hist"] < 0:
        score -= 0.6

    bb_pct = float(indicators_summary["bb_pct"])
    if bb_pct <= 18.0:
        score += 0.7
        rationales.append("볼린저밴드 하단 지지선 부근에서 반발 매수세 유입 가능")
    elif bb_pct >= 85.0:
        score -= 0.7
        rationales.append("볼린저밴드 상단 저항 도달로 단기 눌림목 경계")

    fr_pct = futures_info.get("funding_rate_pct")
    if fr_pct is not None:
        if fr_pct > 0.04:
            score -= 0.4
            rationales.append(f"선물 펀딩비 +{fr_pct:.4f}% 롱 쏠림 과열 — 급락 스퀴즈 유의")
        elif fr_pct < -0.02:
            score += 0.4
            rationales.append(f"선물 펀딩비 {fr_pct:.4f}% 숏 쏠림 — 숏 스퀴즈 반등 가능성")

    direction = "LONG" if score >= 0 else "SHORT"

    if direction == "LONG":
        # Ideal entry: current price or slight pullback toward EMA20/nearest support
        nearest_sup = supports[0]
        entry_price = price if price <= ema20 * 1.004 else (price * 0.6 + max(ema20, nearest_sup) * 0.4)
        sl_candidate = min(nearest_sup - 0.35 * atr, entry_price - 1.3 * atr)
        stop_loss = max(sl_candidate, entry_price * 0.85)
        risk = max(entry_price - stop_loss, atr * 0.8)

        nearest_res = resistances[0]
        tp_candidate = max(nearest_res, entry_price + risk * 1.75)
        take_profit_1 = tp_candidate
        rationales.append(f"주요 지지선({nearest_sup:,.4f}) 방어 기반 손익비 1:{((take_profit_1 - entry_price) / risk):.2f} 롱 셋업")
    else:
        nearest_res = resistances[0]
        entry_price = price if price >= ema20 * 0.996 else (price * 0.6 + min(ema20, nearest_res) * 0.4)
        sl_candidate = max(nearest_res + 0.35 * atr, entry_price + 1.3 * atr)
        stop_loss = sl_candidate
        risk = max(stop_loss - entry_price, atr * 0.8)

        nearest_sup = supports[0]
        tp_candidate = min(nearest_sup, entry_price - risk * 1.75)
        take_profit_1 = max(tp_candidate, entry_price * 0.5)
        rationales.append(f"주요 저항선({nearest_res:,.4f}) 저항 기반 손익비 1:{((entry_price - take_profit_1) / risk):.2f} 숏 셋업")

    reward = abs(take_profit_1 - entry_price)
    rr_ratio = round(reward / max(risk, 1e-8), 2)

    return {
        "direction": direction,
        "confidence": "높음" if abs(score) >= 2.8 else ("보통" if abs(score) >= 1.4 else "관망/약세"),
        "entry_price": float(round(entry_price, 6)),
        "take_profit_1": float(round(take_profit_1, 6)),
        "stop_loss": float(round(stop_loss, 6)),
        "risk_reward_ratio": f"1 : {rr_ratio}",
        "support_levels": [float(round(x, 6)) for x in supports],
        "resistance_levels": [float(round(x, 6)) for x in resistances],
        "rationales": rationales[:5],
    }
