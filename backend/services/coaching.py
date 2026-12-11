from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from config import COACHING_DB_PATH

MAX_TRADES = 30


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(COACHING_DB_PATH, timeout=10)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS reports (hash TEXT PRIMARY KEY, report TEXT NOT NULL, created_at TEXT NOT NULL)"
    )
    return conn


def get_cached_report(trades_hash: str) -> Optional[Dict[str, str]]:
    try:
        with closing(_connect()) as conn:
            row = conn.execute(
                "SELECT report, created_at FROM reports WHERE hash=?", (trades_hash,)
            ).fetchone()
        return {"report": row[0], "created_at": row[1]} if row else None
    except sqlite3.Error:
        return None


def save_report(trades_hash: str, report: str) -> None:
    with closing(_connect()) as conn, conn:
        conn.execute(
            "INSERT OR REPLACE INTO reports VALUES (?,?,?)",
            (trades_hash, report, datetime.now(timezone.utc).isoformat()),
        )


def _rate(items: List[Dict[str, Any]]) -> Optional[float]:
    if not items:
        return None
    return round(100.0 * sum(t["netPnl"] > 0 for t in items) / len(items), 1)


def _mean(values: List[float]) -> Optional[float]:
    return sum(values) / len(values) if values else None


def compute_stats(trades: List[Dict[str, Any]]) -> Dict[str, Any]:
    wins = [t["netPnl"] for t in trades if t["netPnl"] > 0]
    losses = [-t["netPnl"] for t in trades if t["netPnl"] < 0]
    longs = [t for t in trades if t["direction"] == "LONG"]
    shorts = [t for t in trades if t["direction"] == "SHORT"]
    avg_win, avg_loss = _mean(wins), _mean(losses)
    return {
        "total": len(trades),
        "win_rate": _rate(trades) or 0.0,
        # 실현 손익비: 평균 이익 / 평균 손실 (이익 또는 손실 거래가 없으면 계산 불가)
        "avg_rr": round(avg_win / avg_loss, 2) if avg_win and avg_loss else None,
        "total_pnl": round(sum(t["netPnl"] for t in trades), 2),
        "total_fee": round(sum(t["roundtripFee"] for t in trades), 2),
        "avg_leverage": round(_mean([t["leverage"] for t in trades]) or 0.0, 1),
        "long_count": len(longs),
        "long_win_rate": _rate(longs),
        "short_count": len(shorts),
        "short_win_rate": _rate(shorts),
    }


def trades_to_csv(trades: List[Dict[str, Any]]) -> str:
    def num(v: Optional[float], digits: int = 1) -> str:
        return "" if v is None else f"{v:.{digits}f}"

    lines = ["sym,side,lev,roe,pnl,rsi,ml_up,hold_m"]
    for t in trades:
        lines.append(
            ",".join(
                [
                    t["symbol"].split("/")[0],
                    t["direction"][0],
                    f"{t['leverage']:g}",
                    num(t["netRoePct"]),
                    num(t["netPnl"]),
                    num(t.get("entryRsi"), 0),
                    num(t.get("entryAiUp"), 0),
                    num(t.get("holdMinutes"), 0),
                ]
            )
        )
    return "\n".join(lines)


def _ref(trades: List[Dict[str, Any]], t: Dict[str, Any]) -> str:
    return (
        f"#{trades.index(t) + 1} {t['symbol']} {t['direction']} {t['leverage']:g}x "
        f"(ROE {t['netRoePct']:+.1f}%)"
    )


