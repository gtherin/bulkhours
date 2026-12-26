// What was said in this person's chats, searched as they type (owner,
// 2026-12-24): their questions and the answers, not the thinking nor what
// commands printed. Every word must be in the same message; "in quotes", as
// written. Case and accents do not count.
import type { Transcript } from "./transcript.ts";

export type Said = { at: number; kind: "user" | "agent"; text: string; plain: string; when?: number; by?: string };
export type Found = Said & { file: string; title: string; excerpt: string };
export type Searched = { file: string; title: string; updated: number; said: Said[] };

// One character for one, so a place in it is a place in the text.
export function plainOf(text: string): string {
  return text.normalize("NFC").replace(/[^\x00-\x7f]/g, (c) => (c.normalize("NFD")[0].toLowerCase()[0])).toLowerCase();
}

export function wordsOf(typed: string): string[] {
  const words = [...plainOf(typed).matchAll(/"([^"]+)"?|[^\s"]+/g)].map((m) => (m[1] ?? m[0]).trim()).filter(Boolean);
  return words.join("").length < 2 ? [] : words;
}

export function saidIn(transcript: Transcript): Said[] {
  const out: Said[] = [];
  let asked: { at?: number; done?: number } = {};
  transcript.forEach((e, at) => {
    if (e.kind === "user") asked = e;
    if (e.kind !== "user" && e.kind !== "agent") return;
    const text = e.text.normalize("NFC"), when = e.kind === "user" ? asked.at : asked.done ?? asked.at;
    out.push({ at, kind: e.kind, text, plain: plainOf(text), ...(when ? { when } : {}), ...(e.kind === "user" && e.by ? { by: e.by } : {}) });
  });
  return out;
}

const BEFORE = 30, LONG = 140;
function around(s: Said, words: string[]): string {
  const from = Math.max(0, Math.min(...words.map((w) => s.plain.indexOf(w))) - BEFORE);
  const start = from ? s.text.indexOf(" ", from) + 1 || from : 0;
  const cut = (start - from > BEFORE ? from : start);
  return `${cut ? "…" : ""}${s.text.slice(cut, cut + LONG).replace(/\s+/g, " ").trim()}${cut + LONG < s.text.length ? "…" : ""}`;
}

// Newest first; `more`: how many were left out.
export function search(chats: Searched[], typed: string, max = 60): { found: Found[]; more: number } {
  const words = wordsOf(typed);
  if (!words.length) return { found: [], more: 0 };
  const all = chats.flatMap((c) => c.said.filter((s) => words.every((w) => s.plain.includes(w))).map((s) => ({ s, c, when: s.when ?? c.updated })))
    .sort((a, b) => b.when - a.when || b.s.at - a.s.at);
  return { found: all.slice(0, max).map(({ s, c, when }) => ({ ...s, when, file: c.file, title: c.title, excerpt: around(s, words) })), more: Math.max(0, all.length - max) };
}
