// A shared chat several people write in (owner, 2026-12-23: "the share can
// also be edit for the chat"). One request at a time, each answered by the
// assistant of who asked: their account, folder, permissions and budget.
//   <share>/turns/<n>.jsonl   {"t":"by","by":"carla"}, then the turn's lines
//   <share>/turns/<n>.html, <n>.py   the chat's dashboard, if that turn changed it
//   <share>/turns/waiting-<uid>-<window>.json   what someone will ask next
// All sealed with the share's key (sharing.ts). Creating the file IS taking the
// turn: it succeeds for one person only. The folder is sticky, so nobody
// changes another's turn, and a turn counts only if the account that wrote it
// is the owner or was given the right to edit.
// Each person's own record holds everybody's turns, marked {"t":"turn"}: the
// owner's record, shared with the rest, brings latecomers up to date.
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { promptImages, promptText, turnLines, type Conversation, type Line } from "./conversationStore.ts";
import { accounts, BUILD, DASHBOARD, givePageIn, openIn, pageIn, PARTS, putIn, takeFrom, turnsDir, withoutKeys, type Me, type Share } from "./sharing.ts";
import { addUserPrompt, applyUpdate, type Transcript } from "./transcript.ts";
import { realPlace } from "./workingFolder.ts";

export type Turn = { n: number; by: string; file: string; ended: boolean; touched: number; lines: Line[] };

// Who asks gives what their assistant has said so far, and says they are still
// there; silent for longer, they are gone.
export const LIVE_MS = 1_000;
const GONE_MS = 180_000;
const MAX_BYTES = 20e6;
const TURN = /^(\d{4,9})\.jsonl$/;
const SAID = new Set(["prompt", "update", "stop"]);

export const mayWrite = (s: Share, who: string): boolean => s.mine || s.writers.includes(who);

const names = (s: Share): string[] => { try { return readdirSync(turnsDir(s)).filter((f) => TURN.test(f)); } catch { return []; } };
const numberOf = (name: string): number => Number(TURN.exec(name)![1]);

export function turnsOf(s: Share, etc = "/etc"): Turn[] {
  const known = accounts(etc);
  return names(s).flatMap((name): Turn[] => {
    const file = join(turnsDir(s), name);
    try {
      const st = lstatSync(file);
      if (!st.isFile() || st.size > MAX_BYTES) return [];
      const text = st.size ? openIn(s, file)?.toString("utf8") : "";   // just taken: nothing in it yet
      if (text === undefined) return [];
      const lines = text.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      // The name a turn gives itself is taken only if it is its account's.
      const by = lines[0]?.t === "by" ? lines[0].by : known.find((a) => a.uid === st.uid)?.name ?? "";
      if (!known.some((a) => a.name === by && a.uid === st.uid) || !(by === s.owner || mayWrite({ ...s, mine: false }, by))) return [];
      const said = lines.filter((l) => SAID.has(l?.t)) as Line[];
      return [{ n: numberOf(name), by, file, lines: said, touched: st.mtimeMs, ended: said.some((l) => l.t === "stop") || Date.now() - st.mtimeMs > GONE_MS }];
    } catch { return []; }
  }).sort((a, b) => a.n - b.n);
}

export const askingNow = (s: Share, etc?: string): Turn | undefined => turnsOf(s, etc).find((t) => !t.ended);

// What each person will ask once it is their turn, told to the others: one file
// per window, touched while it is open.
export type Waiting = { by: string; text: string; at: number; images: number };
const WAITING = /^waiting-(\d+)-[0-9a-f]+\.json$/, WINDOW = randomUUID().slice(0, 8), LEFT_MS = 30_000;
const myWaiting = (s: Share, me: Me): string => join(turnsDir(s), `waiting-${me.uid}-${createHash("sha256").update(WINDOW + me.username).digest("hex").slice(0, 8)}.json`);

export function sayWaiting(s: Share, me: Me, list: Omit<Waiting, "by">[]): void {
  const file = myWaiting(s, me);
  if (list.length) putIn(s, file, withoutKeys(JSON.stringify({ by: me.username, list: list.map(({ text, at, images }) => ({ text, at, images })) })));
  else if (existsSync(file)) unlinkSync(file);
}

