from __future__ import annotations

import hashlib
import math
import time
from typing import Any, Dict, List, Tuple

import ccxt
import numpy as np
import pandas as pd

from config import DEFAULT_TOP_SYMBOLS

TIMEFRAME_SECONDS = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
}

BASE_PRICES: Dict[str, float] = {
    "BTC/USDT": 96500.0,
    "ETH/USDT": 3420.0,
    "SOL/USDT": 218.5,
    "BNB/USDT": 685.0,
    "XRP/USDT": 2.38,
    "DOGE/USDT": 0.395,
    "ADA/USDT": 1.08,
    "AVAX/USDT": 44.2,
    "TRX/USDT": 0.275,
    "LINK/USDT": 24.8,
    "SUI/USDT": 4.15,
    "TON/USDT": 6.12,
    "SHIB/USDT": 0.0000275,
    "DOT/USDT": 8.9,
    "BCH/USDT": 512.0,
    "LTC/USDT": 118.4,
    "NEAR/USDT": 6.75,
    "UNI/USDT": 15.6,
    "PEPE/USDT": 0.0000215,
    "APT/USDT": 12.8,
}


def _symbol_seed(symbol: str, timeframe: str = "15m", market_type: str = "spot") -> int:
    digest = hashlib.sha256(f"{symbol}:{timeframe}:{market_type}".encode()).hexdigest()
    return int(digest[:8], 16)


def _approx_base_price(symbol: str) -> float:
    if symbol in BASE_PRICES:
        return BASE_PRICES[symbol]
    seed = _symbol_seed(symbol)
    return round(1.5 + (seed % 18000) / 100.0, 4)


def _create_exchange(market_type: str) -> ccxt.Exchange:
    if market_type == "future":
        return ccxt.binanceusdm(
            {
                "enableRateLimit": True,
                "timeout": 8000,
                "options": {"defaultType": "future"},
            }
        )
    return ccxt.binance(
        {
            "enableRateLimit": True,
            "timeout": 8000,
            "options": {"defaultType": "spot"},
        }
    )


def _normalize_usdt_symbol(raw_symbol: str) -> str:
    # Convert "BTC/USDT:USDT" -> "BTC/USDT"
    if ":" in raw_symbol:
        return raw_symbol.split(":")[0]
    return raw_symbol


def _to_ccxt_symbol(symbol: str, market_type: str) -> str:
    clean = symbol.upper().strip()
    if ":" in clean:
        clean = clean.split(":")[0]
    if "/" not in clean:
        if clean.endswith("USDT"):
            clean = f"{clean[:-4]}/USDT"
        else:
            clean = f"{clean}/USDT"
    if market_type == "future":
        return f"{clean}:USDT"
    return clean


def _generate_demo_markets(query: str = "", limit: int = 50) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    q = query.strip().upper()
    for idx, sym in enumerate(DEFAULT_TOP_SYMBOLS):
        if q and q not in sym:
            continue
        base_price = _approx_base_price(sym)
        seed = _symbol_seed(sym, "demo")
        change_pct = round(((seed % 1400) - 650) / 100.0, 2)
        quote_vol = round((50 - idx) * 42_000_000 + (seed % 90_000_000), 2)
        results.append(
            {
                "symbol": sym,
                "base": sym.split("/")[0],
                "last": base_price,
                "change_pct": change_pct,
                "quote_volume": quote_vol,
                "high_24h": round(base_price * 1.038, 6),
                "low_24h": round(base_price * 0.964, 6),
            }
        )
        if len(results) >= limit:
            break
    return results


