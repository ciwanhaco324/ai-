from __future__ import annotations

import os
import sqlite3
import threading
import time
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import ccxt
import pandas as pd

from config import CANDLES_DB_PATH

TIMEFRAME_SECONDS = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
    "1w": 604800,
}

COLUMNS = ["timestamp", "open", "high", "low", "close", "volume"]
BINANCE_START_MS = 1_483_228_800_000  # 2017-01-01, 바이낸스 상장 이전
BITSTAMP_START_MS = 1_313_366_400_000  # 2011-08-15, Bitstamp BTC/USD 최초 구간
BITSTAMP_END_MS = 1_504_224_000_000  # 2017-09-01, 바이낸스 시작일(2017-08-17) 이후까지 여유
PAGE_LIMIT = 1000
MAX_PAGES = 60
# 인트라데이 시리즈가 이보다 오래 비어 있으면 이어받지 않고 최근 구간만 다시 받는다
MAX_RESUME_GAP_CANDLES = 5000

Series = Tuple[str, str, str]  # (market, symbol, timeframe)


def create_exchange(market: str) -> ccxt.Exchange:
    options = {"enableRateLimit": True, "timeout": 10000}
    if market == "bitstamp":
        return ccxt.bitstamp(options)
    if market == "future":
        return ccxt.binanceusdm({**options, "options": {"defaultType": "future"}})
    spot = ccxt.binance({**options, "options": {"defaultType": "spot", "fetchMarkets": ["spot"]}})
    # 바이낸스 본 API가 차단된 지역(GitHub Actions 등)에서는 공개 시세 미러를 사용
    if os.getenv("BINANCE_PUBLIC_API"):
        spot.urls["api"]["public"] = os.environ["BINANCE_PUBLIC_API"]
    return spot


@lru_cache(maxsize=4)
def get_exchange(market: str) -> ccxt.Exchange:
    """마켓 메타데이터(load_markets)를 매번 다시 받지 않도록 재사용한다."""
    return create_exchange(market)