export function waitingIn(s: Share, me: Me, etc = "/etc"): Waiting[] {
  const known = accounts(etc);
  let files: string[] = [];
  try { files = readdirSync(turnsDir(s)).filter((f) => WAITING.test(f)).map((f) => join(turnsDir(s), f)); } catch { /* no longer shared */ }
  return files.filter((f) => f !== myWaiting(s, me)).flatMap((file): Waiting[] => {
    try {
      const st = lstatSync(file);
      if (Date.now() - st.mtimeMs > LEFT_MS) { if (st.uid === me.uid) unlinkSync(file); return []; }
      if (!st.isFile() || st.size > MAX_BYTES) return [];
      const { by, list } = JSON.parse(openIn(s, file)!.toString("utf8")) as { by: string; list: Waiting[] };
      if (!known.some((a) => a.name === by && a.uid === st.uid) || !(by === s.owner || mayWrite({ ...s, mine: false }, by))) return [];
      return list.map((w) => ({ by, text: String(w.text), at: Number(w.at) || 0, images: Number(w.images) || 0 }));
    } catch { return []; }
  }).sort((a, b) => a.at - b.at);
}

// The turns after `after`, as lines of a record: those the owner's record
// holds, then those it has not taken in yet. `running` adds the one under way.
export function since(s: Share, after: number, etc?: string, running = false): { n: number; by: string; lines: Line[] }[] {
  // One still being answered is told by its own file, not by a record.
  const held = turnLines(s.file).filter((t) => t.lines.some((l) => l.t === "stop")), last = held.at(-1)?.n ?? 0;
  return [...held, ...turnsOf(s, etc).filter((t) => t.n > last && (t.ended || running))].filter((t) => t.n > after)
    .map(({ n, by, lines }) => ({ n, by, lines: lines.map((l) => ownIds(l, n)) }));
}

// Two assistants may give their calls the same id: the turn's number tells them apart.
function ownIds(l: Line, n: number): Line {
  if (l.t !== "update" || !("toolCallId" in l.update) || l.update.toolCallId.startsWith(`${n}:`)) return l;
  return { ...l, update: { ...l.update, toolCallId: `${n}:${l.update.toolCallId}` } };
}

