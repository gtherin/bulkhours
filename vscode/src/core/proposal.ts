// What an edit would change, worked out before it is allowed: the text a
// person reads in the question (owner, 2026-12-24: "showing changes before
// they're applied"). Told from the call's own arguments and the file as it is
// now; what cannot be told exactly is shown as the agent said it.
import { readFileSync, statSync } from "node:fs";
import type { Diff } from "./transcript.ts";

export type Row = { sign: " " | "-" | "+"; text: string };
export type Hunk = { line: number; rows: Row[] };
// `whole`: `before` and `after` are the file's full text, `before` null for a
// file not made yet. Otherwise only the passage the agent named.
export type Proposed = { path: string; before: string | null; after: string; whole: boolean };

const MAX_BYTES = 2 << 20, CONTEXT = 3, MAX_ROWS = 300, MAX_CELLS = 4_000_000;

// null: no such file; undefined: not a text one shows.
export function textNow(path: string): string | null | undefined {
  try {
    if (statSync(path).size > MAX_BYTES) return undefined;
    const text = readFileSync(path, "utf8");
    return text.includes("\0") ? undefined : text;
  } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined; }
}

const str = (raw: unknown, ...keys: string[]): string | undefined => {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  return keys.map((k) => o[k]).find((v): v is string => typeof v === "string");
};

function replaced(now: string, from: string, to: string, all: boolean): string | undefined {
  // The file may end its lines in CRLF where the agent wrote LF.
  if (!now.includes(from) && now.includes("\r\n")) { from = from.replace(/\r?\n/g, "\r\n"); to = to.replace(/\r?\n/g, "\r\n"); }
  return from && now.includes(from) ? (all ? now.split(from).join(to) : now.replace(from, () => to)) : undefined;
}

// `files`: the real places the call edits. `diffs`: the ones the agent sent.
export function proposed(raw: unknown, files: string[], diffs: Diff[], place: (path: string) => string): Proposed[] {
  const from = str(raw, "old_string", "old_str"), to = str(raw, "new_string", "new_str") ?? "", content = str(raw, "content", "file_text");
  if (files.length === 1 && (from !== undefined || content !== undefined)) {
    const path = files[0], now = textNow(path);
    if (content !== undefined) return [{ path, before: now ?? null, after: content, whole: now !== undefined }];
    const after = typeof now === "string" ? replaced(now, from!, to, (raw as { replace_all?: unknown }).replace_all === true) : undefined;
    return [after === undefined ? { path, before: from!, after: to, whole: false } : { path, before: now!, after, whole: true }];
  }
  const said = diffs.map((d): Proposed => {
    const path = place(d.path), now = textNow(path);
    if (d.oldText === null || d.oldText === now) return { path, before: now ?? null, after: d.newText, whole: now !== undefined };
    // Several passages of one file: each shown as said.
    const after = typeof now === "string" && diffs.filter((x) => x.path === d.path).length === 1 ? replaced(now, d.oldText, d.newText, false) : undefined;
    return after === undefined ? { path, before: d.oldText, after: d.newText, whole: false } : { path, before: now!, after, whole: true };
  });
  if (said.length) return said;
  const patch = str(raw, "patch", "input", "diff");
  return patch && files.length ? [{ path: files[0], before: null, after: patch, whole: false }] : [];
}

const linesOf = (text: string | null): string[] => text ? text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : [];

// The rows of the middle, by longest common subsequence; too large, all goes
// and all comes.
function rowsOf(a: string[], b: string[]): Row[] {
  const gone = (l: string): Row => ({ sign: "-", text: l }), come = (l: string): Row => ({ sign: "+", text: l });
  if (!a.length || !b.length || a.length * b.length > MAX_CELLS) return [...a.map(gone), ...b.map(come)];
  const w = b.length + 1, best = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    best[i * w + j] = a[i] === b[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
  }
  const rows: Row[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { rows.push({ sign: " ", text: a[i++] }); j++; }
    else if (j >= b.length || (i < a.length && best[(i + 1) * w + j] >= best[i * w + j + 1])) rows.push(gone(a[i++]));
    else rows.push(come(b[j++]));
  }
  return rows;
}

// What differs, a few lines around it; `more`: rows left out.
export function hunksOf(before: string | null, after: string): { hunks: Hunk[]; added: number; removed: number; more: number } {
  const a = linesOf(before), b = linesOf(after);
  let top = 0, end = 0;
  while (top < Math.min(a.length, b.length) && a[top] === b[top]) top++;
  while (end < Math.min(a.length, b.length) - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const first = Math.max(0, top - CONTEXT), same = (l: string): Row => ({ sign: " ", text: l });
  const rows = [...a.slice(first, top).map(same), ...rowsOf(a.slice(top, a.length - end), b.slice(top, b.length - end)), ...a.slice(a.length - end, a.length - end + CONTEXT).map(same)];
  const near = rows.map(() => false);
  rows.forEach((r, i) => { if (r.sign !== " ") near.fill(true, Math.max(0, i - CONTEXT), i + CONTEXT + 1); });
  const hunks: Hunk[] = [];
  let line = first + 1, shown = 0, more = 0;
  rows.forEach((r, i) => {
    if (near[i] && shown >= MAX_ROWS) more++;
    else if (near[i]) {
      if (!near[i - 1]) hunks.push({ line, rows: [] });
      hunks[hunks.length - 1].rows.push(r);
      shown++;
    }
    if (r.sign !== "-") line++;
  });
  const count = (sign: string) => rows.filter((r) => r.sign === sign).length;
  return { hunks, added: count("+"), removed: count("-"), more };
}