def _generate_demo_ohlcv(
    symbol: str,
    market_type: str,
    timeframe: str,
    limit: int = 1500,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    tf_sec = TIMEFRAME_SECONDS.get(timeframe, 900)
    now_sec = int(time.time() // tf_sec) * tf_sec
    start_sec = now_sec - (limit - 1) * tf_sec

    rng = np.random.default_rng(_symbol_seed(symbol, timeframe, market_type))
    base_price = _approx_base_price(symbol)

    vol_scale = {
        "1m": 0.0018,
        "5m": 0.0032,
        "15m": 0.0055,
        "1h": 0.0095,
        "4h": 0.017,
        "1d": 0.028,
    }.get(timeframe, 0.006)

    t = np.linspace(0, 6.5 * math.pi, limit)
    regime_wave = np.sin(t) * (vol_scale * 2.1) + np.cos(t * 0.45) * (vol_scale * 1.4)
    shocks = rng.normal(0.0, vol_scale, size=limit)

    closes = np.zeros(limit, dtype=float)
    closes[0] = base_price * (1.0 - 0.04)
    for i in range(1, limit):
        drift = regime_wave[i] * 0.12 + shocks[i]
        closes[i] = max(closes[i - 1] * (1.0 + drift), base_price * 0.25)

    # Rescale latest price near approximate realistic level
    scale_factor = base_price / closes[-1]
    closes = closes * scale_factor

    opens = np.roll(closes, 1)
    opens[0] = closes[0] * (1.0 + rng.normal(0, vol_scale * 0.3))
    spread = np.abs(rng.normal(0, vol_scale * 0.7, size=limit)) + np.abs(closes - opens) * 0.35
    highs = np.maximum(opens, closes) + spread * 0.65
    lows = np.maximum(np.minimum(opens, closes) - spread * 0.65, 1e-8)

    base_vol = (28_000_000 / max(base_price, 0.0001)) * (tf_sec / 900.0)
    volumes = np.maximum(
        base_vol * (0.6 + np.abs(shocks) / vol_scale * 0.9 + rng.uniform(0, 0.6, size=limit)),
        10.0,
    )

    timestamps = [start_sec + i * tf_sec for i in range(limit)]
    df = pd.DataFrame(
        {
            "timestamp": timestamps,
            "open": opens,
            "high": highs,
            "low": lows,
            "close": closes,
            "volume": volumes,
        }
    )

    change_24h = ((closes[-1] - closes[max(0, limit - 25)]) / closes[max(0, limit - 25)]) * 100.0
    futures_info: Dict[str, Any] = {
        "funding_rate": None,
        "funding_rate_pct": None,
        "next_funding_time": None,
        "open_interest": None,
        "open_interest_value": None,
        "change_24h_pct": round(float(change_24h), 2),
        "high_24h": float(np.max(highs[-48:])),
        "low_24h": float(np.min(lows[-48:])),
        "volume_24h_usdt": float(np.sum(volumes[-48:] * closes[-48:])),
    }
    if market_type == "future":
        fr = 0.0001 + float(np.tanh(change_24h / 10.0)) * 0.00025
        oi = float(base_vol * 18.5)
        futures_info["funding_rate"] = round(fr, 6)
        futures_info["funding_rate_pct"] = round(fr * 100.0, 4)
        futures_info["next_funding_time"] = (int(time.time() // 28800) + 1) * 28800 * 1000
        futures_info["open_interest"] = round(oi, 2)
        futures_info["open_interest_value"] = round(oi * float(closes[-1]), 2)

    return df, futures_info


def get_top_markets(
    market_type: str = "spot",
    query: str = "",
    limit: int = 50,
    fallback_on_network_error: bool = True,
) -> Dict[str, Any]:
    q = query.strip().upper()
    try:
        exchange = _create_exchange(market_type)
        tickers = exchange.fetch_tickers()
        rows: List[Dict[str, Any]] = []
        seen = set()

        for raw_sym, t in tickers.items():
            if market_type == "future":
                if not (raw_sym.endswith(":USDT") or raw_sym.endswith("/USDT")):
                    continue
            else:
                if not raw_sym.endswith("/USDT"):
                    continue

            norm_sym = _normalize_usdt_symbol(raw_sym)
            if norm_sym in seen:
                continue
            seen.add(norm_sym)

            last = float(t.get("last") or t.get("close") or 0.0)
            quote_vol = float(t.get("quoteVolume") or 0.0)
            if last <= 0 or quote_vol <= 0:
                continue

            rows.append(
                {
                    "symbol": norm_sym,
                    "base": norm_sym.split("/")[0],
                    "last": last,
                    "change_pct": round(float(t.get("percentage") or 0.0), 2),
                    "quote_volume": quote_vol,
                    "high_24h": float(t.get("high") or last),
                    "low_24h": float(t.get("low") or last),
                }
            )

        rows.sort(key=lambda x: x["quote_volume"], reverse=True)
        top50 = rows[:50]
        if q:
            filtered = [r for r in top50 if q in r["symbol"] or q in r["base"]]
            if not filtered:
                filtered = [r for r in rows if q in r["symbol"] or q in r["base"]]
            top50 = filtered[:limit]
        else:
            top50 = top50[:limit]

        return {
            "market_type": market_type,
            "is_demo": False,
            "markets": top50,
            "error": None,
        }
    except Exception as exc:
        if not fallback_on_network_error:
            raise
        return {
            "market_type": market_type,
            "is_demo": True,
            "markets": _generate_demo_markets(query=query, limit=limit),
            "error": f"Binance API 연결 불가로 데모 마켓 데이터를 사용 중입니다: {exc}",
        }


def _fetch_paginated_ohlcv(
    exchange: ccxt.Exchange,
    ccxt_symbol: str,
    timeframe: str,
    target_limit: int = 1500,
) -> List[List[float]]:
    tf_sec = TIMEFRAME_SECONDS.get(timeframe, 900)
    tf_ms = tf_sec * 1000
    now_ms = int(time.time() * 1000)
    # Start from target_limit candles ago (Binance returns earliest listing date if older)
    since_ms = now_ms - (target_limit + 5) * tf_ms

    collected: List[List[float]] = []
    seen_ts = set()
    cursor = since_ms
    max_pages = max(2, (target_limit // 1000) + 2)

    for _ in range(max_pages):
        batch = exchange.fetch_ohlcv(
            ccxt_symbol,
            timeframe=timeframe,
            since=cursor,
            limit=1000,
        )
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
        if len(collected) >= target_limit:
            break

    collected.sort(key=lambda r: r[0])
    if len(collected) > target_limit:
        collected = collected[-target_limit:]
    return collected


def fetch_ohlcv_and_futures(
    symbol: str,
    market_type: str = "spot",
    timeframe: str = "15m",
    limit: int = 1500,
    fallback_on_network_error: bool = True,
) -> Dict[str, Any]:
    norm_symbol = _normalize_usdt_symbol(symbol.upper().strip())
    if "/" not in norm_symbol:
        norm_symbol = f"{norm_symbol}/USDT"
    ccxt_symbol = _to_ccxt_symbol(norm_symbol, market_type)

    try:
        exchange = _create_exchange(market_type)
        raw_ohlcv = _fetch_paginated_ohlcv(
            exchange=exchange,
            ccxt_symbol=ccxt_symbol,
            timeframe=timeframe,
            target_limit=limit,
        )
        if not raw_ohlcv:
            raise RuntimeError(f"No OHLCV returned for {ccxt_symbol}")

        df = pd.DataFrame(
            raw_ohlcv,
            columns=["timestamp", "open", "high", "low", "close", "volume"],
        )
        df["timestamp"] = (df["timestamp"] / 1000).astype(int)

        ticker_info: Dict[str, Any] = {}
        try:
            ticker = exchange.fetch_ticker(ccxt_symbol)
            ticker_info = {
                "change_24h_pct": round(float(ticker.get("percentage") or 0.0), 2),
                "high_24h": float(ticker.get("high") or df["high"].iloc[-1]),
                "low_24h": float(ticker.get("low") or df["low"].iloc[-1]),
                "volume_24h_usdt": float(ticker.get("quoteVolume") or 0.0),
            }
        except Exception:
            last_c = float(df["close"].iloc[-1])
            prev_c = float(df["close"].iloc[max(0, len(df) - 25)])
            ticker_info = {
                "change_24h_pct": round(((last_c - prev_c) / prev_c) * 100.0, 2),
                "high_24h": float(df["high"].tail(48).max()),
                "low_24h": float(df["low"].tail(48).min()),
                "volume_24h_usdt": float((df["volume"].tail(48) * df["close"].tail(48)).sum()),
            }

        futures_info: Dict[str, Any] = {
            "funding_rate": None,
            "funding_rate_pct": None,
            "next_funding_time": None,
            "open_interest": None,
            "open_interest_value": None,
            **ticker_info,
        }

        if market_type == "future":
            try:
                fr_data = exchange.fetch_funding_rate(ccxt_symbol)
                fr_val = fr_data.get("fundingRate")
                if fr_val is not None:
                    futures_info["funding_rate"] = float(fr_val)
                    futures_info["funding_rate_pct"] = round(float(fr_val) * 100.0, 4)
                futures_info["next_funding_time"] = fr_data.get("fundingTimestamp")
            except Exception:
                pass

            try:
                oi_data = exchange.fetch_open_interest(ccxt_symbol)
                oi_amt = oi_data.get("openInterestAmount")
                oi_val = oi_data.get("openInterestValue")
                if oi_amt is not None:
                    futures_info["open_interest"] = float(oi_amt)
                    futures_info["open_interest_value"] = (
                        float(oi_val)
                        if oi_val is not None
                        else float(oi_amt) * float(df["close"].iloc[-1])
                    )
            except Exception:
                pass

        return {
            "symbol": norm_symbol,
            "market_type": market_type,
            "timeframe": timeframe,
            "is_demo": False,
            "df": df,
            "market_info": futures_info,
            "error": None,
        }
    except Exception as exc:
        if not fallback_on_network_error:
            raise
        df, demo_info = _generate_demo_ohlcv(
            symbol=norm_symbol,
            market_type=market_type,
            timeframe=timeframe,
            limit=limit,
        )
        return {
            "symbol": norm_symbol,
            "market_type": market_type,
            "timeframe": timeframe,
            "is_demo": True,
            "df": df,
            "market_info": demo_info,
            "error": f"Binance API 연결 불가로 시뮬레이션 데모 시세를 표시 중입니다: {exc}",
        }