class CandleStore:
    """모든 캔들을 SQLite에 저장하고 마지막 타임스탬프 이후만 증분 갱신한다."""

    def __init__(self, path: Path = CANDLES_DB_PATH) -> None:
        self.path = path
        self._guard = threading.Lock()
        self._series_locks: Dict[Series, threading.Lock] = {}
        try:
            self._init_db()
        except sqlite3.OperationalError:
            raise  # 잠금·권한 문제는 손상이 아니므로 캐시를 건드리지 않는다
        except sqlite3.DatabaseError:
            # 손상된 캐시는 보존해 두고 새로 만든다 (시세는 다시 받을 수 있음)
            if path.exists():
                path.replace(path.with_suffix(".corrupt"))
            self._init_db()

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=10)

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                """CREATE TABLE IF NOT EXISTS candles (
                    market TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
                    ts INTEGER NOT NULL, open REAL, high REAL, low REAL, close REAL, volume REAL,
                    PRIMARY KEY (market, symbol, timeframe, ts)) WITHOUT ROWID"""
            )
            conn.execute(
                """CREATE TABLE IF NOT EXISTS series_meta (
                    market TEXT NOT NULL, symbol TEXT NOT NULL, timeframe TEXT NOT NULL,
                    complete INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (market, symbol, timeframe))"""
            )

    def _lock_for(self, series: Series) -> threading.Lock:
        with self._guard:
            return self._series_locks.setdefault(series, threading.Lock())

    def bounds(self, series: Series) -> Tuple[Optional[int], Optional[int]]:
        with closing(self._connect()) as conn:
            return conn.execute(
                "SELECT MIN(ts), MAX(ts) FROM candles WHERE market=? AND symbol=? AND timeframe=?",
                series,
            ).fetchone()

    def is_complete(self, series: Series) -> bool:
        with closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT complete FROM series_meta WHERE market=? AND symbol=? AND timeframe=?",
                series,
            ).fetchone()
        return bool(row and row[0])

    def read(self, series: Series, limit: Optional[int] = None) -> pd.DataFrame:
        sql = (
            "SELECT ts, open, high, low, close, volume FROM candles "
            "WHERE market=? AND symbol=? AND timeframe=? ORDER BY ts DESC"
        )
        params: List[Any] = list(series)
        if limit:
            sql += " LIMIT ?"
            params.append(limit)
        with closing(self._connect()) as conn:
            rows = conn.execute(sql, params).fetchall()
        rows.reverse()
        return pd.DataFrame(rows, columns=COLUMNS)

    def write(
        self,
        series: Series,
        rows: List[List[float]],
        complete: bool = False,
        reset: bool = False,
    ) -> None:
        """한 번의 트랜잭션으로 저장해 중간 실패로 구멍이 남지 않게 한다."""
        with closing(self._connect()) as conn, conn:
            if reset:
                conn.execute(
                    "DELETE FROM candles WHERE market=? AND symbol=? AND timeframe=?", series
                )
                conn.execute(
                    "DELETE FROM series_meta WHERE market=? AND symbol=? AND timeframe=?", series
                )
            conn.executemany(
                "INSERT OR REPLACE INTO candles VALUES (?,?,?,?,?,?,?,?,?)",
                [
                    (*series, int(r[0] // 1000), *(float(x or 0.0) for x in r[1:6]))
                    for r in rows
                    if r[4]
                ],
            )
            if complete:
                conn.execute("INSERT OR REPLACE INTO series_meta VALUES (?,?,?,1)", series)

    @staticmethod
    def _download(
        exchange: ccxt.Exchange,
        ccxt_symbol: str,
        timeframe: str,
        since_ms: int,
        end_ms: Optional[int] = None,
    ) -> List[List[float]]:
        tf_ms = TIMEFRAME_SECONDS[timeframe] * 1000
        now_ms = int(time.time() * 1000)
        stop_ms = min(end_ms or now_ms, now_ms)
        collected: Dict[int, List[float]] = {}
        cursor = since_ms
        for _ in range(MAX_PAGES):
            batch = exchange.fetch_ohlcv(
                ccxt_symbol, timeframe=timeframe, since=cursor, limit=PAGE_LIMIT
            )
            if not batch:
                break
            last_ts = int(batch[-1][0])
            for row in batch:
                collected[int(row[0])] = row
            if last_ts < cursor or last_ts + tf_ms > stop_ms:
                break
            cursor = last_ts + tf_ms
        return [collected[k] for k in sorted(collected)]

    def sync(
        self,
        exchange: ccxt.Exchange,
        ccxt_symbol: str,
        series: Series,
        limit: Optional[int] = None,
    ) -> None:
        """limit=None이면 상장일부터 전체, 아니면 최근 limit개 구간을 보장한다."""
        with self._lock_for(series):
            timeframe = series[2]
            tf_ms = TIMEFRAME_SECONDS[timeframe] * 1000
            now_ms = int(time.time() * 1000)
            first, last = self.bounds(series)
            complete = self.is_complete(series)
            full_start = BITSTAMP_START_MS if series[0] == "bitstamp" else BINANCE_START_MS

            stale = last is not None and (
                (now_ms - last * 1000) / tf_ms > MAX_RESUME_GAP_CANDLES
            )
            if last is None or stale:
                since, reset = None, stale
            elif complete:
                since, reset = last * 1000, False
            elif limit is not None:
                want = now_ms - (limit + 5) * tf_ms
                gap = last * 1000 < want
                since = last * 1000 if (first * 1000 <= want + tf_ms and not gap) else None
                reset = gap
            else:
                since, reset = None, False

            incremental = since is not None
            if since is None:
                since = full_start if limit is None else max(
                    full_start, now_ms - (limit + 5) * tf_ms
                )

            rows = self._download(exchange, ccxt_symbol, timeframe, since)
            if not rows and not incremental:
                raise RuntimeError(f"No OHLCV returned for {ccxt_symbol} ({timeframe})")
            # 요청 시점보다 늦게 시작하면 상장일에 도달한 것
            reached_start = not incremental and (
                limit is None or int(rows[0][0]) > since + 2 * tf_ms
            )
            self.write(series, rows, complete=reached_start, reset=reset)

    def sync_bitstamp_btc(self) -> None:
        series: Series = ("bitstamp", "BTC/USD", "1d")
        with self._lock_for(series):
            if self.is_complete(series):
                return
            rows = self._download(
                create_exchange("bitstamp"), "BTC/USD", "1d", BITSTAMP_START_MS, BITSTAMP_END_MS
            )
            if not rows:
                raise RuntimeError("Bitstamp BTC/USD history unavailable")
            self.write(series, [r for r in rows if r[0] < BITSTAMP_END_MS], complete=True)


candle_store = CandleStore()


def _stitch(older: pd.DataFrame, newer: pd.DataFrame) -> pd.DataFrame:
    """newer가 시작되는 시점 이전의 older만 이어 붙여 중복·역전을 원천 차단한다."""
    if newer.empty:
        return older
    if older.empty:
        return newer
    cut = int(newer["timestamp"].iloc[0])
    return pd.concat([older[older["timestamp"] < cut], newer], ignore_index=True)


def load_full_daily(
    symbol: str, market_type: str, ccxt_symbol: str, exchange: Optional[ccxt.Exchange] = None
) -> Tuple[pd.DataFrame, Optional[str]]:
    """상장일(BTC는 2011년)부터 현재까지의 일봉과, 갱신 실패 시 안내 문구를 반환한다."""
    notice: Optional[str] = None
    main: Series = (market_type, symbol, "1d")
    try:
        candle_store.sync(exchange or get_exchange(market_type), ccxt_symbol, main)
    except Exception as exc:
        notice = f"실시간 갱신 실패로 저장된 캔들을 표시합니다: {exc}"
        if candle_store.bounds(main)[1] is None:
            raise
    df = candle_store.read(main)

    if symbol == "BTC/USDT":
        if market_type == "future":
            spot: Series = ("spot", symbol, "1d")
            try:
                if not candle_store.is_complete(spot):
                    candle_store.sync(get_exchange("spot"), symbol, spot)
            except Exception as exc:
                notice = notice or f"BTC 현물 과거 데이터 조회 실패: {exc}"
            df = _stitch(candle_store.read(spot), df)
        try:
            candle_store.sync_bitstamp_btc()
        except Exception as exc:
            notice = notice or f"2011~2017 BTC 과거 데이터(Bitstamp) 조회 실패: {exc}"
        df = _stitch(candle_store.read(("bitstamp", "BTC/USD", "1d")), df)

    return df, notice


def resample_weekly(daily: pd.DataFrame) -> pd.DataFrame:
    """일봉을 바이낸스와 같은 월요일(UTC) 시작 주봉으로 집계한다."""
    monday = 345_600  # 1970-01-05 00:00 UTC
    week = 604_800
    ts = daily["timestamp"] - (daily["timestamp"] - monday) % week
    out = daily.groupby(ts).agg(
        open=("open", "first"),
        high=("high", "max"),
        low=("low", "min"),
        close=("close", "last"),
        volume=("volume", "sum"),
    )
    out.index.name = "timestamp"
    return out.reset_index()[COLUMNS]
