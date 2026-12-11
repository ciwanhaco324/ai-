# Crypto AI Trader
바이낸스 현물/선물 실시간 AI 차트 분석·모의투자 macOS 트레이딩 터미널.

## 기술 스택
Backend: Python 3.11, FastAPI, ccxt, LightGBM / Frontend: Electron, React, TypeScript, Vite, Tailwind, lightweight-charts

## 핵심 파일
- backend/main.py: FastAPI 진입점·API 라우트 (config.py, services/)
- backend/services/: market_data, indicators, predictor, signals, cloud_sync
- cloud-trainer/train.py: 클라우드 모델 학습 (.github/workflows/auto_train.yml)
- frontend/electron/main.ts: Electron 진입점 (백엔드 자동 기동)
- frontend/src/components, frontend/package.json: UI / 설정

## 명령어
- 백엔드: cd backend && python3.11 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt && uvicorn main:app --port 8000 --reload
- 학습: cd cloud-trainer && ../backend/.venv/bin/python train.py
- 프론트: cd frontend && npm install && npm run dev
- 데스크톱 빌드: npm run dist:mac (frontend)
- 테스트 없음
