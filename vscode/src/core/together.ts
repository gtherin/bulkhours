// A shared chat several people write in (owner, 2026-12-23: "the share can
// also be edit for the chat"). One request at a time, each answered by the
// assistant of who asked: their account, folder, permissions and budget.
//   <share>/turns/<n>.jsonl   {"t":"by","by":"carla"}, then the turn's lines
// Creating the file IS taking the turn: it succeeds for one person only. The
// folder is sticky, so nobody changes another's turn, and a turn counts only
// if the account that wrote it is the owner or was given the right to write.
// Each person's own record holds everybody's turns, marked {"t":"turn"}: the
// owner's record, shared with the rest, brings latecomers up to date.
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, unlinkSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { turnLines, type Conversation, type Line } from "./conversationStore.ts";
import { EVERYONE, put, table, turnsDir, withoutKeys, type Me, type Share } from "./sharing.ts";
import type { Transcript } from "./transcript.ts";

export type Turn = { n: number; by: string; file: string; ended: boolean; touched: number; lines: Line[] };

// Who asks says so again every half minute; silent for longer, they are gone.
export const BEAT_MS = 30_000;
const GONE_MS = 180_000;
const MAX_BYTES = 20e6;
const TURN = /^(\d{4,})\.jsonl$/;
const SAID = new Set(["prompt", "update", "stop"]);

export const mayWrite = (s: Share, who: string): boolean => s.mine || s.writers.includes(EVERYONE) || s.writers.includes(who);

const names = (s: Share): string[] => { try { return readdirSync(turnsDir(s)).filter((f) => TURN.test(f)); } catch { return []; } };
const numberOf = (name: string): number => Number(TURN.exec(name)![1]);

export function turnsOf(s: Share, etc = "/etc"): Turn[] {
  const accounts = table(join(etc, "passwd"));
  return names(s).flatMap((name): Turn[] => {
    const file = join(turnsDir(s), name);
    try {
      const st = lstatSync(file);
      if (!st.isFile() || st.size > MAX_BYTES) return [];
      const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      // The name a turn gives itself is taken only if it is its account's.
      const by = lines[0]?.t === "by" ? lines[0].by : accounts.find((a) => Number(a[2]) === st.uid)?.[0];
      if (!accounts.some((a) => a[0] === by && Number(a[2]) === st.uid) || !(by === s.owner || mayWrite({ ...s, mine: false }, by))) return [];
      const said = lines.filter((l) => SAID.has(l?.t)) as Line[];
      return [{ n: numberOf(name), by, file, lines: said, touched: st.mtimeMs, ended: said.some((l) => l.t === "stop") || Date.now() - st.mtimeMs > GONE_MS }];
    } catch { return []; }
  }).sort((a, b) => a.n - b.n);
}

export const askingNow = (s: Share, etc?: string): Turn | undefined => turnsOf(s, etc).find((t) => !t.ended);

// The turns after `after`, as lines of a record: those the owner's record
// holds, then those it has not taken in yet. `running` adds the one under way.
export function since(s: Share, after: number, etc?: string, running = false): { n: number; by: string; lines: Line[] }[] {
  const held = turnLines(s.file), last = held.at(-1)?.n ?? 0;
  return [...held, ...turnsOf(s, etc).filter((t) => t.n > last && (t.ended || running))].filter((t) => t.n > after)
    .map(({ n, by, lines }) => ({ n, by, lines: lines.map((l) => ownIds(l, n)) }));
}

// Two assistants may give their calls the same id: the turn's number tells them apart.
function ownIds(l: Line, n: number): Line {
  if (l.t !== "update" || !("toolCallId" in l.update) || l.update.toolCallId.startsWith(`${n}:`)) return l;
  return { ...l, update: { ...l.update, toolCallId: `${n}:${l.update.toolCallId}` } };
}

// What the others said since this record's last turn, written in it.
export function takeIn(s: Share, record: Conversation, after: number, etc?: string): number {
  const news = since(s, after, etc);
  for (const { n, by, lines } of news) {
    record.asked(n, by);
    record.append(lines.some((l) => l.t === "stop") ? lines : [...lines, { t: "stop", reason: "cancelled" }]);
  }
  return news.length;
}

// The turn is taken, or who has it.
export function claim(s: Share, me: Me, after: number, question: Line, etc?: string): { n: number } | { busy: string } {
  const other = askingNow(s, etc);
  if (other) return { busy: other.by };
  const n = Math.max(after, turnLines(s.file).at(-1)?.n ?? 0, ...names(s).map(numberOf)) + 1;
  try { closeSync(openSync(fileOf(s, n), "wx", 0o640)); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return { busy: askingNow(s, etc)?.by ?? "?" };
  }
  tell(s, me, n, [question]);
  return { n };
}

const fileOf = (s: Share, n: number): string => join(turnsDir(s), `${String(n).padStart(4, "0")}.jsonl`);

function tell(s: Share, me: Me, n: number, lines: Line[]): void {
  const text = (some: Line[]) => withoutKeys([{ t: "by", by: me.username }, ...some].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const all = text(lines);
  // Past what a reader takes: the words, without the tools' output.
  put(fileOf(s, n), Buffer.byteLength(all) <= MAX_BYTES ? all : text(lines.filter((l) => l.t !== "update" || l.update.sessionUpdate === "agent_message_chunk")));
}

export function beat(s: Share, n: number): void {
  try { utimesSync(fileOf(s, n), new Date(), new Date()); } catch { /* no longer shared */ }
}

// The answer joins the chat. A turn that never reached the assistant is given back.
export function finish(s: Share, me: Me, n: number, record: Conversation | undefined): void {
  const mine = record && turnLines(record.file).find((t) => t.n === n);
  if (mine) return tell(s, me, n, mine.lines);
  try { unlinkSync(fileOf(s, n)); } catch { /* no longer shared */ }
}

// What the others asked after this person's last question: their assistant has not seen it.
export function unheard(t: Transcript, me: string): Transcript {
  const mine = t.reduce((at, e, i) => (e.kind === "user" && (!e.by || e.by === me) ? i : at), -1);
  const next = t.findIndex((e, i) => i > mine && e.kind === "user");
  return next < 0 ? [] : t.slice(next);
}

export const sameShare = (a: string, b: string): boolean => dirname(a) === dirname(b);   // its file follows its name
