from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from services.btc_events import find_events_near
from services.candle_store import load_full_daily
from services.indicators import compute_indicators
from services.predictor import _pattern_similarity_search, fit_local_model

TTL_SECONDS = 1800
WINDOW = 16
HORIZON = 5

_lock = threading.Lock()
_state: Dict[str, Any] = {"value": None, "at": 0.0, "running": False}


def _date(ts: int) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")


def compute_cycle_context() -> Dict[str, Any]:
    """BTC 2011~현재 전체 일봉 사이클을 학습하고, 현재와 닮은 과거 구간과 이벤트를 찾는다."""
    daily, _ = load_full_daily("BTC/USDT", "spot", "BTC/USDT")
    df, _ = compute_indicators(daily)
    up_prob, val_acc = fit_local_model(df, HORIZON, ("cycle", "BTC/USDT", "1d"), 86400)
    pattern = _pattern_similarity_search(df, window=WINDOW, horizon=HORIZON, top_k=30)

    periods = []
    for p in pattern["periods"]:
        events = find_events_near(p["start"], p["end"])
        # 구간 안에 이벤트가 여럿이면 가장 큰 변동을 대표로 사용
        event = max(events, key=lambda e: abs(e["price_impact_pct"])) if events else None
        periods.append(
            {
                "start": _date(p["start"]),
                "end": _date(p["end"]),
                "similarity": p["similarity"],
                "forward_return_pct": p["forward_return_pct"],
                "event": event,
            }
        )
    with_event = [p for p in periods if p["event"]]
    return {
        "sample_count": len(df),
        "period_start": _date(int(df["timestamp"].iloc[0])),
        "period_end": _date(int(df["timestamp"].iloc[-1])),
        "up_pct": round(up_prob * 100.0, 1),
        "val_accuracy": val_acc,
        "horizon_days": HORIZON,
        "similar_periods": periods[:5],
        "event_match": with_event[0] if with_event else None,
    }


def _refresh() -> None:
    try:
        value = compute_cycle_context()
        with _lock:
            _state["value"] = value
    except Exception as exc:
        print(f"[cycle] refresh failed: {exc}", flush=True)
    finally:
        with _lock:
            _state["at"] = time.time()  # 실패해도 TTL 동안 재시도를 쉬어 API를 두드리지 않는다
            _state["running"] = False


def get_cycle_context() -> Optional[Dict[str, Any]]:
    """캐시된 사이클 분석을 즉시 반환하고, 만료됐으면 백그라운드에서 갱신한다."""
    with _lock:
        if not _state["running"] and time.time() - _state["at"] > TTL_SECONDS:
            _state["running"] = True
            threading.Thread(target=_refresh, daemon=True).start()
        return _state["value"]
