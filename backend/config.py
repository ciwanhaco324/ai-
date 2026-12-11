import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent
CLOUD_MODELS_DIR = PROJECT_ROOT / "cloud-trainer" / "models"
_DATA_DIR = os.getenv("CRYPTO_AI_DATA_DIR")
# 쓰기 가능한 데이터 경로: 패키징 앱은 userData, 개발 환경은 backend/data
DATA_DIR = Path(_DATA_DIR) if _DATA_DIR else (BASE_DIR / "data")
CANDLES_DB_PATH = DATA_DIR / "candles.db"
COACHING_DB_PATH = DATA_DIR / "coaching.db"
BTC_EVENTS_PATH = BASE_DIR / "data" / "btc_events.json"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DOWNLOADED_MODELS_DIR = (Path(_DATA_DIR) / "models_cache") if _DATA_DIR else (BASE_DIR / "models_cache")

if not CLOUD_MODELS_DIR.exists():
    try:
        CLOUD_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
DOWNLOADED_MODELS_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_GITHUB_REPO = os.getenv("CRYPTO_AI_CLOUD_REPO", "crypto-ai-trader/cloud-models")
DEFAULT_GITHUB_BRANCH = os.getenv("CRYPTO_AI_CLOUD_BRANCH", "main")

TIMEFRAME_PRESETS = {
    "scalping": {
        "label": "초단타 (스캘핑)",
        "timeframes": ["1m", "5m"],
        "default": "5m",
        "horizon_candles": 6,
    },
    "day": {
        "label": "단타 (데이)",
        "timeframes": ["15m", "1h"],
        "default": "15m",
        "horizon_candles": 6,
    },
    "swing": {
        "label": "스윙",
        "timeframes": ["4h", "1d"],
        "default": "4h",
        "horizon_candles": 5,
    },
}

DEFAULT_TOP_SYMBOLS = [
    "BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT", "XRP/USDT",
    "DOGE/USDT", "ADA/USDT", "AVAX/USDT", "TRX/USDT", "LINK/USDT",
    "SUI/USDT", "TON/USDT", "SHIB/USDT", "DOT/USDT", "BCH/USDT",
    "LTC/USDT", "NEAR/USDT", "UNI/USDT", "PEPE/USDT", "APT/USDT",
    "ICP/USDT", "ETC/USDT", "FIL/USDT", "ARB/USDT", "OP/USDT",
    "ATOM/USDT", "INJ/USDT", "RENDER/USDT", "STX/USDT", "TAO/USDT",
    "AAVE/USDT", "WIF/USDT", "FET/USDT", "RUNE/USDT", "SEI/USDT",
    "TIA/USDT", "MKR/USDT", "GRT/USDT", "IMX/USDT", "JUP/USDT",
    "BONK/USDT", "FLOKI/USDT", "ENA/USDT", "WLD/USDT", "PENGU/USDT",
    "POL/USDT", "VET/USDT", "ALGO/USDT", "FTM/USDT", "CRV/USDT",
]
