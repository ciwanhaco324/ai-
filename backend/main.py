from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from config import TIMEFRAME_PRESETS
from services.cloud_sync import cloud_manager
from services.indicators import compute_indicators
from services.market_data import fetch_ohlcv_and_futures, get_top_markets
from services.predictor import predict_direction
from services.signals import generate_trade_signal


@asynccontextmanager
async def lifespan(app: FastAPI):
    cloud_manager.load_best_available()
    # Attempt non-blocking startup sync; safely falls back to local/on-demand if unreachable
    try:
        await cloud_manager.sync_from_github()
    except Exception:
        cloud_manager.load_best_available()
    yield


app = FastAPI(
    title="Crypto AI Trader API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CloudSyncRequest(BaseModel):
    repo: Optional[str] = None
    branch: Optional[str] = None


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "cloud_model_loaded": cloud_manager.model_bundle is not None,
        "presets": TIMEFRAME_PRESETS,
    }


@app.get("/api/markets")
def markets(
    market_type: str = Query("spot", pattern="^(spot|future)$"),
    q: str = Query("", description="Symbol filter query"),
    limit: int = Query(50, ge=1, le=100),
    fallback_on_network_error: bool = Query(True),
) -> Dict[str, Any]:
    try:
        return get_top_markets(
            market_type=market_type,
            query=q,
            limit=limit,
            fallback_on_network_error=fallback_on_network_error,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/analysis")
def analysis(
    symbol: str = Query("BTC/USDT"),
    market_type: str = Query("spot", pattern="^(spot|future)$"),
    timeframe: str = Query("15m", pattern="^(1m|5m|15m|1h|4h|1d)$"),
    limit: int = Query(1500, ge=300, le=3000),
    fallback_on_network_error: bool = Query(True),
) -> Dict[str, Any]:
    try:
        raw = fetch_ohlcv_and_futures(
            symbol=symbol,
            market_type=market_type,
            timeframe=timeframe,
            limit=limit,
            fallback_on_network_error=fallback_on_network_error,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"시세 데이터를 가져오지 못했습니다: {exc}") from exc

    df_raw = raw["df"]
    df_ind, ind_summary = compute_indicators(df_raw)

    horizon = 6 if timeframe in ("1m", "5m", "15m", "1h") else 5
    prediction = predict_direction(
        df_ind,
        horizon=horizon,
        cloud_model_bundle=cloud_manager.model_bundle,
        symbol=raw["symbol"],
        timeframe=timeframe,
        indicators_summary=ind_summary,
        futures_info=raw["market_info"],
    )
    signal = generate_trade_signal(
        df=df_ind,
        indicators_summary=ind_summary,
        prediction=prediction,
        futures_info=raw["market_info"],
    )

    # Send recent 500 candles to frontend for crisp chart rendering & lean payload
    df_chart = df_ind.tail(500)
    candles = []
    for _, row in df_chart.iterrows():
        candles.append(
            {
                "time": int(row["timestamp"]),
                "open": float(row["open"]),
                "high": float(row["high"]),
                "low": float(row["low"]),
                "close": float(row["close"]),
                "volume": float(row["volume"]),
                "ema20": float(row["ema20"]) if row["ema20"] == row["ema20"] else None,
                "ema50": float(row["ema50"]) if row["ema50"] == row["ema50"] else None,
                "ema200": float(row["ema200"]) if row["ema200"] == row["ema200"] else None,
            }
        )

    return {
        "symbol": raw["symbol"],
        "market_type": market_type,
        "timeframe": timeframe,
        "is_demo": raw["is_demo"],
        "notice": raw["error"],
        "market_info": raw["market_info"],
        "indicators": ind_summary,
        "prediction": prediction,
        "signal": signal,
        "cloud_status": cloud_manager.get_status(),
        "candles": candles,
    }


@app.get("/api/cloud/status")
def cloud_status() -> Dict[str, Any]:
    cloud_manager.load_best_available()
    return cloud_manager.get_status()


@app.post("/api/cloud/sync")
async def cloud_sync(payload: Optional[CloudSyncRequest] = None) -> Dict[str, Any]:
    repo = payload.repo if payload else None
    branch = payload.branch if payload else None
    return await cloud_manager.sync_from_github(repo=repo, branch=branch)
