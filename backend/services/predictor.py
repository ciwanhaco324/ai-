from __future__ import annotations

from datetime import datetime, timezone
from statistics import NormalDist
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.metrics import accuracy_score
from sklearn.metrics.pairwise import cosine_similarity

from services.btc_events import causal_event_flag

FEATURE_COLUMNS = [
    "ret_1",
    "ret_3",
    "ret_6",
    "ret_12",
    "ema20_diff",
    "ema50_diff",
    "ema200_diff",
    "rsi_norm",
    "macd_hist_norm",
    "bb_pct",
    "bb_width",
    "atr_pct",
    "vol_ratio",
    "body_pct",
    "upper_wick_pct",
    "lower_wick_pct",
    "event_flag",
    "vol_spike",
]

_model_cache: Dict[Tuple[str, str, str], Tuple[Any, Any, float]] = {}


def build_feature_frame(df: pd.DataFrame, tf_seconds: int) -> pd.DataFrame:
    close = df["close"].astype(float)
    open_ = df["open"].astype(float)
    high = df["high"].astype(float)
    low = df["low"].astype(float)

    feats = pd.DataFrame(index=df.index)
    feats["ret_1"] = close.pct_change(1)
    feats["ret_3"] = close.pct_change(3)
    feats["ret_6"] = close.pct_change(6)
    feats["ret_12"] = close.pct_change(12)
    feats["ema20_diff"] = (close - df["ema20"]) / df["ema20"].replace(0.0, np.nan)
    feats["ema50_diff"] = (close - df["ema50"]) / df["ema50"].replace(0.0, np.nan)
    feats["ema200_diff"] = (close - df["ema200"]) / df["ema200"].replace(0.0, np.nan)
    feats["rsi_norm"] = (df["rsi"] - 50.0) / 50.0
    feats["macd_hist_norm"] = df["macd_hist"] / close.replace(0.0, np.nan)
    feats["bb_pct"] = df["bb_pct"]
    feats["bb_width"] = df["bb_width"]
    feats["atr_pct"] = df["atr"] / close.replace(0.0, np.nan)
    feats["vol_ratio"] = df["vol_ratio"].clip(0.0, 5.0)

    candle_range = (high - low).replace(0.0, np.nan)
    feats["body_pct"] = (close - open_) / candle_range
    feats["upper_wick_pct"] = (high - np.maximum(open_, close)) / candle_range
    feats["lower_wick_pct"] = (np.minimum(open_, close) - low) / candle_range

    feats["event_flag"] = causal_event_flag(df["timestamp"], tf_seconds)
    # 직전 20봉 변동성(현재 봉 제외) 대비 이번 봉 변동 배수
    base_vol = feats["ret_1"].rolling(20).std().shift(1)
    feats["vol_spike"] = (feats["ret_1"].abs() / base_vol.replace(0.0, np.nan)).clip(0.0, 8.0)

    return feats.replace([np.inf, -np.inf], np.nan).fillna(0.0).astype(np.float32)


