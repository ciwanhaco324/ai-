# Crypto AI Trader

바이낸스 현물(Spot) · USDT-M 선물(Futures) 실시간 데이터 기반의 AI 차트 분석, 추천 타점 오버레이, 모의 투자(수수료·강제청산 계산기), 그리고 24시간 GitHub Actions 클라우드 자동 학습 모델을 결합한 macOS(Apple Silicon) 데스크탑 트레이딩 터미널입니다.

---

## 프로젝트 구조

```text
crypto-ai-trader/
├── backend/                     # FastAPI + ccxt + LightGBM 실시간 분석 엔진
│   ├── main.py                  # FastAPI 엔트리포인트 & API 라우트
│   ├── config.py                # 프리셋, 모델 경로, 기본 심볼 설정
│   ├── requirements.txt
│   └── services/
│       ├── market_data.py       # Binance 현물/선물 OHLCV, 펀딩비, 미결제약정 조회
│       ├── indicators.py        # EMA(20/50/200), RSI, MACD, 볼린저밴드, ATR
│       ├── predictor.py         # 코사인 유사도 Top-30 패턴 검색 + 시간순 분할 LightGBM
│       ├── signals.py           # 스윙 고저점 기반 지지/저항, 추천 진입·TP·SL 계산
│       └── cloud_sync.py        # GitHub Release/Raw 및 로컬 모델 자동 로드·동기화
├── cloud-trainer/               # 24시간 클라우드 모델 재학습 파이프라인
│   ├── requirements.txt
│   ├── train.py                 # 상위 코인 수집 → 시간순 분할 LightGBM 학습
│   └── models/                  # lgbm_crypto_model.joblib, model_meta.json, train_log.txt
├── frontend/                    # Electron + React + TypeScript + Tailwind + lightweight-charts
│   ├── electron/
│   │   ├── main.ts              # FastAPI 백엔드 자동 기동/종료 & Electron 윈도우 관리
│   │   └── preload.ts           # IPC 설정 저장 브리지
│   ├── src/
│   │   ├── data/glossary.json   # 암호화폐 차트/선물 필수 용어 40선 (초성 검색 지원)
│   │   └── components/          # 차트, 드로잉 툴바, AI 게이지, 모의투자, AI 질문창, 설정
│   └── package.json             # macOS arm64 .dmg electron-builder 설정 포함
└── .github/workflows/
    └── auto_train.yml           # 4시간마다 자동 재학습 후 커밋 및 latest-model Release 업로드
```

---

## 로컬 개발 실행 방법

### 1. 백엔드 실행 (Python 3.11)
```bash
cd backend
/opt/homebrew/bin/python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. 클라우드 모델 로컬 테스트 학습
```bash
cd cloud-trainer
../backend/.venv/bin/python train.py
```
실행 후 `cloud-trainer/models/lgbm_crypto_model.joblib`과 `model_meta.json`이 생성되며, 백엔드가 자동으로 인식해 적용합니다.

### 3. 프론트엔드 (웹 개발 서버) 실행
```bash
cd frontend
npm install
npm run dev
```
브라우저에서 `http://localhost:5173`으로 접속할 수 있습니다.

### 4. Electron 데스크탑 실행 & macOS Apple Silicon (`.dmg`) 빌드
```bash
cd frontend
npm run electron:preview
```
`.dmg` 설치 파일 빌드:
```bash
cd frontend
npm run dist:mac
```
빌드 결과물은 `frontend/release/` 폴더에 Apple Silicon (`arm64`) `.dmg`로 생성됩니다.

---

## GitHub Actions 24시간 클라우드 자동 학습 설정

1. 이 프로젝트를 본인 GitHub 저장소에 푸시합니다.
2. 저장소의 `Settings` → `Actions` → `General` → `Workflow permissions`에서 **Read and write permissions**를 활성화합니다.
3. `.github/workflows/auto_train.yml`이 매 4시간(`0 */4 * * *`)마다(또는 `Actions` 탭에서 `workflow_dispatch`로 수동 실행) `cloud-trainer/train.py`를 실행해 최신 모델과 로그를 자동 커밋하고 `latest-model` Release를 갱신합니다.
4. 앱 우측 상단 `[설정]`에서 본인 GitHub 저장소(`owner/repo`)를 입력하고 **저장 및 모델 Sync**를 누르면 최신 클라우드 모델이 즉시 반영됩니다.

---

## 주요 기능 요약

- **현물 / USDT-M 선물 전환**: 바이낸스 거래대금 상위 50개 USDT 페어 검색, 선물 모드 시 실시간 펀딩비 & 미결제약정 표시.
- **매매 스타일 프리셋**: 초단타(`1m`, `5m`), 단타(`15m`, `1h`), 스윙(`4h`, `1d`) 원클릭 전환.
- **차트 드로잉 & 자동 저장**: 수평 지지/저항선, 2점 추세선, 메모 포함 가격 마커를 차트에 직접 추가/삭제하며 코인·마켓·타임프레임별 `localStorage` 자동 유지.
- **AI 예측 & 추천 타점**: 코사인 유사도 기반 과거 유사 패턴 30개 구간 적중률 + 시간순 분할(`shuffle=False`) LightGBM 앙상블 확률 및 [차트에 점선 표시] 오버레이.
- **모의 투자 & 손익 계산기**: 차트 캔들 클릭 진입가 입력, 레버리지(1x~125x), 지정가(0.02%)/시장가(0.05%)/커스텀 수수료 기반 왕복 수수료 차감 Net PnL 및 예상 강제청산가 실시간 계산.
- **초보자용 용어사전 & AI 질문**: 40개 필수 용어 한글 초성 검색(`ㄱㅈㅊㅅ` → 강제청산) 및 현재 차트 컨텍스트가 자동 첨부되는 Gemini AI 채팅창.
