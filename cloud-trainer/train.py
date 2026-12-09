from __future__ import annotations

import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

import ccxt
import joblib
import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.metrics import accuracy_score

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

TRAIN_SYMBOLS = ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT", "XRP/USDT"]
TIMEFRAMES = ["15m", "1h", "4h", "1d"]
TARGET_CANDLES = 2500

TIMEFRAME_SECONDS = {
    "15m": 900,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
}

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


def _compute_features(df: pd.DataFrame) -> pd.DataFrame:
    close = df["close"].astype(float)
    open_ = df["open"].astype(float)
    high = df["high"].astype(float)
    low = df["low"].astype(float)
    volume = df["volume"].astype(float)

    ema20 = close.ewm(span=20, adjust=False).mean()
    ema50 = close.ewm(span=50, adjust=False).mean()
    ema200 = close.ewm(span=200, adjust=False).mean()

    delta = close.diff()
    gain = delta.clip(lower=0.0).ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    loss = (-delta).clip(lower=0.0).ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    rs = gain / loss.replace(0.0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))

    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    macd_sig = macd.ewm(span=9, adjust=False).mean()
    macd_hist = macd - macd_sig

    bb_mid = close.rolling(20).mean()
    bb_std = close.rolling(20).std(ddof=0)
    bb_upper = bb_mid + 2.0 * bb_std
    bb_lower = bb_mid - 2.0 * bb_std
    bb_range = (bb_upper - bb_lower).replace(0.0, np.nan)
    bb_pct = (close - bb_lower) / bb_range
    bb_width = bb_range / bb_mid.replace(0.0, np.nan)

    prev_close = close.shift(1)
    tr = pd.concat(
        [high - low, (high - prev_close).abs(), (low - prev_close).abs()],
        axis=1,
    ).max(axis=1)
    atr = tr.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
    vol_sma = volume.rolling(20).mean()
    vol_ratio = (volume / vol_sma.replace(0.0, np.nan)).clip(0.0, 5.0)

    candle_range = (high - low).replace(0.0, np.nan)

    feats = pd.DataFrame(index=df.index)
    feats["ret_1"] = close.pct_change(1)
    feats["ret_3"] = close.pct_change(3)
    feats["ret_6"] = close.pct_change(6)
    feats["ret_12"] = close.pct_change(12)
    feats["ema20_diff"] = (close - ema20) / ema20.replace(0.0, np.nan)
    feats["ema50_diff"] = (close - ema50) / ema50.replace(0.0, np.nan)
    feats["ema200_diff"] = (close - ema200) / ema200.replace(0.0, np.nan)
    feats["rsi_norm"] = (rsi - 50.0) / 50.0
    feats["macd_hist_norm"] = macd_hist / close.replace(0.0, np.nan)
    feats["bb_pct"] = bb_pct
    feats["bb_width"] = bb_width
    feats["atr_pct"] = atr / close.replace(0.0, np.nan)
    feats["vol_ratio"] = vol_ratio
    feats["body_pct"] = (close - open_) / candle_range
    feats["upper_wick_pct"] = (high - np.maximum(open_, close)) / candle_range
    feats["lower_wick_pct"] = (np.minimum(open_, close) - low) / candle_range

    return feats.replace([np.inf, -np.inf], np.nan).fillna(0.0).astype(np.float32)


