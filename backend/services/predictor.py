from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.metrics import accuracy_score
from sklearn.metrics.pairwise import cosine_similarity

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
]


def build_feature_frame(df: pd.DataFrame) -> pd.DataFrame:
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
        fwd = (close[end_idx + horizon] - close[end_idx - 1]) / max(close[end_idx - 1], 1e-8)
        forward_returns.append(float(fwd))

    # Current latest window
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

    return {
        "pattern_up_prob": round(weighted_up_prob, 4),
        "pattern_hit_rate": round(hit_rate, 1),
        "pattern_up_count": up_count,
        "pattern_avg_return_pct": round(avg_ret_pct, 3),
        "matched_count": actual_k,
    }


def _build_explanation(
    symbol: str,
    timeframe: str,
    analyzed_candles: int,
    up_pct: float,
    down_pct: float,
    pattern_res: Dict[str, Any],
    local_lgbm_up_pct: float,
    cloud_lgbm_up_pct: Optional[float],
    val_accuracy: float,
    indicators_summary: Optional[Dict[str, Any]],
    futures_info: Optional[Dict[str, Any]],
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
                f"유사 패턴 {p_cnt}구간 중 상승 비율 {p_up_pct:.1f}%로 횡보·방향 탐색"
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
            bearish_factors.append(f"RSI(14)가 {rsi:.1f} 과매수 경계 구간으로 단기 차익 매물 부담")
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
            if up_pct >= 50.0:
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
        bullish_factors.append("뚜렷한 단기 상승 촉매가 제한적이어서 지지선 확인 후 대응 권장")
    if not bearish_factors:
        bearish_factors.append("단기 과열 신호는 약하나 손절가(SL) 준수를 통한 리스크 관리 필요")

    if up_pct >= 55.0:
        stance = f"상승 확률 {up_pct:.1f}%로 상승 우세"
    elif down_pct >= 55.0:
        stance = f"하락 확률 {down_pct:.1f}%로 하락 우세"
    else:
        stance = f"상승 {up_pct:.1f}% vs 하락 {down_pct:.1f}%의 방향 탐색(혼조) 구간"

    summary = (
        f"현재 {symbol}({timeframe})은 과거 {analyzed_candles:,}개 캔들 전체 구간을 시간순으로 학습한 결과 {stance}입니다. "
        f"과거 유사 패턴 {p_cnt}개 구간 적중률은 {pattern_res['pattern_hit_rate']:.1f}%이며, "
        f"최근 구간 비누설(shuffle=False) 검증 정확도는 {val_accuracy:.1f}%입니다."
    )

    if cloud_lgbm_up_pct is not None:
        model_reasoning = (
            f"코사인 유사도 패턴 검색(상승 {p_up_pct:.1f}%, 비중 40%) + "
            f"현재 종목 과거 {analyzed_candles:,}봉 실시간 시간순 LightGBM(상승 {local_lgbm_up_pct:.1f}%, 비중 35%) + "
            f"클라우드 다중 코인 학습 LightGBM(상승 {cloud_lgbm_up_pct:.1f}%, 비중 25%)을 앙상블해 "
            f"최종 상승 확률 {up_pct:.1f}%를 산출했습니다."
        )
    else:
        model_reasoning = (
            f"코사인 유사도 패턴 검색(상승 {p_up_pct:.1f}%, 비중 45%)과 "
            f"현재 종목 과거 {analyzed_candles:,}봉 실시간 시간순 LightGBM(상승 {local_lgbm_up_pct:.1f}%, 비중 55%)을 결합해 "
            f"최종 상승 확률 {up_pct:.1f}%를 산출했습니다."
        )

    return {
        "summary": summary,
        "bullish_factors": bullish_factors[:5],
        "bearish_factors": bearish_factors[:5],
        "model_reasoning": model_reasoning,
    }


def predict_direction(
    df: pd.DataFrame,
    horizon: int = 6,
    cloud_model_bundle: Dict[str, Any] | None = None,
    symbol: str = "BTC/USDT",
    timeframe: str = "15m",
    indicators_summary: Optional[Dict[str, Any]] = None,
    futures_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    feats = build_feature_frame(df)
    close = df["close"].astype(float)

    # Target: price goes up after `horizon` candles
    future_close = close.shift(-horizon)
    target = (future_close > close).astype(int)

    # Valid rows with known future target (drop initial warmup 30 rows and last `horizon` rows)
    valid_mask = (df.index >= 30) & future_close.notna()
    X_all = feats.loc[valid_mask, FEATURE_COLUMNS]
    y_all = target.loc[valid_mask]

    local_up_prob = 0.5
    val_accuracy = 52.0

    if len(X_all) >= 80:
        # Strictly chronological split (shuffle=False) with purge gap of `horizon` candles
        split_idx = int(len(X_all) * 0.8)
        train_end = max(30, split_idx - horizon)
        X_train = X_all.iloc[:train_end]
        y_train = y_all.iloc[:train_end]
        X_val = X_all.iloc[split_idx:]
        y_val = y_all.iloc[split_idx:]

        if y_train.nunique() >= 2 and len(X_val) >= 15:
            clf = LGBMClassifier(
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
            clf.fit(X_train, y_train)
            val_preds = clf.predict(X_val)
            val_accuracy = round(float(accuracy_score(y_val, val_preds) * 100.0), 1)

            # Refit on all labeled historical candles up to len - horizon for live inference
            full_clf = LGBMClassifier(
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
            if y_all.nunique() >= 2:
                full_clf.fit(X_all, y_all)
                latest_X = feats.iloc[[-1]][FEATURE_COLUMNS]
                local_up_prob = float(full_clf.predict_proba(latest_X)[0][1])

    # Cloud pre-trained LightGBM model inference (if available)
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

    # Cosine similarity top-30 historical pattern search across all collected candles
    pattern_res = _pattern_similarity_search(df, window=16, horizon=horizon, top_k=30)
    pattern_prob = pattern_res["pattern_up_prob"]

    if cloud_used and cloud_up_prob is not None:
        combined_up = 0.40 * pattern_prob + 0.35 * local_up_prob + 0.25 * cloud_up_prob
    else:
        combined_up = 0.45 * pattern_prob + 0.55 * local_up_prob

    combined_up = float(np.clip(combined_up, 0.05, 0.95))
    up_pct = round(combined_up * 100.0, 1)
    down_pct = round(100.0 - up_pct, 1)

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
        pattern_res=pattern_res,
        local_lgbm_up_pct=local_lgbm_up_pct,
        cloud_lgbm_up_pct=cloud_lgbm_up_pct,
        val_accuracy=val_accuracy,
        indicators_summary=indicators_summary,
        futures_info=futures_info,
    )

    return {
        "up_probability": up_pct,
        "down_probability": down_pct,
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
