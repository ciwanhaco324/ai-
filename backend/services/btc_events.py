from __future__ import annotations

import json
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Dict, List

import numpy as np
import pandas as pd

from config import BTC_EVENTS_PATH

DAY = 86400
EVENT_WINDOW_DAYS = 3


@lru_cache(maxsize=1)
def load_events() -> List[Dict[str, Any]]:
    """btc_events.json을 읽어 UTC 자정 timestamp를 붙인다. 파일이 없거나 깨져도 앱은 동작한다.

    price_impact_pct = 전일 종가 대비 7일 내 최저가(crash) / 최고가(surge) 변동률.
    """
    try:
        events = json.loads(BTC_EVENTS_PATH.read_text(encoding="utf-8"))
        for e in events:
            e["time"] = int(
                datetime.strptime(e["date"], "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
            )
        return sorted(events, key=lambda e: e["time"])
    except Exception:
        return []


def causal_event_flag(timestamps: pd.Series, tf_seconds: int) -> np.ndarray:
    """ML 피처용 이벤트 플래그 (이벤트 당일 ~ +3일).

    사전 3일(-3d)은 '곧 사건이 터진다'는 미래 정보라 학습 피처에 넣으면 누설이 된다.
    이벤트 날짜의 하루가 끝난 뒤 마감하는 캔들부터 켜지므로 실시간에서도 알 수 있는 값만 쓴다.
    전후 ±3일 전체 구간은 find_events_near()에서 유사 구간 매칭에 사용한다.
    """
    ts = timestamps.to_numpy(dtype=np.int64)
    close_ts = ts + tf_seconds
    flag = np.zeros(len(ts), dtype=np.float32)
    for e in load_events():
        t = e["time"]
        flag[(close_ts >= t + DAY) & (ts < t + (EVENT_WINDOW_DAYS + 1) * DAY)] = 1.0
    return flag


def find_events_near(start_ts: int, end_ts: int) -> List[Dict[str, Any]]:
    """[start, end] 구간의 앞뒤 3일 안에 있는 이벤트를 찾는다."""
    pad = EVENT_WINDOW_DAYS * DAY
    return [e for e in load_events() if start_ts - pad <= e["time"] <= end_ts + pad]