def _fetch_paginated_ohlcv(
    exchange: ccxt.Exchange,
    symbol: str,
    timeframe: str,
    target_candles: int = TARGET_CANDLES,
) -> pd.DataFrame:
    tf_ms = TIMEFRAME_SECONDS[timeframe] * 1000
    now_ms = int(time.time() * 1000)
    cursor = now_ms - (target_candles + 5) * tf_ms

    collected: List[List[float]] = []
    seen_ts = set()
    max_pages = max(3, (target_candles // 1000) + 2)

    for _ in range(max_pages):
        batch = exchange.fetch_ohlcv(symbol, timeframe=timeframe, since=cursor, limit=1000)
        if not batch:
            break
        added = 0
        for row in batch:
            ts = int(row[0])
            if ts not in seen_ts:
                seen_ts.add(ts)
                collected.append(row)
                added += 1
        last_ts = int(batch[-1][0])
        if len(batch) < 1000 or added == 0 or last_ts >= now_ms - tf_ms:
            break
        cursor = last_ts + tf_ms
        if len(collected) >= target_candles:
            break

    collected.sort(key=lambda r: r[0])
    if len(collected) > target_candles:
        collected = collected[-target_candles:]
    return pd.DataFrame(
        collected,
        columns=["timestamp", "open", "high", "low", "close", "volume"],
    )


def _fallback_ohlcv(symbol: str, timeframe: str, limit: int = TARGET_CANDLES) -> pd.DataFrame:
    seed = sum(ord(c) for c in f"{symbol}:{timeframe}") * 97
    rng = np.random.default_rng(seed)
    t = np.linspace(0, 14 * math.pi, limit)
    drift = np.sin(t) * 0.005 + rng.normal(0.0, 0.007, size=limit)
    closes = np.cumprod(1.0 + drift) * 100.0
    opens = np.roll(closes, 1)
    opens[0] = closes[0]
    spread = np.abs(rng.normal(0.0, 0.004, size=limit)) * closes
    highs = np.maximum(opens, closes) + spread
    lows = np.maximum(np.minimum(opens, closes) - spread, 1e-6)
    volumes = np.maximum(rng.normal(1000.0, 300.0, size=limit), 50.0)
    return pd.DataFrame(
        {
            "timestamp": np.arange(limit),
            "open": opens,
            "high": highs,
            "low": lows,
            "close": closes,
            "volume": volumes,
        }
    )


def main() -> int:
    logs: List[str] = []
    now_iso = datetime.now(timezone.utc).isoformat()
    logs.append(f"[{now_iso}] Starting Crypto AI cloud training pipeline (target={TARGET_CANDLES}/tf)...")

    exchange = ccxt.binance({"enableRateLimit": True, "timeout": 8000})
    train_frames: List[pd.DataFrame] = []
    val_frames: List[pd.DataFrame] = []
    data_source = "binance_live"
    trained_symbols: List[str] = []
    analyzed_candles_total = 0
    horizon = 6

    for sym in TRAIN_SYMBOLS:
        sym_loaded = False
        for tf in TIMEFRAMES:
            try:
                df = _fetch_paginated_ohlcv(exchange, sym, tf, target_candles=TARGET_CANDLES)
                if len(df) < 120:
                    raise RuntimeError(f"Insufficient candles ({len(df)})")
                logs.append(f"  Fetched {len(df)} candles for {sym} ({tf}) from Binance")
            except Exception as exc:
                data_source = "demo_fallback"
                df = _fallback_ohlcv(sym, tf, limit=TARGET_CANDLES)
                logs.append(f"  Binance fetch unavailable for {sym} ({tf}): {exc} -> synthetic fallback ({len(df)})")

            analyzed_candles_total += len(df)
            feats = _compute_features(df)
            future_close = df["close"].astype(float).shift(-horizon)
            target = (future_close > df["close"].astype(float)).astype(np.int8)

            valid_idx = (df.index >= 40) & future_close.notna()
            dataset = feats.loc[valid_idx, FEATURE_COLUMNS].copy()
            dataset["target"] = target.loc[valid_idx].values

            # Strictly chronological split (Walk-Forward / no data leakage)
            split_idx = int(len(dataset) * 0.8)
            train_end = max(30, split_idx - horizon)
            train_frames.append(dataset.iloc[:train_end])
            val_frames.append(dataset.iloc[split_idx:])
            sym_loaded = True

        if sym_loaded:
            trained_symbols.append(sym)

    if not train_frames or not val_frames:
        logs.append("ERROR: No training data collected.")
        (MODELS_DIR / "train_log.txt").write_text("\n".join(logs), encoding="utf-8")
        return 1

    train_df = pd.concat(train_frames, ignore_index=True)
    val_df = pd.concat(val_frames, ignore_index=True)

    X_train = train_df[FEATURE_COLUMNS].astype(np.float32)
    y_train = train_df["target"]
    X_val = val_df[FEATURE_COLUMNS].astype(np.float32)
    y_val = val_df["target"]

    clf = LGBMClassifier(
        n_estimators=160,
        learning_rate=0.04,
        max_depth=5,
        num_leaves=23,
        min_child_samples=25,
        subsample=0.85,
        colsample_bytree=0.85,
        random_state=42,
        verbose=-1,
    )
    clf.fit(X_train, y_train)
    val_preds = clf.predict(X_val)
    val_acc = round(float(accuracy_score(y_val, val_preds) * 100.0), 2)

    # Final model trained on train + val chronologically
    full_df = pd.concat([train_df, val_df], ignore_index=True)
    final_clf = LGBMClassifier(
        n_estimators=160,
        learning_rate=0.04,
        max_depth=5,
        num_leaves=23,
        min_child_samples=25,
        subsample=0.85,
        colsample_bytree=0.85,
        random_state=42,
        verbose=-1,
    )
    final_clf.fit(full_df[FEATURE_COLUMNS].astype(np.float32), full_df["target"])

    model_version = datetime.now(timezone.utc).strftime("v%Y.%m.%d.%H%M")
    bundle: Dict[str, object] = {
        "model": final_clf,
        "feature_columns": FEATURE_COLUMNS,
        "version": model_version,
        "horizon": horizon,
    }
    model_path = MODELS_DIR / "lgbm_crypto_model.joblib"
    joblib.dump(bundle, model_path, compress=("zlib", 6))
    model_size_kb = round(model_path.stat().st_size / 1024.0, 2)

    meta = {
        "model_version": model_version,
        "last_trained_at": now_iso,
        "trained_symbols": trained_symbols,
        "timeframes": TIMEFRAMES,
        "val_accuracy": val_acc,
        "sample_count": int(len(full_df)),
        "analyzed_candles_total": int(analyzed_candles_total),
        "model_size_kb": model_size_kb,
        "data_source": data_source,
    }
    (MODELS_DIR / "model_meta.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    logs.append(
        f"Training complete: version={model_version}, candles={analyzed_candles_total}, samples={len(full_df)}, val_accuracy={val_acc}%, model_size_kb={model_size_kb}KB, source={data_source}"
    )
    (MODELS_DIR / "train_log.txt").write_text("\n".join(logs) + "\n", encoding="utf-8")
    print("\n".join(logs))
    return 0


if __name__ == "__main__":
    sys.exit(main())