def _pattern_similarity_search(
    df: pd.DataFrame,
    window: int = 16,
    horizon: int = 6,
    top_k: int = 30,
) -> Dict[str, Any]:
    if len(df) < window + horizon + 40:
        return {
            "pattern_up_prob": 0.5,
            "pattern_hit_rate": 50.0,
            "pattern_up_count": 0,
            "pattern_avg_return_pct": 0.0,
            "matched_count": 0,
            "periods": [],
        }

    close = df["close"].astype(float).values
    rsi = df["rsi"].fillna(50.0).astype(float).values
    ema20 = df["ema20"].bfill().astype(float).values
    vol_ratio = df["vol_ratio"].fillna(1.0).clip(0.1, 4.0).astype(float).values

    ret = np.diff(close, prepend=close[0]) / np.maximum(close, 1e-8)
    ema_dist = (close - ema20) / np.maximum(ema20, 1e-8)
    rsi_scaled = (rsi - 50.0) / 50.0

    vectors: List[np.ndarray] = []
    forward_returns: List[float] = []

    max_end = len(df) - horizon - 1
    for end_idx in range(window, max_end):
        start_idx = end_idx - window
        r_slice = ret[start_idx:end_idx]
        r_std = np.std(r_slice) or 1e-5
        vec = np.concatenate(
            [
                (r_slice - np.mean(r_slice)) / r_std,
                rsi_scaled[start_idx:end_idx],
                ema_dist[start_idx:end_idx] * 10.0,
                (vol_ratio[start_idx:end_idx] - 1.0) * 0.5,
            ]
        )
        vectors.append(vec)
        fwd = (close[end_idx - 1 + horizon] - close[end_idx - 1]) / max(close[end_idx - 1], 1e-8)
        forward_returns.append(float(fwd))

    c_start = len(df) - window
    c_r = ret[c_start:]
    c_std = np.std(c_r) or 1e-5
    current_vec = np.concatenate(
        [
            (c_r - np.mean(c_r)) / c_std,
            rsi_scaled[c_start:],
            ema_dist[c_start:] * 10.0,
            (vol_ratio[c_start:] - 1.0) * 0.5,
        ]
    ).reshape(1, -1)

    hist_matrix = np.vstack(vectors)
    sims = cosine_similarity(current_vec, hist_matrix)[0]

    actual_k = min(top_k, len(sims))
    top_indices = np.argsort(sims)[-actual_k:][::-1]
    top_sims = np.maximum(sims[top_indices], 0.0)
    top_fwds = np.array([forward_returns[i] for i in top_indices], dtype=float)

    weights = top_sims + 1e-4
    up_mask = (top_fwds > 0).astype(float)
    weighted_up_prob = float(np.sum(up_mask * weights) / np.sum(weights))
    up_count = int(np.sum(top_fwds > 0))
    majority_is_up = weighted_up_prob >= 0.5
    hit_rate = float(np.mean(top_fwds > 0) * 100.0) if majority_is_up else float(np.mean(top_fwds <= 0) * 100.0)
    avg_ret_pct = float(np.mean(top_fwds) * 100.0)

    # 하루 차이로 겹치는 구간은 하나만 남기고 유사도 순으로 정리
    ts = df["timestamp"].astype(int).values
    periods: List[Dict[str, Any]] = []
    used: List[int] = []
    for i in top_indices:
        if any(abs(int(i) - u) < window for u in used):
            continue
        used.append(int(i))
        periods.append(
            {
                "start": int(ts[i]),
                "end": int(ts[i + window - 1]),
                "similarity": round(float(sims[i]), 3),
                "forward_return_pct": round(forward_returns[i] * 100.0, 2),
            }
        )

    return {
        "periods": periods,
        "pattern_up_prob": round(weighted_up_prob, 4),
        "pattern_hit_rate": round(hit_rate, 1),
        "pattern_up_count": up_count,
        "pattern_avg_return_pct": round(avg_ret_pct, 3),
        "matched_count": actual_k,
    }


def _new_classifier() -> LGBMClassifier:
    return LGBMClassifier(
        n_estimators=110,
        learning_rate=0.05,
        max_depth=4,
        num_leaves=15,
        min_child_samples=15,
        subsample=0.85,
        colsample_bytree=0.85,
        random_state=42,
        verbose=-1,
        n_jobs=1,
    )


def fit_local_model(
    df: pd.DataFrame, horizon: int, cache_key: Tuple[str, str, str], tf_seconds: int
) -> Tuple[float, float]:
    """시간순으로만 학습·검증해 (상승 확률, 검증 정확도)를 반환한다.

    df 전체(일봉·주봉은 2011년~현재 전체 사이클)를 쓰며, 새 캔들이 생길 때만 재학습한다.
    """
    feats = build_feature_frame(df, tf_seconds)[FEATURE_COLUMNS]
    stamp = (int(df["timestamp"].iloc[0]), int(df["timestamp"].iloc[-1]), horizon)

    cached = _model_cache.get(cache_key)
    if cached is None or cached[0] != stamp:
        close = df["close"].astype(float)
        future_close = close.shift(-horizon)
        target = (future_close > close).astype(int)
        valid = (df.index >= 30) & future_close.notna()
        X_all, y_all = feats.loc[valid], target.loc[valid]

        model, accuracy = None, 52.0
        if len(X_all) >= 80:
            split_idx = int(len(X_all) * 0.8)
            # 학습 구간 끝의 라벨이 검증 구간을 내다보지 않도록 horizon만큼 비운다
            train_end = max(30, split_idx - horizon)
            y_train = y_all.iloc[:train_end]
            X_val, y_val = X_all.iloc[split_idx:], y_all.iloc[split_idx:]
            if y_train.nunique() >= 2 and len(X_val) >= 15:
                clf = _new_classifier().fit(X_all.iloc[:train_end], y_train)
                accuracy = round(float(accuracy_score(y_val, clf.predict(X_val)) * 100.0), 1)
                model = _new_classifier().fit(X_all, y_all)
        cached = (stamp, model, accuracy)
        if len(_model_cache) >= 64:
            _model_cache.pop(next(iter(_model_cache)), None)
        _model_cache[cache_key] = cached

    _, model, accuracy = cached
    up_prob = float(model.predict_proba(feats.iloc[[-1]])[0][1]) if model is not None else 0.5
    return up_prob, accuracy


