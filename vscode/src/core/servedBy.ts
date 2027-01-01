// Which model really answered. The gateway hands a question to a backup when
// the model asked for is down, and its reply names that one; dsh keeps the name
// in its session log ("responseModel", only when it is not the one asked for).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as zlib from "node:zlib";

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const NAMED = /"responseModel":"([^"\\]{1,200})"/g;
type Open = (b: Buffer) => Buffer;

// Where this agent keeps its sessions: as it was told, or MaQI's place.
const homes = (told: Record<string, string>): string[] =>
  [told.MAQI_DSH_HOME, told.DSH_HOME, `/var/lib/maqi/jupyter/${process.env.USER}/dsh-editor`].filter((h): h is string => !!h);

// The backup that answered last since then, or "". A log is frames added one
// after the other: read from its end, back to what was written before.
export function servedBy(told: Record<string, string>, session: string, since: number): string {
  const open = (zlib as { zstdDecompressSync?: Open }).zstdDecompressSync;
  if (!open || !/^[\w-]+$/.test(session)) return "";
  for (const home of homes(told)) {
    try {
      const log = find(join(home, "sessions"), session);
      if (log) return last(log, since, open);
    } catch { /* no such home: the next one */ }
  }
  return "";
}

function find(root: string, session: string): Buffer | undefined {
  for (const folder of readdirSync(root)) {
    try {
      const dir = join(root, folder, session), file = readdirSync(dir).find((f) => /^session\.v\d+\.jsonl\.zstd$/.test(f));
      if (file) return readFileSync(join(dir, file));
    } catch { /* not in this folder */ }
  }
  return undefined;
}

function last(log: Buffer, since: number, open: Open): string {
  const upTo = (at: number, end: number) => { try { const t = open(log.subarray(at, end)).toString("utf8"); return t.endsWith("\n") ? t : undefined; } catch { return undefined; } };   // a cut frame may open, without its end
  // A start that does not open is those four bytes inside a frame, or a last
  // frame still being written: the one before it ends after it, or at it.
  for (let end = log.length, bad = end, at = log.lastIndexOf(MAGIC); at >= 0; at = at ? log.lastIndexOf(MAGIC, at - 1) : -1) {
    const text = upTo(at, end) ?? upTo(at, bad);
    if (text === undefined) { bad = at; continue; }
    end = bad = at;
    const lines = text.split("\n").filter((l) => Number(l.match(/"time":(\d+)/)?.[1] ?? 0) >= since);
    if (!lines.length) return "";
    const named = [...lines.join("\n").matchAll(NAMED)].at(-1)?.[1];
    if (named) return named;
  }
  return "";
}
