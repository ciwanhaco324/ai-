const CHOSUNG_LIST = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];

const CHOSUNG_SET = new Set(CHOSUNG_LIST);

export function extractChosung(text: string): string {
  let result = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const index = Math.floor((code - 0xac00) / 588);
      result += CHOSUNG_LIST[index] ?? ch;
    } else if (CHOSUNG_SET.has(ch)) {
      result += ch;
    } else if (!/\s/.test(ch)) {
      result += ch.toLowerCase();
    }
  }
  return result;
}

export function isChosungQuery(query: string): boolean {
  const compact = query.replace(/\s+/g, "");
  if (!compact) return false;
  return Array.from(compact).every((ch) => CHOSUNG_SET.has(ch));
}

export function matchesKoreanSearch(targetText: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const compactTarget = targetText.toLowerCase().replace(/\s+/g, "");
  const compactQuery = q.replace(/\s+/g, "");

  if (compactTarget.includes(compactQuery)) {
    return true;
  }

  if (isChosungQuery(compactQuery)) {
    const chosungTarget = extractChosung(targetText);
    return chosungTarget.includes(compactQuery);
  }

  return false;
}