def build_forecast(
    df: pd.DataFrame,
    up_probability_pct: float,
    auto_levels: Dict[str, List[Dict[str, Any]]],
    tf_seconds: int,
    steps: int = 24,
) -> List[Dict[str, float]]:
    """다음 steps개 캔들의 예상 중심선과 약 68% 가격 범위.

    캔들당 변동성은 최근 로그수익률 표준편차와 ATR을 평균해 쓰고, 중심선은
    'P(상승)=AI 확률'이 되도록 기울인다. 지지/저항을 넘는 부분은 강도에 비례해 눌러 준다.
    """
    close = df["close"].astype(float)
    price = float(close.iloc[-1])
    if price <= 0 or len(df) < 20:
        return []
    ret_std = float(np.log(close).diff().tail(60).std())
    atr = float(df["atr"].iloc[-1]) if pd.notna(df["atr"].iloc[-1]) else price * 0.01
    # ATR은 일중 범위라 종가 변동 표준편차로 환산 (정규 가정 시 약 1.6배)
    candidates = [x for x in (ret_std, atr / price / 1.6) if np.isfinite(x) and x > 0]
    sigma = float(np.clip(np.mean(candidates), 1e-5, 0.25)) if candidates else 0.01
    tilt = NormalDist().inv_cdf(float(np.clip(up_probability_pct / 100.0, 0.05, 0.95)))

    def dampen(value: float) -> float:
        side = "resistance" if value > price else "support"
        for lvl in sorted(auto_levels.get(side, []), key=lambda x: abs(x["price"] - price)):
            level = float(lvl["price"])
            beyond = value > level if side == "resistance" else value < level
            if beyond:
                value = level + (value - level) * (1.0 - 0.4 * float(lvl["strength"]) / 100.0)
        return value

    last_ts = int(df["timestamp"].iloc[-1])
    out: List[Dict[str, float]] = []
    for i in range(1, steps + 1):
        spread = sigma * np.sqrt(i)
        mid = price * float(np.exp(tilt * spread))
        upper = price * float(np.exp((tilt + 1.0) * spread))
        lower = price * float(np.exp((tilt - 1.0) * spread))
        m = dampen(mid)
        out.append(
            {
                "time": last_ts + i * tf_seconds,
                "upper": max(dampen(upper), m),
                "mid": m,
                "lower": min(dampen(lower), m),
            }
        )
    return out


def _cycle_text(cycle: Optional[Dict[str, Any]]) -> Optional[str]:
    if not cycle or not cycle.get("similar_periods"):
        return None
    head = (
        f"BTC {cycle['period_start'][:4]}년~현재 일봉 {cycle['sample_count']:,}개 중 "
    )
    match = cycle.get("event_match")
    if match:
        e = match["event"]
        return head + (
            f"현재 흐름과 닮은 {match['start']}~{match['end']} 구간(유사도 {match['similarity']:.2f})은 "
            f"'{e['title']}'({e['date']}, {e['price_impact_pct']:+.1f}%) 시기와 겹칩니다. "
            f"당시 이후 {cycle['horizon_days']}일 수익률은 {match['forward_return_pct']:+.1f}%였습니다."
        )
    top = cycle["similar_periods"][0]
    return head + (
        f"가장 닮은 구간은 {top['start']}~{top['end']}(유사도 {top['similarity']:.2f})이며 주요 사건과는 겹치지 않았고, "
        f"이후 {cycle['horizon_days']}일 수익률은 {top['forward_return_pct']:+.1f}%였습니다."
    )


