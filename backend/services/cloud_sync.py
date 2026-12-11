from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import httpx
import joblib

from config import (
    CLOUD_MODELS_DIR,
    DEFAULT_GITHUB_BRANCH,
    DEFAULT_GITHUB_REPO,
    DOWNLOADED_MODELS_DIR,
)


class CloudModelManager:
    def __init__(self) -> None:
        self.repo: str = DEFAULT_GITHUB_REPO
        self.branch: str = DEFAULT_GITHUB_BRANCH
        self.model_bundle: Optional[Dict[str, Any]] = None
        self.meta: Dict[str, Any] = {}
        self.model_source: str = "none"
        self.last_sync_at: Optional[str] = None
        self.sync_message: str = "로컬 또는 클라우드 모델을 탐색 중입니다."
        self.load_best_available()

    def _load_from_dir(self, directory: Path, source_label: str) -> bool:
        model_path = directory / "lgbm_crypto_model.joblib"
        meta_path = directory / "model_meta.json"
        if not model_path.exists():
            return False

        try:
            loaded = joblib.load(model_path)
            if isinstance(loaded, dict) and "model" in loaded:
                self.model_bundle = loaded
            else:
                self.model_bundle = {"model": loaded}

            if meta_path.exists():
                self.meta = json.loads(meta_path.read_text(encoding="utf-8"))
            else:
                self.meta = {
                    "model_version": "local-v1",
                    "last_trained_at": datetime.fromtimestamp(
                        model_path.stat().st_mtime, tz=timezone.utc
                    ).isoformat(),
                    "trained_symbols": [],
                }
            self.model_source = source_label
            return True
        except Exception as exc:
            self.sync_message = f"모델 로드 실패 ({source_label}): {exc}"
            return False

    @staticmethod
    def _is_synthetic(directory: Path) -> bool:
        try:
            meta = json.loads((directory / "model_meta.json").read_text(encoding="utf-8"))
            return meta.get("data_source") == "demo_fallback"
        except (OSError, ValueError):
            return False

    def load_best_available(self) -> None:
        cache_model = DOWNLOADED_MODELS_DIR / "lgbm_crypto_model.joblib"
        local_model = CLOUD_MODELS_DIR / "lgbm_crypto_model.joblib"

        # 합성(데모) 시세로 학습된 모델은 정확도가 부풀려져 있으므로 적용하지 않는다
        use_cache = cache_model.exists() and not self._is_synthetic(DOWNLOADED_MODELS_DIR)

        # Pick newer between cache and cloud-trainer/models
        if use_cache and local_model.exists():
            if cache_model.stat().st_mtime >= local_model.stat().st_mtime:
                if self._load_from_dir(DOWNLOADED_MODELS_DIR, "github"):
                    self.sync_message = "GitHub 동기화 캐시 모델을 적용했습니다."
                    return
            if self._load_from_dir(CLOUD_MODELS_DIR, "local"):
                self.sync_message = "로컬 cloud-trainer 학습 모델을 적용했습니다."
                return

        if use_cache and self._load_from_dir(DOWNLOADED_MODELS_DIR, "github"):
            self.sync_message = "GitHub 동기화 캐시 모델을 적용했습니다."
            return

        if local_model.exists() and self._load_from_dir(CLOUD_MODELS_DIR, "local"):
            self.sync_message = "로컬 cloud-trainer 학습 모델을 적용했습니다."
            return

        self.model_bundle = None
        self.meta = {}
        self.model_source = "none"
        self.sync_message = "사전 학습된 클라우드 모델이 없어 실시간 온디맨드 모델만 사용합니다."

    async def sync_from_github(
        self,
        repo: Optional[str] = None,
        branch: Optional[str] = None,
    ) -> Dict[str, Any]:
        target_repo = (repo or self.repo or DEFAULT_GITHUB_REPO).strip()
        target_branch = (branch or self.branch or DEFAULT_GITHUB_BRANCH).strip()
        self.repo = target_repo
        self.branch = target_branch
        self.last_sync_at = datetime.now(timezone.utc).isoformat()

        # Candidate URL pairs: GitHub Release latest-model first, then raw repo branch
        candidates = [
            (
                f"https://github.com/{target_repo}/releases/download/latest-model/lgbm_crypto_model.joblib",
                f"https://github.com/{target_repo}/releases/download/latest-model/model_meta.json",
                "GitHub Release (latest-model)",
            ),
            (
                f"https://raw.githubusercontent.com/{target_repo}/{target_branch}/cloud-trainer/models/lgbm_crypto_model.joblib",
                f"https://raw.githubusercontent.com/{target_repo}/{target_branch}/cloud-trainer/models/model_meta.json",
                f"GitHub Raw ({target_branch})",
            ),
        ]

        last_err = ""
        try:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                for model_url, meta_url, label in candidates:
                    try:
                        m_resp = await client.get(model_url)
                        if m_resp.status_code != 200 or len(m_resp.content) < 512:
                            last_err = f"{label}: HTTP {m_resp.status_code}"
                            continue

                        meta_resp = await client.get(meta_url)
                        (DOWNLOADED_MODELS_DIR / "lgbm_crypto_model.joblib").write_bytes(m_resp.content)
                        if meta_resp.status_code == 200:
                            (DOWNLOADED_MODELS_DIR / "model_meta.json").write_bytes(meta_resp.content)

                        self.load_best_available()
                        if self._is_synthetic(DOWNLOADED_MODELS_DIR):
                            last_err = f"{label}: 합성 데이터로 학습된 모델이라 적용하지 않음"
                            continue
                        self.sync_message = f"{label}에서 최신 클라우드 모델을 동기화했습니다."
                        return {
                            "synced": True,
                            "status": self.get_status(),
                        }
                    except Exception as inner_exc:
                        last_err = f"{label}: {inner_exc}"
        except Exception as exc:
            last_err = str(exc)

        # Fallback to local model if present
        self.load_best_available()
        if self.model_source == "local":
            self.sync_message = f"원격 저장소 연결 불가({last_err}) — 로컬 학습 모델을 유지합니다."
        else:
            self.sync_message = f"원격 동기화 실패({last_err}) — 실시간 온디맨드 분석 모드로 동작합니다."

        return {
            "synced": False,
            "status": self.get_status(),
        }

    def get_status(self) -> Dict[str, Any]:
        return {
            "has_model": self.model_bundle is not None,
            "model_source": self.model_source,
            "last_trained_at": self.meta.get("last_trained_at"),
            "model_version": self.meta.get("model_version", "none"),
            "trained_symbols": self.meta.get("trained_symbols", []),
            "val_accuracy": self.meta.get("val_accuracy"),
            "sample_count": self.meta.get("sample_count"),
            "repo": self.repo,
            "branch": self.branch,
            "last_sync_at": self.last_sync_at,
            "sync_message": self.sync_message,
        }


cloud_manager = CloudModelManager()
