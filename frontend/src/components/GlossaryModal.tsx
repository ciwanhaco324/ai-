import React, { useMemo, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import glossaryData from "../data/glossary.json";
import { GlossaryTerm } from "../types/trading";
import { matchesKoreanSearch } from "../utils/koreanSearch";

interface GlossaryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const TERMS = glossaryData as GlossaryTerm[];

export const GlossaryModal: React.FC<GlossaryModalProps> = ({ isOpen, onClose }) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("전체");

  const categories = useMemo(() => {
    const uniq = Array.from(new Set(TERMS.map((t) => t.category)));
    return ["전체", ...uniq];
  }, []);

  const filtered = useMemo(() => {
    return TERMS.filter((item) => {
      if (category !== "전체" && item.category !== category) {
        return false;
      }
      if (!query.trim()) return true;
      return (
        matchesKoreanSearch(item.term, query) ||
        matchesKoreanSearch(item.english, query) ||
        matchesKoreanSearch(item.summary, query)
      );
    });
  }, [category, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="차트 & 트레이딩 용어사전"
    >
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-[#111827] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100">
                암호화폐 차트 & 선물 용어사전 ({TERMS.length}선)
              </h2>
              <p className="text-[11px] text-slate-400">
                일반 검색 및 초성 검색 지원 (예: ㄱㅈㅊㅅ → 강제청산, ㅈㅈㅅ → 지지선)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & Category Filters */}
        <div className="space-y-2.5 border-b border-slate-800 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="용어, 영문명 또는 초성 입력 (예: 볼린저, ㄱㅈㅊㅅ, RSI)..."
              data-testid="glossary-search-input"
              className="w-full rounded-xl border border-slate-700 bg-[#0b0f19] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  category === cat
                    ? "bg-cyan-500 text-slate-950 font-bold"
                    : "bg-[#0b0f19] text-slate-400 hover:text-slate-200"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Terms List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              &quot;{query}&quot;에 해당하는 용어를 찾지 못했습니다.
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                data-testid="glossary-term-card"
                className="rounded-xl border border-slate-800 bg-[#0b0f19] p-3.5"
              >
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2">
                    <h3 className="text-sm font-bold text-slate-100">{item.term}</h3>
                    <span className="text-[11px] font-mono text-slate-400">
                      {item.english}
                    </span>
                  </div>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-cyan-300">
                    {item.category}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-300">{item.summary}</p>
                <div className="mt-2 rounded-lg bg-cyan-950/25 px-2.5 py-1.5 text-[11px] text-cyan-200/90">
                  실전 팁: {item.tip}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
