import type { Term } from "./termBrowser";

export function additions(terms: string[], input: string, json: boolean) {
  const values: unknown = json
    ? JSON.parse(input.replace(/^\uFEFF/, ""))
    : input.split(/\r?\n/);
  if (!Array.isArray(values) || !values.every((v) => typeof v === "string"))
    throw new Error("请选择每行一词的 TXT 或字符串数组格式的 JSON。");
  const seen = new Set(terms.map((t) => t.toLowerCase()));
  const result: string[] = [];
  for (const item of values) {
    const term = item.trim();
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    if (Array.from(term).length > 100 || /[<>\r\n]/.test(term))
      throw new Error("术语限 100 个字符，不能包含尖括号或换行。");
    seen.add(key);
    result.push(term);
  }
  if (result.length + terms.length > 100)
    throw new Error("合并后超过 100 个术语，请先精简词表。");
  return result;
}

export function conflicts(entries: Term[]) {
  const names = new Map<string, Set<string>>();
  for (const entry of entries) {
    for (const name of [entry.term, ...(entry.aliases ?? [])]) {
      const key = name.trim().toLowerCase();
      const translations = names.get(key) ?? new Set<string>();
      translations.add(entry.translation.trim());
      names.set(key, translations);
    }
  }
  return [...names].filter(([, translations]) => translations.size > 1);
}

export function stale(updatedAt: string, now: number) {
  return now - Date.parse(updatedAt) >= 90 * 86400000;
}

export function hitCount(term: string, sources: string[]) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const boundary = "[^a-z0-9_]";
  const pattern = new RegExp(
    "(?:^|" + boundary + ")" + escaped + "(?=$|" + boundary + ")",
    "iu",
  );
  return sources.filter((text) => pattern.test(text)).length;
}