def _build_explanation(
    symbol: str,
    timeframe: str,
    analyzed_candles: int,
    up_pct: float,
    down_pct: float,
    stance: str,
    shrink: float,
    models_disagree: bool,
    pattern_res: Dict[str, Any],
    local_lgbm_up_pct: float,
    cloud_lgbm_up_pct: Optional[float],
    val_accuracy: float,
    indicators_summary: Optional[Dict[str, Any]],
    futures_info: Optional[Dict[str, Any]],
    cycle_context: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    bullish_factors: List[str] = []
    bearish_factors: List[str] = []

    p_cnt = int(pattern_res["matched_count"])
    p_up_cnt = int(pattern_res["pattern_up_count"])
    p_up_pct = round(float(pattern_res["pattern_up_prob"]) * 100.0, 1)
    p_avg = float(pattern_res["pattern_avg_return_pct"])

    if p_cnt > 0:
        if p_up_pct >= 52.0:
            bullish_factors.append(
                f"과거 유사 차트 {p_cnt}개 구간 중 {p_up_cnt}개({p_up_pct:.1f}%)가 이후 상승 (평균 수익률 {p_avg:+.2f}%)"
            )
        elif p_up_pct <= 48.0:
            bearish_factors.append(
                f"과거 유사 차트 {p_cnt}개 구간 중 {p_cnt - p_up_cnt}개({100.0 - p_up_pct:.1f}%)가 이후 하락 (평균 수익률 {p_avg:+.2f}%)"
            )
        else:
            bullish_factors.append(
                f"유사 패턴 {p_cnt}구간 중 상승 비율 {p_up_pct:.1f}%로 방향성 혼조"
            )

    if local_lgbm_up_pct >= 54.0:
        bullish_factors.append(
            f"실시간 {analyzed_candles:,}봉 LightGBM 모델이 {local_lgbm_up_pct:.1f}% 확률로 단기 상승 예측"
        )
    elif local_lgbm_up_pct <= 46.0:
        bearish_factors.append(
            f"실시간 {analyzed_candles:,}봉 LightGBM 모델이 {100.0 - local_lgbm_up_pct:.1f}% 확률로 단기 하락 예측"
        )

    if cloud_lgbm_up_pct is not None:
        if cloud_lgbm_up_pct >= 54.0:
            bullish_factors.append(
                f"클라우드 다중 코인 학습 모델도 상승({cloud_lgbm_up_pct:.1f}%) 방향 지지"
            )
        elif cloud_lgbm_up_pct <= 46.0:
            bearish_factors.append(
                f"클라우드 다중 코인 학습 모델은 하락({100.0 - cloud_lgbm_up_pct:.1f}%) 경계"
            )

    if models_disagree:
        bearish_factors.append(
            "패턴·실시간·클라우드 모델 간 방향 의견이 엇갈려 보수적 중립 수축(shrink=0.55)을 강화했습니다"
        )

    if val_accuracy < 55.0:
        bearish_factors.append(
            f"최근 시간순 검증 정확도({val_accuracy:.1f}%)가 55% 미만이어서 확률 신뢰도를 보수적으로 하향 보정했습니다"
        )

    if indicators_summary:
        rsi = float(indicators_summary["rsi"])
        ema20 = float(indicators_summary["ema20"])
        ema50 = float(indicators_summary["ema50"])
        ema200 = float(indicators_summary["ema200"])
        price = float(indicators_summary["price"])
        macd_hist = float(indicators_summary["macd_hist"])
        bb_pct = float(indicators_summary["bb_pct"])
        vol_ratio = float(indicators_summary["vol_ratio"])

        if rsi <= 35.0:
            bullish_factors.append(f"RSI(14)가 {rsi:.1f} 과매도 인접 구간으로 반발 매수세 유입 가능")
        elif rsi >= 68.0:
            bearish_factors.append(f"RSI(14)가 {rsi:.1f} 과매수 경계 구간으로 추격 매수 리스크 증가")
        elif rsi >= 50.0:
            bullish_factors.append(f"RSI(14) {rsi:.1f}로 중립 이상 매수 모멘텀 유지")
        else:
            bearish_factors.append(f"RSI(14) {rsi:.1f}로 50선 하회하며 단기 탄력 둔화")

        if ema20 > ema50 and price >= ema20 * 0.997:
            bullish_factors.append("EMA 20 > EMA 50 상승 배열 및 단기 이평선 지지 유지")
        elif ema20 < ema50 and price <= ema20 * 1.003:
            bearish_factors.append("EMA 20 < EMA 50 역배열로 반등 시 상단 저항 압력")

        if price < ema200 and ema200 > 0:
            bearish_factors.append("장기 추세선(EMA 200) 하단 위치로 추세적 저항 유의")
        elif price > ema200 and ema200 > 0:
            bullish_factors.append("장기 추세선(EMA 200) 상단 안착으로 중기 추세 양호")

        if macd_hist > 0:
            bullish_factors.append(f"MACD 히스토그램 양수(+{macd_hist:.4f})로 단기 상승 모멘텀 우위")
        elif macd_hist < 0:
            bearish_factors.append(f"MACD 히스토그램 음수({macd_hist:.4f})로 하락 압력 잔존")

        if bb_pct >= 85.0:
            bearish_factors.append(f"볼린저밴드 상단({bb_pct:.1f}%) 과열권 도달로 되돌림 주의")
        elif bb_pct <= 18.0:
            bullish_factors.append(f"볼린저밴드 하단({bb_pct:.1f}%) 지지권 도달로 기술적 반등 여력")

        if vol_ratio >= 1.35:
            if up_pct >= 58.0:
                bullish_factors.append(f"최근 거래량이 20봉 평균 대비 {vol_ratio:.2f}배로 매수 수급 동반")
            else:
                bearish_factors.append(f"최근 거래량이 20봉 평균 대비 {vol_ratio:.2f}배로 변동성 확대 주의")

    if futures_info and futures_info.get("funding_rate_pct") is not None:
        fr = float(futures_info["funding_rate_pct"])
        if fr >= 0.035:
            bearish_factors.append(f"선물 펀딩비 +{fr:.4f}% 롱 포지션 과열 — 급락 스퀴즈 리스크")
        elif fr <= -0.015:
            bullish_factors.append(f"선물 펀딩비 {fr:.4f}% 숏 쏠림 — 숏 스퀴즈 반등 촉매 가능")

    if not bullish_factors:
        bullish_factors.append("뚜렷한 단기 상승 촉매가 부족해 보수적 관망 또는 지지선 확인 후 진입 권장")
    if not bearish_factors:
        bearish_factors.append("단기 과열 신호는 약하나 보수적 손절가(SL) 준수 필수")

    if stance == "BULLISH":
        stance_text = f"상승 확률 {up_pct:.1f}% (보수적 진입 임계치 58% 이상)로 상승 우세"
    elif stance == "BEARISH":
        stance_text = f"하락 확률 {down_pct:.1f}% (보수적 진입 임계치 58% 이상)로 하락 우세"
    else:
        stance_text = (
            f"상승 {up_pct:.1f}% vs 하락 {down_pct:.1f}%로 보수적 관망 구간(42%~58% 중립)입니다. "
            "확실한 우위가 확보될 때까지 성급한 진입을 자제하는 편이 안전합니다"
        )

    summary = (
        f"[보수적 AI 판정] {symbol}({timeframe}) 과거 {analyzed_candles:,}개 캔들을 시간순 분석한 결과 {stance_text}. "
        f"(유사 패턴 적중률 {pattern_res['pattern_hit_rate']:.1f}%, 비누설 검증 정확도 {val_accuracy:.1f}%)"
    )

    agree_text = "세부 모델 간 방향 의견 불일치로 추가 보수화(shrink=0.55)" if models_disagree else (
        f"모델 과신 억제를 위한 중립 수축(shrink={shrink:.2f}, 최종 범위 20%~80%) 적용"
    )
    if cloud_lgbm_up_pct is not None:
        model_reasoning = (
            f"코사인 유사도 패턴(상승 {p_up_pct:.1f}%, 40%) + "
            f"실시간 {analyzed_candles:,}봉 LightGBM(상승 {local_lgbm_up_pct:.1f}%, 35%) + "
            f"클라우드 다중 코인 LightGBM(상승 {cloud_lgbm_up_pct:.1f}%, 25%) 원시 앙상블 후, "
            f"{agree_text}하여 최종 상승 {up_pct:.1f}% / 하락 {down_pct:.1f}%로 보정했습니다. (58% 이상일 때만 우세 판정)"
        )
    else:
        model_reasoning = (
            f"코사인 유사도 패턴(상승 {p_up_pct:.1f}%, 45%)과 "
            f"실시간 {analyzed_candles:,}봉 LightGBM(상승 {local_lgbm_up_pct:.1f}%, 55%) 원시 앙상블 후, "
            f"{agree_text}하여 최종 상승 {up_pct:.1f}% / 하락 {down_pct:.1f}%로 보정했습니다. (58% 이상일 때만 우세 판정)"
        )

    return {
        "summary": summary,
        "bullish_factors": bullish_factors[:5],
        "bearish_factors": bearish_factors[:5],
        "model_reasoning": model_reasoning,
        "historical_match": _cycle_text(cycle_context),
    }


def predict_direction(
    df: pd.DataFrame,
    horizon: int = 6,
    cloud_model_bundle: Dict[str, Any] | None = None,
    symbol: str = "BTC/USDT",
    timeframe: str = "15m",
    indicators_summary: Optional[Dict[str, Any]] = None,
    futures_info: Optional[Dict[str, Any]] = None,
    market_type: str = "spot",
    tf_seconds: int = 900,
    cycle_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    feats = build_feature_frame(df, tf_seconds)
    local_up_prob, val_accuracy = fit_local_model(
        df, horizon, (market_type, symbol, timeframe), tf_seconds
    )

    cloud_up_prob = None
    cloud_used = False
    if cloud_model_bundle is not None and cloud_model_bundle.get("model") is not None:
        try:
            model = cloud_model_bundle["model"]
            cols = cloud_model_bundle.get("feature_columns", FEATURE_COLUMNS)
            latest_cloud_X = feats.iloc[[-1]][cols]
            cloud_up_prob = float(model.predict_proba(latest_cloud_X)[0][1])
            cloud_used = True
        except Exception:
            cloud_used = False
            cloud_up_prob = None

    pattern_res = _pattern_similarity_search(df, window=16, horizon=horizon, top_k=30)
    pattern_prob = pattern_res["pattern_up_prob"]

    if cloud_used and cloud_up_prob is not None:
        raw_combined = 0.40 * pattern_prob + 0.35 * local_up_prob + 0.25 * cloud_up_prob
        sub_probs = [pattern_prob, local_up_prob, cloud_up_prob]
    else:
        raw_combined = 0.45 * pattern_prob + 0.55 * local_up_prob
        sub_probs = [pattern_prob, local_up_prob]

    # Conservative Calibration / Shrinkage toward neutral 0.50
    has_bull = any(p > 0.52 for p in sub_probs)
    has_bear = any(p < 0.48 for p in sub_probs)
    models_disagree = has_bull and has_bear

    shrink = 0.55 if (val_accuracy < 55.0 or models_disagree) else 0.70
    calibrated_up = 0.5 + (raw_combined - 0.5) * shrink
    calibrated_up = float(np.clip(calibrated_up, 0.20, 0.80))

    up_pct = round(calibrated_up * 100.0, 1)
    down_pct = round(100.0 - up_pct, 1)

    if up_pct >= 58.0:
        stance = "BULLISH"
    elif up_pct <= 42.0:
        stance = "BEARISH"
    else:
        stance = "NEUTRAL"

    analyzed_candles = int(len(df))
    start_ts = int(df["timestamp"].iloc[0]) if len(df) > 0 else 0
    end_ts = int(df["timestamp"].iloc[-1]) if len(df) > 0 else 0
    period_start = datetime.fromtimestamp(start_ts, tz=timezone.utc).isoformat()
    period_end = datetime.fromtimestamp(end_ts, tz=timezone.utc).isoformat()

    local_lgbm_up_pct = round(local_up_prob * 100.0, 1)
    cloud_lgbm_up_pct = round(cloud_up_prob * 100.0, 1) if cloud_up_prob is not None else None

    explanation = _build_explanation(
        symbol=symbol,
        timeframe=timeframe,
        analyzed_candles=analyzed_candles,
        up_pct=up_pct,
        down_pct=down_pct,
        stance=stance,
        shrink=shrink,
        models_disagree=models_disagree,
        pattern_res=pattern_res,
        local_lgbm_up_pct=local_lgbm_up_pct,
        cloud_lgbm_up_pct=cloud_lgbm_up_pct,
        val_accuracy=val_accuracy,
        indicators_summary=indicators_summary,
        futures_info=futures_info,
        cycle_context=cycle_context,
    )

    return {
        "up_probability": up_pct,
        "down_probability": down_pct,
        "stance": stance,
        "conservative_mode": True,
        "pattern_hit_rate": pattern_res["pattern_hit_rate"],
        "pattern_avg_return_pct": pattern_res["pattern_avg_return_pct"],
        "matched_patterns": pattern_res["matched_count"],
        "recent_val_accuracy": val_accuracy,
        "cloud_model_used": cloud_used,
        "analyzed_candles": analyzed_candles,
        "analysis_period_start": period_start,
        "analysis_period_end": period_end,
        "model_breakdown": {
            "pattern_up_pct": round(pattern_prob * 100.0, 1),
            "local_lgbm_up_pct": local_lgbm_up_pct,
            "cloud_lgbm_up_pct": cloud_lgbm_up_pct,
        },
        "explanation": explanation,
    }
