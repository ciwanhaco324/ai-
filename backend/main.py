from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Literal, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from config import TIMEFRAME_PRESETS
from services.btc_events import load_events
from services.candle_store import TIMEFRAME_SECONDS
from services.cloud_sync import cloud_manager
from services.coaching import analyze_trades, save_report
from services.cycle import get_cycle_context
from services.indicators import compute_indicators
from services.market_data import fetch_ohlcv_and_futures, get_top_markets
from services.predictor import build_forecast, predict_direction
from services.signals import compute_auto_levels, generate_trade_signal


@asynccontextmanager
async def lifespan(app: FastAPI):
    cloud_manager.load_best_available()
    # Run startup GitHub sync in background so FastAPI becomes healthy immediately
    async def _bg_sync() -> None:
        try:
            await cloud_manager.sync_from_github()
        except Exception:
            cloud_manager.load_best_available()

    get_cycle_context()  # 전체 사이클 분석을 백그라운드에서 미리 준비

    sync_task = asyncio.create_task(_bg_sync())
    try:
        yield
    finally:
        if not sync_task.done():
            sync_task.cancel()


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


class CoachingTrade(BaseModel):
    id: str
    symbol: str = Field(max_length=40)
    direction: Literal["LONG", "SHORT"]
    leverage: float
    netPnl: float
    netRoePct: float
    roundtripFee: float = 0.0
    entryRsi: Optional[float] = None
    entryAiUp: Optional[float] = None
    holdMinutes: Optional[float] = None


class CoachingRequest(BaseModel):
    trades: List[CoachingTrade]


class CoachingReport(BaseModel):
    hash: str = Field(pattern="^[0-9a-f]{64}$")
    report: str = Field(min_length=1, max_length=20000)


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
    timeframe: str = Query("15m", pattern="^(1m|5m|15m|1h|4h|1d|1w)$"),
    limit: int = Query(1500, ge=300, le=3000),
    full: bool = Query(False, description="전체 기간 캔들을 모두 반환"),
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
    tf_seconds = TIMEFRAME_SECONDS[timeframe]
    cycle_context = get_cycle_context()
    prediction = predict_direction(
        df_ind,
        horizon=horizon,
        cloud_model_bundle=cloud_manager.model_bundle,
        symbol=raw["symbol"],
        timeframe=timeframe,
        indicators_summary=ind_summary,
        futures_info=raw["market_info"],
        market_type="demo" if raw["is_demo"] else market_type,
        tf_seconds=tf_seconds,
        cycle_context=cycle_context,
    )
    signal = generate_trade_signal(
        df=df_ind,
        indicators_summary=ind_summary,
        prediction=prediction,
        futures_info=raw["market_info"],
    )

    auto_levels = compute_auto_levels(df_ind)
    forecast = build_forecast(df_ind, prediction["up_probability"], auto_levels, tf_seconds)

    # 기본은 최근 500봉만 보내 응답을 가볍게 유지하고, 전체 기간 모드에서만 모두 보낸다
    df_chart = df_ind if full else df_ind.tail(500)
    cols = ["open", "high", "low", "close", "volume", "ema20", "ema50", "ema200"]
    candles = [
        {"time": int(ts), **{c: (float(v) if v == v else None) for c, v in zip(cols, vals)}}
        for ts, *vals in df_chart[["timestamp", *cols]].itertuples(index=False, name=None)
    ]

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
        "auto_levels": auto_levels,
        "forecast": forecast,
        "cycle_context": cycle_context,
        "cloud_status": cloud_manager.get_status(),
        "candles": candles,
    }


@app.get("/api/events")
def btc_events() -> Dict[str, Any]:
    return {"events": load_events()}


@app.post("/api/coaching/analyze")
def coaching_analyze(payload: CoachingRequest) -> Dict[str, Any]:
    return analyze_trades([t.model_dump() for t in payload.trades])


@app.post("/api/coaching/report")
def coaching_save(payload: CoachingReport) -> Dict[str, bool]:
    try:
        save_report(payload.hash, payload.report)
        return {"saved": True}
    except Exception:
        return {"saved": False}


@app.get("/api/cloud/status")
def cloud_status() -> Dict[str, Any]:
    cloud_manager.load_best_available()
    return cloud_manager.get_status()


@app.post("/api/cloud/sync")
async def cloud_sync(payload: Optional[CloudSyncRequest] = None) -> Dict[str, Any]:
    repo = payload.repo if payload else None
    branch = payload.branch if payload else None
    return await cloud_manager.sync_from_github(repo=repo, branch=branch)
