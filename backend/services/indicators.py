from __future__ import annotations

from typing import Any, Dict

import numpy as np
import pandas as pd

try:
    import pandas_ta_classic as ta  # type: ignore
except ImportError:  # pragma: no cover
    ta = None


def _ema(series: pd.Series, length: int) -> pd.Series:
    if ta is not None:
        res = ta.ema(series, length=length)
        if res is not None:
            return res
    return series.ewm(span=length, adjust=False).mean()


def _rsi(series: pd.Series, length: int = 14) -> pd.Series:
    if ta is not None:
        res = ta.rsi(series, length=length)
        if res is not None:
            return res
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / length, min_periods=length, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1.0 / length, min_periods=length, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    return 100.0 - (100.0 / (1.0 + rs))


def _macd(series: pd.Series) -> tuple[pd.Series, pd.Series, pd.Series]:
    if ta is not None:
        res = ta.macd(series, fast=12, slow=26, signal=9)
        if res is not None and res.shape[1] >= 3:
            return res.iloc[:, 0], res.iloc[:, 2], res.iloc[:, 1]
    ema12 = series.ewm(span=12, adjust=False).mean()
    ema26 = series.ewm(span=26, adjust=False).mean()
    macd_line = ema12 - ema26
    signal_line = macd_line.ewm(span=9, adjust=False).mean()
    hist = macd_line - signal_line
    return macd_line, signal_line, hist


def _bbands(series: pd.Series, length: int = 20, std: float = 2.0) -> tuple[pd.Series, pd.Series, pd.Series]:
    if ta is not None:
        res = ta.bbands(series, length=length, std=std)
        if res is not None and res.shape[1] >= 3:
            return res.iloc[:, 0], res.iloc[:, 1], res.iloc[:, 2]
    mid = series.rolling(length).mean()
    sd = series.rolling(length).std(ddof=0)
    lower = mid - std * sd
    upper = mid + std * sd
    return lower, mid, upper


def _atr(high: pd.Series, low: pd.Series, close: pd.Series, length: int = 14) -> pd.Series:
    if ta is not None:
        res = ta.atr(high, low, close, length=length)
        if res is not None:
            return res
    prev_close = close.shift(1)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1.0 / length, min_periods=length, adjust=False).mean()


def compute_indicators(df: pd.DataFrame) -> tuple[pd.DataFrame, Dict[str, Any]]:
    out = df.copy()
    close = out["close"].astype(float)
    high = out["high"].astype(float)
    low = out["low"].astype(float)
    volume = out["volume"].astype(float)

    out["ema20"] = _ema(close, 20)
    out["ema50"] = _ema(close, 50)
    out["ema200"] = _ema(close, 200)
    out["rsi"] = _rsi(close, 14)

    macd_line, signal_line, hist = _macd(close)
    out["macd"] = macd_line
    out["macd_signal"] = signal_line
    out["macd_hist"] = hist

    bb_lower, bb_mid, bb_upper = _bbands(close, 20, 2.0)
    out["bb_lower"] = bb_lower
    out["bb_middle"] = bb_mid
    out["bb_upper"] = bb_upper
    band_range = (bb_upper - bb_lower).replace(0.0, np.nan)
    out["bb_pct"] = (close - bb_lower) / band_range
    out["bb_width"] = band_range / bb_mid.replace(0.0, np.nan)

    out["atr"] = _atr(high, low, close, 14)
    out["vol_sma20"] = volume.rolling(20).mean()
    out["vol_ratio"] = volume / out["vol_sma20"].replace(0.0, np.nan)

    latest = out.iloc[-1]
    rsi_val = float(latest["rsi"]) if pd.notna(latest["rsi"]) else 50.0
    macd_val = float(latest["macd"]) if pd.notna(latest["macd"]) else 0.0
    macd_sig = float(latest["macd_signal"]) if pd.notna(latest["macd_signal"]) else 0.0
    macd_hist_val = float(latest["macd_hist"]) if pd.notna(latest["macd_hist"]) else 0.0
    bb_pct_val = float(latest["bb_pct"]) if pd.notna(latest["bb_pct"]) else 0.5
    ema20_val = float(latest["ema20"]) if pd.notna(latest["ema20"]) else float(latest["close"])
    ema50_val = float(latest["ema50"]) if pd.notna(latest["ema50"]) else float(latest["close"])
    ema200_val = float(latest["ema200"]) if pd.notna(latest["ema200"]) else float(latest["close"])
    atr_val = float(latest["atr"]) if pd.notna(latest["atr"]) else float(latest["close"]) * 0.01

    if rsi_val >= 70:
        rsi_status = "과매수"
    elif rsi_val <= 30:
        rsi_status = "과매도"
    else:
        rsi_status = "중립"

    if macd_val > macd_sig and macd_hist_val > 0:
        macd_status = "상승 우위 (골든크로스)"
    elif macd_val < macd_sig and macd_hist_val < 0:
        macd_status = "하락 우위 (데드크로스)"
    else:
        macd_status = "전환 탐색"

    if bb_pct_val >= 0.85:
        bb_status = "상단 밴드 근접/돌파"
    elif bb_pct_val <= 0.15:
        bb_status = "하단 밴드 근접/이탈"
    else:
        bb_status = "밴드 중단권"

    if ema20_val > ema50_val > ema200_val:
        ema_trend = "강한 상승 정배열"
    elif ema20_val < ema50_val < ema200_val:
        ema_trend = "강한 하락 역배열"
    elif ema20_val > ema50_val:
        ema_trend = "단기 상승 전환"
    else:
        ema_trend = "단기 하락 압력"

    summary = {
        "price": float(latest["close"]),
        "ema20": ema20_val,
        "ema50": ema50_val,
        "ema200": ema200_val,
        "ema_trend": ema_trend,
        "rsi": round(rsi_val, 2),
        "rsi_status": rsi_status,
        "macd": round(macd_val, 6),
        "macd_signal": round(macd_sig, 6),
        "macd_hist": round(macd_hist_val, 6),
        "macd_status": macd_status,
        "bb_upper": float(latest["bb_upper"]) if pd.notna(latest["bb_upper"]) else float(latest["close"]) * 1.02,
        "bb_middle": float(latest["bb_middle"]) if pd.notna(latest["bb_middle"]) else float(latest["close"]),
        "bb_lower": float(latest["bb_lower"]) if pd.notna(latest["bb_lower"]) else float(latest["close"]) * 0.98,
        "bb_pct": round(bb_pct_val * 100.0, 1),
        "bb_status": bb_status,
        "atr": atr_val,
        "vol_ratio": round(float(latest["vol_ratio"]) if pd.notna(latest["vol_ratio"]) else 1.0, 2),
    }

    return out, summary