def local_diagnosis(trades: List[Dict[str, Any]], stats: Dict[str, Any]) -> str:
    """Gemini 없이 통계 규칙만으로 만드는 3단 코칭 리포트."""
    problems: List[str] = []
    strengths: List[str] = []
    rules: List[str] = []

    def refs(items: List[Dict[str, Any]]) -> str:
        return ", ".join(_ref(trades, t) for t in items[:3])

    worst = min(trades, key=lambda t: t["netRoePct"])
    best = max(trades, key=lambda t: t["netRoePct"])
    rr = stats["avg_rr"]

    high_lev_losses = [t for t in trades if t["leverage"] >= 20 and t["netPnl"] < 0]
    if high_lev_losses:
        problems.append(
            f"20배 이상 고레버리지 손실이 {len(high_lev_losses)}건입니다: {refs(high_lev_losses)}."
        )
        rules.append("레버리지를 10배 이하로 제한하고, 한 거래의 최대 손실을 투입금의 10% 안으로 설정하세요.")

    if rr is not None and rr < 1.0:
        problems.append(
            f"평균 손익비가 1:{rr:.2f}로, 이익보다 손실이 큽니다. 최대 손실 거래는 {_ref(trades, worst)}입니다."
        )
        rules.append("진입 전에 TP와 SL을 모두 입력하고, 손익비 1:2 미만이면 진입하지 마세요.")

    chasing = [
        t
        for t in trades
        if t.get("entryRsi") is not None
        and (
            (t["direction"] == "LONG" and t["entryRsi"] >= 68)
            or (t["direction"] == "SHORT" and t["entryRsi"] <= 32)
        )
    ]
    if chasing:
        lost = sum(t["netPnl"] < 0 for t in chasing)
        problems.append(
            f"RSI 과열·과매도 구간 추격 진입이 {len(chasing)}건이고 그중 {lost}건이 손실입니다: {refs(chasing)}."
        )
        rules.append("RSI 68 이상 롱, 32 이하 숏은 보류하고 눌림목이나 되돌림을 기다리세요.")

    with_ai = [t for t in trades if t.get("entryAiUp") is not None]
    against = [
        t
        for t in with_ai
        if (t["direction"] == "LONG" and t["entryAiUp"] <= 45)
        or (t["direction"] == "SHORT" and t["entryAiUp"] >= 55)
    ]
    if against:
        problems.append(
            f"AI 확률과 반대 방향 진입이 {len(against)}건, 승률 {_rate(against):.0f}%입니다: {refs(against)}."
        )
        rules.append("AI 확률과 반대 방향이면 투입금을 절반으로 줄이거나 진입을 건너뛰세요.")

    win_hold = _mean([t["holdMinutes"] for t in trades if t["netPnl"] > 0 and t.get("holdMinutes") is not None])
    loss_hold = _mean([t["holdMinutes"] for t in trades if t["netPnl"] < 0 and t.get("holdMinutes") is not None])
    if win_hold is not None and loss_hold is not None and loss_hold > max(win_hold * 1.5, 1):
        problems.append(
            f"손실 거래를 평균 {loss_hold:.0f}분 보유해 이익 거래({win_hold:.0f}분)보다 오래 버텼습니다."
        )
        rules.append("손절가에 닿으면 예외 없이 청산하고, 손실 중인 포지션의 SL을 뒤로 미루지 마세요.")

    gross = sum(abs(t["netPnl"]) for t in trades)
    if gross > 0 and stats["total_fee"] > gross * 0.3:
        problems.append(
            f"수수료 합계 ${stats['total_fee']:.2f}가 손익 규모(${gross:.2f})의 "
            f"{stats['total_fee'] / gross * 100:.0f}%에 달합니다. 잦은 단기 매매가 원인일 수 있습니다."
        )
        rules.append("지정가 주문을 우선하고, 목표 수익이 왕복 수수료의 5배 미만이면 진입하지 마세요.")

    lw, sw = stats["long_win_rate"], stats["short_win_rate"]
    if lw is not None and sw is not None and abs(lw - sw) >= 25 and min(stats["long_count"], stats["short_count"]) >= 2:
        weak, strong = ("롱", "숏") if lw < sw else ("숏", "롱")
        problems.append(f"{weak} 승률({min(lw, sw):.0f}%)이 {strong} 승률({max(lw, sw):.0f}%)보다 크게 낮습니다.")
        strengths.append(f"{strong} 방향 판단이 좋습니다 (승률 {max(lw, sw):.0f}%).")

    if not problems:
        if worst["netPnl"] < 0:
            problems.append(f"뚜렷한 반복 실수는 없습니다. 가장 아쉬운 거래는 {_ref(trades, worst)}입니다.")
        else:
            problems.append("손실 거래가 없어 통계로 확인되는 문제점이 없습니다. 표본이 쌓이면 다시 진단하세요.")

    if stats["win_rate"] >= 50:
        strengths.append(f"승률 {stats['win_rate']:.1f}%로 절반 이상 수익을 냈습니다.")
    if rr is not None and rr >= 1.5:
        strengths.append(f"평균 손익비 1:{rr:.2f}로 이익을 충분히 길게 가져갔습니다.")
    if stats["avg_leverage"] <= 10:
        strengths.append(f"평균 레버리지 {stats['avg_leverage']:g}배로 위험을 관리하고 있습니다.")
    if best["netPnl"] > 0:
        strengths.append(f"최고 거래는 {_ref(trades, best)}입니다. 당시 진입 조건을 기록해 두세요.")
    if not strengths:
        strengths.append("모든 거래를 기록해 되돌아볼 자료를 만들고 있다는 점이 강점입니다.")

    for default in (
        "진입 전에 TP와 SL을 정하고, 손익비 1:2 이상인 자리만 선택하세요.",
        "한 거래의 손실 한도를 투입금의 10% 이내로 고정하세요.",
        "2연속 손실이면 그날 매매를 멈추고 거래를 복기하세요.",
    ):
        if len(rules) >= 3:
            break
        rules.append(default)

    sample = (
        f"\n- 표본이 {stats['total']}건뿐이라 통계 신뢰도가 낮습니다." if stats["total"] < 5 else ""
    )
    return (
        "## 1. 발견된 매매 문제점\n" + "\n".join(f"- {p}" for p in problems) + sample
        + "\n\n## 2. 유지해야 할 강점\n" + "\n".join(f"- {s}" for s in strengths[:4])
        + "\n\n## 3. 다음 시뮬레이션 핵심 행동 규칙\n"
        + "\n".join(f"{i}. {r}" for i, r in enumerate(rules[:3], 1))
    )


def analyze_trades(all_trades: List[Dict[str, Any]]) -> Dict[str, Any]:
    """통계는 전체 거래로, 코칭 본문은 최근 30건으로 만든다. (trades는 최신순)"""
    stats = compute_stats(all_trades)
    recent = all_trades[:MAX_TRADES]
    digest = hashlib.sha256(
        json.dumps([stats["total"], recent], sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    return {
        "stats": stats,
        "hash": digest,
        "csv": trades_to_csv(recent),
        "local_report": local_diagnosis(recent, compute_stats(recent)) if recent else None,
        "cached": get_cached_report(digest) if recent else None,
    }
