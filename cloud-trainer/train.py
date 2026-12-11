from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

import joblib
import numpy as np
import pandas as pd
from lightgbm import LGBMClassifier
from sklearn.metrics import accuracy_score

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

# 앱과 같은 지표·피처·캔들 캐시 코드를 사용해 학습/추론 피처가 어긋나지 않게 한다
sys.path.insert(0, str(BASE_DIR.parent / "backend"))

from services.candle_store import (  # noqa: E402
    TIMEFRAME_SECONDS,
    candle_store,
    get_exchange,
    load_full_daily,
)
from services.indicators import compute_indicators  # noqa: E402
from services.predictor import FEATURE_COLUMNS, build_feature_frame  # noqa: E402

TRAIN_SYMBOLS = ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT", "XRP/USDT"]
TIMEFRAMES = ["15m", "1h", "4h", "1d"]
TARGET_CANDLES = 2500
HORIZON = 6
VAL_RATIO = 0.2


def _load_candles(symbol: str, timeframe: str) -> pd.DataFrame:
    """일봉은 상장일(BTC는 2011년)부터 전체 사이클, 나머지는 최근 구간."""
    if timeframe == "1d":
        df, notice = load_full_daily(symbol, "spot", symbol)
        if notice:
            raise RuntimeError(notice)
    else:
        series = ("spot", symbol, timeframe)
        candle_store.sync(get_exchange("spot"), symbol, series, limit=TARGET_CANDLES)
        df = candle_store.read(series, limit=TARGET_CANDLES)
    return df.iloc[:-1].reset_index(drop=True)  # 아직 마감되지 않은 마지막 봉 제외


def _build_dataset(df: pd.DataFrame, timeframe: str) -> pd.DataFrame:
    tf_sec = TIMEFRAME_SECONDS[timeframe]
    df_ind, _ = compute_indicators(df)
    dataset = build_feature_frame(df_ind, tf_sec)[FEATURE_COLUMNS]
    future_close = df["close"].shift(-HORIZON)
    dataset["target"] = (future_close > df["close"]).astype(np.int8)
    dataset["tf"] = timeframe
    dataset["ts"] = df["timestamp"]
    # 라벨이 확정되는 시각: 이 시각 이전의 정보만 학습에 쓸 수 있다
    dataset["label_ts"] = df["timestamp"] + (HORIZON + 1) * tf_sec
    return dataset[(df.index >= 40) & future_close.notna()]


def _new_model() -> LGBMClassifier:
    return LGBMClassifier(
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


def main() -> int:
    now_iso = datetime.now(timezone.utc).isoformat()
    logs: List[str] = [f"[{now_iso}] Starting Crypto AI training (full daily cycle history)..."]
    frames: List[pd.DataFrame] = []
    trained_symbols: List[str] = []
    candles_total = 0

    for sym in TRAIN_SYMBOLS:
        for tf in TIMEFRAMES:
            try:
                df = _load_candles(sym, tf)
                if len(df) < 120:
                    raise RuntimeError(f"Insufficient candles ({len(df)})")
            except Exception as exc:
                # 합성 데이터로 대체하면 정확도가 부풀려지므로 건너뛴다
                logs.append(f"  SKIP {sym} ({tf}): {exc}")
                continue
            start = datetime.fromtimestamp(int(df["timestamp"].iloc[0]), tz=timezone.utc).date()
            logs.append(f"  Loaded {len(df)} candles for {sym} ({tf}) since {start}")
            candles_total += len(df)
            frames.append(_build_dataset(df, tf))
            if sym not in trained_symbols:
                trained_symbols.append(sym)

    if not frames:
        logs.append("ERROR: No training data collected. Existing model kept.")
        (MODELS_DIR / "train_log.txt").write_text("\n".join(logs) + "\n", encoding="utf-8")
        print("\n".join(logs))
        return 1

    data = pd.concat(frames, ignore_index=True).sort_values("ts", ignore_index=True)

    # 타임프레임별 시간순 검증: 검증 시작 시각 이전에 라벨까지 확정된 행(모든 코인·타임프레임)만 학습
    tf_accuracy: Dict[str, float] = {}
    correct = total = 0
    for tf in TIMEFRAMES:
        rows = data[data["tf"] == tf]
        if rows.empty:
            continue
        cutoff = int(rows["ts"].quantile(1 - VAL_RATIO))
        train = data[data["label_ts"] <= cutoff]
        val = rows[rows["ts"] >= cutoff]
        if train["target"].nunique() < 2 or val.empty:
            continue
        model = _new_model().fit(train[FEATURE_COLUMNS], train["target"])
        preds = model.predict(val[FEATURE_COLUMNS])
        tf_accuracy[tf] = round(float(accuracy_score(val["target"], preds) * 100.0), 2)
        correct += int((preds == val["target"]).sum())
        total += len(val)
    val_acc = round(100.0 * correct / total, 2) if total else None

    final_clf = _new_model().fit(data[FEATURE_COLUMNS], data["target"])

    model_version = datetime.now(timezone.utc).strftime("v%Y.%m.%d.%H%M")
    bundle: Dict[str, object] = {
        "model": final_clf,
        "feature_columns": FEATURE_COLUMNS,
        "version": model_version,
        "horizon": HORIZON,
    }
    model_path = MODELS_DIR / "lgbm_crypto_model.joblib"
    joblib.dump(bundle, model_path, compress=("zlib", 6))
    model_size_kb = round(model_path.stat().st_size / 1024.0, 2)

    history_start = datetime.fromtimestamp(int(data["ts"].iloc[0]), tz=timezone.utc).date().isoformat()
    meta = {
        "model_version": model_version,
        "last_trained_at": now_iso,
        "trained_symbols": trained_symbols,
        "timeframes": TIMEFRAMES,
        "val_accuracy": val_acc,
        "val_accuracy_by_timeframe": tf_accuracy,
        "history_start": history_start,
        "sample_count": int(len(data)),
        "analyzed_candles_total": int(candles_total),
        "model_size_kb": model_size_kb,
        "data_source": "binance+bitstamp",
    }
    (MODELS_DIR / "model_meta.json").write_text(
        json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    logs.append(
        f"Training complete: version={model_version}, history_start={history_start}, "
        f"samples={len(data)}, val_accuracy={val_acc}% {tf_accuracy}, model_size_kb={model_size_kb}KB"
    )
    (MODELS_DIR / "train_log.txt").write_text("\n".join(logs) + "\n", encoding="utf-8")
    print("\n".join(logs))
    return 0


if __name__ == "__main__":
    sys.exit(main())
