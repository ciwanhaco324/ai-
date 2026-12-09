import React, { useEffect, useState } from "react";
import { Cloud, Eye, EyeOff, KeyRound, Save, X } from "lucide-react";
import { AppSettings } from "../types/trading";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSave: (next: AppSettings, triggerSync: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(settings);
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="터미널 설정"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#111827] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h2 className="text-sm font-bold text-slate-100">터미널 & AI 설정</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="설정 닫기"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {/* Gemini API Key */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0b0f19] p-3.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-200">
              <KeyRound className="h-4 w-4 text-cyan-400" />
              <span>Gemini AI 프롬프트 설정</span>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                Gemini API Key (로컬에만 저장됩니다)
              </label>
              <div className="relative">
                <input
                  type={showKey ? "text" : "password"}
                  value={draft.geminiApiKey}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, geminiApiKey: e.target.value }))
                  }
                  placeholder="AIza..."
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] py-2 pl-3 pr-9 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label="API 키 표시 전환"
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-400">
                사용할 Gemini 모델
              </label>
              <select
                value={draft.geminiModel}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, geminiModel: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="gemini-2.5-flash">gemini-2.5-flash (빠른 분석 추천)</option>
                <option value="gemini-2.5-pro">gemini-2.5-pro (심층 추론)</option>
                <option value="gemini-2.0-flash">gemini-2.0-flash</option>
              </select>
            </div>
          </div>

          {/* Cloud Model Sync Repo */}
          <div className="space-y-2 rounded-xl border border-slate-800 bg-[#0b0f19] p-3.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-200">
              <Cloud className="h-4 w-4 text-emerald-400" />
              <span>24시간 클라우드 학습 모델 저장소 (GitHub)</span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="mb-1 block text-[11px] text-slate-400">
                  GitHub Repository (owner/repo)
                </label>
                <input
                  type="text"
                  value={draft.cloudRepo}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, cloudRepo: e.target.value }))
                  }
                  placeholder="username/crypto-ai-trader"
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Branch</label>
                <input
                  type="text"
                  value={draft.cloudBranch}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, cloudBranch: e.target.value }))
                  }
                  placeholder="main"
                  className="w-full rounded-lg border border-slate-700 bg-[#111827] px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            취소
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft, false);
              onClose();
            }}
            className="flex items-center gap-1.5 rounded-lg bg-slate-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-600"
          >
            <Save className="h-3.5 w-3.5" />
            <span>저장</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft, true);
              onClose();
            }}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:brightness-110"
          >
            <Cloud className="h-3.5 w-3.5" />
            <span>저장 및 모델 Sync</span>
          </button>
        </div>
      </div>
    </div>
  );
};