// What the others said since this record's last turn, written in it. One
// another window of this person wrote there already is only counted.
export function takeIn(s: Share, record: Conversation, after: number, etc?: string): number {
  const news = since(s, after, etc), had = new Set(turnLines(record.file).map((t) => t.n));
  for (const { n, by, lines } of news.filter((t) => !had.has(t.n))) {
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
  try { closeSync(openSync(fileOf(s, n), "wx", 0o644)); } catch (e) {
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
  putIn(s, fileOf(s, n), Buffer.byteLength(all) <= MAX_BYTES ? all : text(lines.filter((l) => l.t !== "update" || l.update.sessionUpdate === "agent_message_chunk")));
}

// So far, for the others to follow (owner, 2026-12-23: "that changes does not
// update mine ?"); returns what was told, to tell it once.
// A long answer is written whole each time: told less often when that is slow.
let rest = 0;
export function soFar(s: Share, me: Me, n: number, lines: Line[], told: string): string {
  const began = Date.now(), now = JSON.stringify(lines);
  if (now === told) { beat(s, n); return now; }
  if (began < rest) return told;
  try { tell(s, me, n, lines); } catch { /* no longer shared */ }
  rest = Date.now() + 20 * (Date.now() - began);
  return now;
}

// Changes when anyone says something in it: cheap to look at every second.
export const pulse = (s: Share): string => { try {
  return readdirSync(turnsDir(s)).map((f) => { const st = statSync(join(turnsDir(s), f), { throwIfNoEntry: false }); return `${f}:${st?.size}:${st && f.startsWith("waiting-") ? 0 : st?.mtimeMs}`; }).join("|");
} catch { return ""; } };

export const entriesOf = (turn: Turn): Transcript => turn.lines.reduce<Transcript>((all, l) => (l.t === "prompt" ? addUserPrompt(all, promptText(l.content), promptImages(l.content), turn.by, l)
  : l.t === "update" ? applyUpdate(all, l.update) : all), []);

export function beat(s: Share, n: number): void {
  try { utimesSync(fileOf(s, n), new Date(), new Date()); } catch { /* no longer shared */ }
}

// The answer joins the chat. A turn that never reached the assistant is given back.
export function finish(s: Share, me: Me, n: number, record: Conversation | undefined): void {
  const mine = record && turnLines(record.file).find((t) => t.n === n);
  if (mine) return tell(s, me, n, mine.lines);
  try { unlinkSync(fileOf(s, n)); } catch { /* no longer shared */ }
}

// The chat's dashboard, one page for everybody in it: the version written last,
// by its owner or in a turn of someone who may edit.
type Page = { file: string; by: string; at: number };
function pageNow(s: Share, etc?: string): Page | undefined {
  const turns = turnsOf(s, etc).map((x): [string, string] => [x.file.replace(/jsonl$/, "html"), x.by]);
  const owner = lstatSync(s.place).uid;
  return ([[pageIn(s), s.owner], ...turns] as [string, string][]).flatMap(([file, by]): Page[] => {
    const st = lstatSync(file, { throwIfNoEntry: false });
    const uid = file === pageIn(s) ? owner : lstatSync(file.replace(/html$/, "jsonl"), { throwIfNoEntry: false })?.uid;
    return st?.isFile() && st.uid === uid && st.size <= MAX_BYTES ? [{ file, by, at: st.mtimeMs }] : [];
  }).sort((a, b) => b.at - a.at)[0];
}

// Given with the turn that changed it; this person's earlier versions go.
export function givePage(s: Share, n: number, dir: string, since: number): void {
  const page = join(dir, DASHBOARD), build = join(dir, "build.py");
  if (s.mine || !((statSync(page, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= since)) return;
  const to = fileOf(s, n), uid = lstatSync(to).uid;
  for (const f of readdirSync(turnsDir(s)).filter((x) => /^\d+\.(html|py|page\.html|data\.json)$/.test(x)).map((x) => join(turnsDir(s), x))) if (lstatSync(f).uid === uid) unlinkSync(f);
  if (existsSync(build)) givePageIn(s, build, to.replace(/jsonl$/, "py"));
  for (const f of PARTS) if (existsSync(join(dir, f))) givePageIn(s, join(dir, f), to.replace(/jsonl$/, f));
  givePageIn(s, page, to.replace(/jsonl$/, "html"));
}

// This person's copy brought up to the last version, the one it replaces kept
// beside it; who changed it, when it is another page than theirs. The recipe
// comes along and is never run by itself.
export function takePage(s: Share, dir: string, etc?: string): string {
  const p = pageNow(s, etc), page = join(dir, DASHBOARD), had = statSync(page, { throwIfNoEntry: false });
  if (!p || (had && had.mtimeMs >= p.at)) return "";
  const now = openIn(s, p.file);
  if (!now) return "";
  mkdirSync(dir, { recursive: true });
  if (had && readFileSync(page).equals(now)) { utimesSync(page, new Date(), new Date(p.at)); return ""; }
  const owners = p.file === pageIn(s), recipe = owners ? join(s.place, BUILD) : p.file.replace(/html$/, "py"), st = lstatSync(recipe, { throwIfNoEntry: false });
  if (had) renameSync(page, join(dir, "dashboard.previous.html"));
  if (st?.isFile() && st.uid === lstatSync(p.file).uid && !(owners && s.mine)) {
    // The owner's stays: theirs would run with the owner's access, so it is
    // laid beside it, to be read.
    if (s.mine) takeFrom(s, recipe, join(dir, PROPOSED));
    else {
      if (existsSync(join(dir, "build.py"))) renameSync(join(dir, "build.py"), join(dir, "build.previous.py"));
      takeFrom(s, recipe, join(dir, "build.py"));
    }
  }
  // Its drawing and numbers too: text put into the page, which is shown apart.
  for (const f of PARTS) {
    const from = owners ? join(s.place, f) : p.file.replace(/html$/, f), mine = join(dir, f), its = lstatSync(from, { throwIfNoEntry: false });
    const content = its?.isFile() && its.uid === lstatSync(p.file).uid && its.size <= MAX_BYTES ? openIn(s, from) : undefined;
    if (!content || (existsSync(mine) && readFileSync(mine).equals(content))) continue;
    if (existsSync(mine)) renameSync(mine, join(dir, f.replace(".", ".previous.")));
    takeFrom(s, from, mine);
  }
  takeFrom(s, p.file, page);
  return p.by;
}

// What the others asked after this person's last question: their assistant has not seen it.
export function unheard(t: Transcript, me: string): Transcript {
  const mine = t.reduce((at, e, i) => (e.kind === "user" && (!e.by || e.by === me) ? i : at), -1);
  const next = t.findIndex((e, i) => i > mine && e.kind === "user");
  return next < 0 ? [] : t.slice(next);
}

export const PROPOSED = "build.proposed.txt";   // a colleague's build.py, under a name nothing runs

// The chat this record is a side of, if several write in it and this person may.
export const togetherIn = (shares: Share[], record: string, shared: string, me: Me): Share | undefined => shares.find((s) => s.writers.length > 0
  && (s.mine ? s.source === realPlace(record) : shared !== "" && sameShare(s.file, shared) && mayWrite(s, me.username)));

export const sameShare = (a: string, b: string): boolean => dirname(a) === dirname(b);   // its file follows its name
