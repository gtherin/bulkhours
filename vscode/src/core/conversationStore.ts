// The conversation record Gateka keeps, whatever agent answers (architect
// 2026-11-10 26f2ee; ADR-0223 "client-side agent conversation record").
//
// Each agent saves its own sessions in its own format (dsh in $DSH_HOME,
// Claude Code in ~/.claude...): switching agent would lose them. This record
// is ACP's own wire shape - the student's prompt blocks and the agent's
// session/update notifications - so any agent's conversation reads back the
// same, and a new agent can be handed the conversation so far.
//
//   <state>/conversations/<project hash>/<time>-<id>.jsonl
//     {"t":"header","v":1,"agent","session","model","school","cwd","created"}
//     {"t":"prompt","content":[...]}        one per question
//     {"t":"update","update":{...}}         one per message, tool or plan
//     {"t":"stop","reason":"end_turn"}      one per turn
//     {"t":"session",...}                   when another agent session takes over
//     {"t":"title","title":"..."}           when the student names it
//     {"t":"name","name":"..."}             the session's name (see below)
//
// A SESSION NAME (owner, 2026-11-12; architect 6e5893) is the conversation's
// key for what lives outside the record: its run directory
// <state>/sessions/<name>/ and, there, session.json for monitoring pages.
// A slug, claimed by creating that directory, written once (the header of a
// new record, a {"t":"name"} line for an older one), never rewritten. Several
// records may carry one name: they are one session.
//
// Compact: streamed chunks are joined into one message, a tool is written in
// its final state. Private: folder 0700, files 0600 (a shared GPU machine
// holds many students), never in the project (it may be shared or in git),
// never synced. Pruned after a retention.
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { ContentBlock, SessionUpdate } from "@agentclientprotocol/sdk";
import { inside } from "./workingFolder.ts";
import { addUserPrompt, answered, applyUpdate, type Entry, type Transcript } from "./transcript.ts";

// Where conversations, sessions and the agents' own files live. One rule,
// XDG (owner, 2026-11-12: "use the .local as behaviour"):
//   $XDG_STATE_HOME/<name>, i.e. ~/.local/state/<name>
// where <name> is the variant's (stateName; gateka by default). No dot-folder
// in the home. GATEKA_STATE_HOME, then the person's own setting
// (<prefix>.stateDirectory, an absolute or ~ path), come first.
export function stateRoot(env: Record<string, string | undefined>, home: string,
                          chosen: { setting?: string; name?: string } = {}): string {
  if (env.GATEKA_STATE_HOME) return env.GATEKA_STATE_HOME;
  const d = chosen.setting?.trim() ?? "";
  if (d.startsWith("/")) return d;
  if (d === "~" || d.startsWith("~/")) return join(home, d.slice(1));
  return join(env.XDG_STATE_HOME || join(home, ".local", "state"), chosen.name || "gateka");
}

// Where the same person's chats may also be: the other of the two places above,
// written to by a window with another setting. None when a place is imposed.
export function otherRoots(env: Record<string, string | undefined>, home: string, name: string, root: string): string[] {
  if (env.GATEKA_STATE_HOME) return [];
  return [join(env.XDG_STATE_HOME || join(home, ".local", "state"), name), join(home, `.${name}`)].filter((d) => existsSync(d) && real(d) !== real(root));
}

export type Header = { agent: string; session: string; model: string; school: string; cwd: string; name?: string };
export type Line =
  | ({ t: "header"; v: 1; created: string } & Header)
  | { t: "prompt"; content: ContentBlock[]; model?: string; at?: number }
  | { t: "update"; update: SessionUpdate }
  | { t: "stop"; reason: string; at?: number }
  | ({ t: "session" } & Pick<Header, "agent" | "session" | "model">)
  | { t: "title"; title: string }
  // When questions asked before records held it were asked and answered: the
  // question's place, from 0, then the two times, from the agent's own log.
  | { t: "dates"; of: [number, number, number?][] }
  | { t: "name"; name: string }
  // The person gave the conversation another working folder.
  | { t: "folder"; cwd: string }
  // What follows was asked by this person, as turn n of a shared chat (together.ts).
  | { t: "turn"; n: number; by: string }
  // This record is a person's side of a chat shared with them to write in.
  | { t: "shared"; file: string }
  // Where its dashboard is, when not where its folder puts it.
  | { t: "dashboard"; dir: string };

// What the history shows of one conversation.
// fresh: prepared with its first request, which no agent has run yet.
export type Summary = { file: string; title: string; name: string; fresh: boolean; updated: number; agent: string; model: string; questions: number; cwd: string };

// What a monitoring page reads of a session (its run directory's session.json).
export type Status = { name: string; title: string; cwd: string; agent: string; model: string;
  state: "working" | "waiting" | "idle"; since: number | null; last: number | null; tool: string;
  questions: number; updated: number; record: string };

// A session's page: a file to show, or (url) the address of a served page.
export type Page = { name: string; file: string; updated: number; url?: string };

// Pages a session's tab links at most.
const RENDERS_SHOWN = 12;

// A name fit for a directory: lowercase letters, digits, dots and dashes.
const NAME_CHARS = 40;
export function slug(text: string): string {
  const s = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[-.]+|[-.]+$/g, "").slice(0, NAME_CHARS).replace(/[-.]+$/, "");
  return s || "session";
}
const TITLE_CHARS = 52;

const STREAMED = new Set(["agent_message_chunk", "agent_thought_chunk", "user_message_chunk"]);
const KEPT = new Set([...STREAMED, "tool_call", "tool_call_update", "plan"]);

export class Conversation {
  readonly file: string;
  // The turn being written: entries in the order they first appeared.
  private turn: { key: string; update: Record<string, unknown> }[] = [];

  constructor(file: string) { this.file = file; }

  prompt(content: ContentBlock[], of: { model?: string; at?: number } = {}): void { this.write({ t: "prompt", content, ...of }); }

  update(u: SessionUpdate): void {
    if (!KEPT.has(u.sessionUpdate)) return;                    // usage, commands...: not the conversation
    const last = this.turn[this.turn.length - 1];
    if (STREAMED.has(u.sessionUpdate)) {
      const text = textOf(u);
      if (last && last.key === u.sessionUpdate) (last.update.content as { text: string }).text += text;
      else this.turn.push({ key: u.sessionUpdate, update: { ...u, content: { type: "text", text } } });
      return;
    }
    if (u.sessionUpdate === "plan") {
      const at = this.turn.find((e) => e.key === "plan");
      if (at) at.update = { ...u }; else this.turn.push({ key: "plan", update: { ...u } });
      return;
    }
    const id = (u as { toolCallId: string }).toolCallId;
    const at = this.turn.find((e) => e.key === `tool:${id}`);
    const defined = Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null));
    if (Array.isArray(defined.content)) defined.content = defined.content.map(withoutPicture);
    if (at) at.update = { ...at.update, ...defined, sessionUpdate: "tool_call" };
    else this.turn.push({ key: `tool:${id}`, update: { ...defined, sessionUpdate: "tool_call" } });
  }

  // The answer under way, not written yet.
  running(): Line[] { return this.turn.map((e) => ({ t: "update", update: e.update as SessionUpdate })); }

  end(reason: string): void {
    this.append(this.running());
    this.turn = [];
    this.write({ t: "stop", reason, at: Date.now() });
  }

  switched(h: Pick<Header, "agent" | "session" | "model">): void { this.write({ t: "session", ...h }); }

  rename(title: string): void { this.write({ t: "title", title: title.trim() }); }

  moved(cwd: string): void { this.write({ t: "folder", cwd }); }

  named(name: string): void { this.write({ t: "name", name }); }

  dashboardAt(dir: string): void { this.write({ t: "dashboard", dir }); }

  asked(n: number, by: string): void { this.write({ t: "turn", n, by }); }

  append(lines: Line[]): void { lines.forEach((l) => this.write(l)); }

  private write(line: Line): void { appendFileSync(this.file, JSON.stringify(line) + "\n", { mode: 0o600 }); }
}

// A picture a tool showed the agent (a screenshot it read) is not kept: the
// panel shows it as [image], and a job reading hundreds of screenshots made a
// 584 MB record that no longer loaded (2026-11-11).
function withoutPicture(c: { type: string; content?: { type: string } }): unknown {
  return c.type === "content" && c.content?.type === "image" ? { ...c, content: { ...c.content, data: "" } } : c;
}

function textOf(u: SessionUpdate): string {
  const c = (u as { content?: { type: string; text?: string } }).content;
  return c && c.type === "text" ? c.text ?? "" : "";
}

let seq = 0;

export class ConversationStore {
  private readonly root: string;
  private readonly others: string[];
  constructor(root: string, others: string[] = []) {
    this.others = others;
    this.root = root; }

  private dir(cwd: string): string {
    return join(this.root, "conversations", createHash("sha256").update(cwd).digest("hex").slice(0, 16));
  }

  start(h: Header): Conversation {
    const dir = this.dir(h.cwd);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    // Time, then a counter: two conversations started in the same millisecond
    // still sort in the order they began.
    const file = join(dir, `${Date.now()}-${String(seq++).padStart(4, "0")}-${randomUUID().slice(0, 8)}.jsonl`);
    writeFileSync(file, JSON.stringify({ t: "header", v: 1, ...h, created: new Date().toISOString() }) + "\n", { mode: 0o600 });
    return new Conversation(file);
  }

  // A conversation another tool held (a Claude Code session), written whole.
  // Its file is named after that session: importing it again replaces the one
  // record - unless an agent here has since taken the conversation over, whose
  // turns exist nowhere else. Dated when it last spoke, not when it came in.
  adopt(h: Header, r: { title: string; created: string; updated: string; body: Line[] }): string {
    const dir = this.dir(h.cwd);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${Date.parse(r.created)}-0000-${slug(h.session).slice(0, 8)}.jsonl`);
    if (existsSync(file) && [...lines(file)].some((l) => l.startsWith('{"t":"session"')))
      throw new Error(`${file} was continued here: it is not replaced`);
    const head: Line[] = [{ t: "header", v: 1, ...h, created: r.created }, ...(r.title ? [{ t: "title", title: r.title } as Line] : [])];
    writeFileSync(file, [...head, ...r.body].map((l) => JSON.stringify(l)).join("\n") + "\n", { mode: 0o600 });
    const spoke = new Date(r.updated);
    utimesSync(file, spoke, spoke);
    if (h.name) mkdirSync(this.rendersDir(h.name), { recursive: true, mode: 0o700 });
    return file;
  }

  // Someone else's conversation, gone on with here: a new record, in this
  // folder, with no agent session and no name of its own yet. `more`: turns its
  // file does not hold yet. `joined`: it stays one chat with theirs.
  continued(file: string, title: string, own: Pick<Header, "cwd" | "school">, theirs: { owner: string; more: Line[]; joined?: boolean }): Opened | undefined {
    const from = this.read(file);
    if (!from) return undefined;
    const c = this.start({ ...own, agent: from.header.agent, model: from.header.model, session: "" });
    c.rename(title);
    if (theirs.joined) c.append([{ t: "shared", file }]);
    c.asked(0, theirs.owner);
    const kept = [...lines(file)].filter((l) => /^\{"t":"(prompt|update|stop|turn)"/.test(l));
    if (kept.length) appendFileSync(c.file, kept.join("\n") + "\n");
    c.append(theirs.more);
    return this.read(c.file);
  }

  // This person's side of a chat shared with them to write in, if they joined it.
  joined(file: string): string | undefined {
    return this.all().find((f) => { try { return dirname(this.sharedOf(f)) === dirname(file); } catch { return false; } });
  }

  // Said before anything else in the record, right after its name.
  private sharedOf(file: string): string {
    let n = 0;
    for (const l of parsed(file)) { if (l.t === "shared") return l.file; if (++n > 3) break; }
    return "";
  }

  // Where a shared chat's dashboard is kept for who only reads it.
  // What the assistant of who writes in a colleague's chat keeps for itself.
  lockedDir(shared: string): string { return this.pagesDir(shared).replace(/shared-pages(?=[^/\\]*[/\\][^/\\]*$)/, "shared-agents"); }
  pagesDir(shared: string): string { return join(this.root, "shared-pages", createHash("sha256").update(dirname(shared)).digest("hex").slice(0, 16)); }

  // Every record of the state folder, oldest first (file names begin with
  // their time), whatever folder holds it.
  private all(): string[] {
    const out: string[] = [];
    for (const base of [this.root, ...this.others].map((r) => join(r, "conversations"))) {
      let dirs: string[] = [];
      try { dirs = readdirSync(base); } catch { /* none kept there */ }
      for (const d of dirs) {
        let names: string[];
        try { names = readdirSync(join(base, d)); } catch { continue; }
        for (const f of names) if (f.endsWith(".jsonl")) out.push(join(base, d, f));
      }
    }
    return out.sort((a, b) => (basename(a) < basename(b) ? -1 : basename(a) > basename(b) ? 1 : 0));
  }

  // A project's records: those whose header names its folder, wherever they
  // are - a record another tool seeded sits in a folder of its own naming.
  private readonly heads = new Map<string, { mtime: number; cwd: string }>();
  // `within`: begun in a folder below it too.
  private files(cwd: string, within = false): string[] {
    const here = real(cwd);
    return this.all().filter((f) => {
      let mtime = 0;
      try { mtime = statSync(f).mtimeMs; } catch { return false; }
      let h = this.heads.get(f);
      if (!h || h.mtime !== mtime) { h = { mtime, cwd: real(headerOf(f)?.cwd ?? "") }; this.heads.set(f, h); }
      return h.cwd === here || (within && h.cwd !== "" && inside(h.cwd, here));
    });
  }

  // The session's name: its header's, else the one written in the record,
  // else claimed now from its title and written once. A name is never
  // rewritten (architect 6e5893): it is the key of the run directory.
  name(file: string): string {
    const o = this.read(file);
    if (!o) return "";
    if (o.name) { this.join(o.name); return o.name; }
    const name = this.reserve(o.title);
    o.conversation.named(name);
    return name;
  }

  // Renamed by the person: the title. The name stays.
  rename(file: string, title: string): string {
    const o = this.read(file);
    if (!o) return "";
    if (title.trim()) o.conversation.rename(title);
    return o.name || this.name(file);
  }

  // A name for a conversation about to start, from its first question,
  // CLAIMED by creating its run directory: creating a directory succeeds for
  // one caller only, so two windows asking for the same name get two (a scan
  // of the records would race, and forget names whose records were pruned).
  reserve(title: string): string {
    const base = join(this.root, "sessions");
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const wanted = slug(firstLine(title));
    for (let n = 1; ; n++) {
      const name = n === 1 ? wanted : `${wanted.slice(0, NAME_CHARS - String(n).length - 1)}-${n}`;
      try { mkdirSync(join(base, name), { mode: 0o700 }); return name; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
    }
  }

  // A record that carries a name belongs to that session: its run directory
  // is made if it is not there, never claimed again under another name.
  private join(name: string): void {
    mkdirSync(this.sessionDir(name), { recursive: true, mode: 0o700 });
  }

  // Where a session's own files live: tools, launchers, notes, session.json.
  sessionDir(name: string): string { return join(this.root, "sessions", slug(name)); }

  // What the session shows: pages its agent or its tools write. The code that
  // makes them is the session's too (<run directory>/tools/), never product
  // code (owner, 2026-11-12).
  rendersDir(name: string): string { return join(this.sessionDir(name), "renders"); }

  // The session's pages, newest first: the html files of its renders folder,
  // and its SERVED pages - <name>.url, a file whose first line is the address
  // of a page something serves (a Streamlit or marimo app, a monitor).
  renders(name: string): Page[] {
    const dir = this.rendersDir(name);
    let names: string[];
    try { names = readdirSync(dir); } catch { return []; }
    return names.map((f): Page | undefined => {
      const file = join(dir, f);
      try {
        const st = statSync(file);
        if (!st.isFile()) return undefined;
        if (/\.html?$/i.test(f)) return { name: f, file, updated: st.mtimeMs };
        if (!/\.url$/i.test(f) || st.size > 4096) return undefined;
        const url = readFileSync(file, "utf8").split("\n")[0].trim();
        return /^https?:\/\/[^\s"<>]+$/.test(url) ? { name: f.replace(/\.url$/i, ""), file, updated: st.mtimeMs, url } : undefined;
      } catch { return undefined; }
    }).filter((x): x is Page => Boolean(x))
      .sort((a, b) => b.updated - a.updated || (a.name < b.name ? -1 : 1)).slice(0, RENDERS_SHOWN);
  }

  // The session's status, for monitoring pages: whole or not at all.
  writeStatus(name: string, status: Status): void {
    const dir = this.sessionDir(name);
    this.join(name);
    const tmp = join(dir, `.session.json.${process.pid}`);
    writeFileSync(tmp, JSON.stringify(status, null, 1) + "\n", { mode: 0o600 });
    renameSync(tmp, join(dir, "session.json"));
  }

  // The project's last conversation, as the panel showed it.
  latest(cwd: string): Opened | undefined {
    const file = this.files(cwd).pop();
    return file ? this.read(file) : undefined;
  }

  // One conversation, as the panel showed it, with the agent session that
  // held it last (another may have taken over) and its title.
  // `more`: lines shown after the file's own.
  read(file: string, more: Line[] = []): Opened | undefined {
    let header: Header | undefined;
    const dates = new Map<number, { at: number; done?: number }>();
    let transcript: Transcript = [];
    let title = "";
    let name = "";
    let questions = 0;
    let pending = false;      // its last request has no answer and no end
    let started = false;      // an agent has answered something in it
    let turn = 0, by = "", shared = "", board = "";
    for (const l of parsed(file, more)) {
      if (l.t === "header") {
        header = { agent: l.agent, session: l.session, model: l.model, school: l.school, cwd: l.cwd,
          ...(typeof l.name === "string" && l.name ? { name: slug(l.name) } : {}) };
        name = header.name ?? "";
      } else if (l.t === "name") name = slug(l.name);
      else if (l.t === "session" && header) header = { ...header, agent: l.agent, session: l.session, model: l.model };
      // An agent's session stays in its folder: the next one starts afresh.
      else if (l.t === "folder" && header) header = { ...header, cwd: l.cwd, session: "" };
      else if (l.t === "title") title = l.title;
      else if (l.t === "turn") { turn = l.n; by = l.by; }
      else if (l.t === "shared") shared = l.file;
      else if (l.t === "dashboard") board = l.dir;
      else if (l.t === "dates") l.of.forEach(([n, at, done]) => dates.set(n, { at, done }));
      else if (l.t === "prompt") {
        const text = promptText(l.content);
        if (!questions++ && !title) title = firstLine(text);
        transcript = addUserPrompt(transcript, text, promptImages(l.content), by, { model: l.model ?? header?.model, at: l.at });
        pending = true;
      } else if (l.t === "update") { transcript = applyUpdate(transcript, l.update); pending = false; started = true; }
      else if (l.t === "stop") { pending = false; started = true; transcript = answered(transcript, l.at); }
    }
    if (dates.size) {
      let n = -1;
      transcript = transcript.map((e) => (e.kind === "user" && dates.has(++n) && !e.at ? { ...e, ...dates.get(n) } : e));
    }
    return header ? { header, transcript, title, name, questions, pending, started, turn, by, shared, board, conversation: new Conversation(file) } : undefined;
  }

  // The project's conversations that hold at least one question, newest first;
  // every project's without one.
  list(cwd?: string, within = false): Summary[] {
    return (cwd === undefined ? this.all() : this.files(cwd, within)).map((file) => {
      const o = this.read(file);
      return o && o.questions ? { file, title: o.title, name: o.name, fresh: o.pending && !o.started, updated: statSync(file).mtimeMs, agent: o.header.agent,
        model: o.header.model, questions: o.questions, cwd: o.header.cwd } : undefined;
    }).filter((x): x is Summary => Boolean(x)).sort((a, b) => b.updated - a.updated || (a.file < b.file ? 1 : -1));
  }

  // Conversations not touched for `days` are deleted. Returns how many.
  prune(days: number, now = Date.now()): number {
    const base = join(this.root, "conversations");
    if (!existsSync(base)) return 0;
    let gone = 0;
    for (const d of readdirSync(base)) {
      for (const f of readdirSync(join(base, d))) {
        const p = join(base, d, f);
        if (now - statSync(p).mtimeMs > days * 86_400_000) { unlinkSync(p); gone++; }
      }
    }
    return gone;
  }
}

// A file's lines, read a chunk at a time: a record past Node's longest string
// (512 MB) still reads back.
// Whether the record's last question has its end.
export function answeredIn(file: string): boolean {
  let ended = true;
  for (const l of lines(file)) if (l.startsWith('{"t":"prompt"')) ended = false; else if (l.startsWith('{"t":"stop"')) ended = true;
  return ended;
}

// The question a record ends with.
export function lastAsked(file: string): Line | undefined {
  let last = "";
  for (const l of lines(file)) if (l.startsWith('{"t":"prompt"')) last = l;
  return last ? JSON.parse(last) : undefined;
}

function* lines(file: string): Generator<string> {
  const fd = openSync(file, "r");
  const buf = Buffer.alloc(1 << 20);
  let rest = Buffer.alloc(0);
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) {
      let data = Buffer.concat([rest, buf.subarray(0, n)]);
      for (let i; (i = data.indexOf(10)) >= 0; data = data.subarray(i + 1)) yield data.subarray(0, i).toString("utf8");
      rest = Buffer.from(data);
    }
    if (rest.length) yield rest.toString("utf8");
  } finally { closeSync(fd); }
}

export type Opened = { header: Header; transcript: Transcript; title: string; name: string; questions: number;
  pending: boolean; started: boolean; conversation: Conversation;
  // A chat several write in: its last turn and who asked, and the shared file it follows.
  turn: number; by: string; shared: string;
  board: string };

// A turn written twice (1.4.0, one chat open in two windows) is read once: the
// first, a question no answer followed, gives way to the same turn after it.
function* parsed(file: string, more: Line[] = []): Generator<Line> {
  let held: Line[] = [];
  for (const l of written(file, more)) {
    const first = held[0];
    if (l.t === "turn") {
      if (!(first?.t === "turn" && first.n === l.n && first.by === l.by)) yield* held;
      held = [l];
    } else if (first && (l.t === "prompt" || l.t === "stop")) held.push(l);
    else { yield* held; held = []; yield l; }
  }
  yield* held;
}

function* written(file: string, more: Line[]): Generator<Line> {
  for (const raw of lines(file)) {
    if (!raw.trim()) continue;
    let l: Line;
    try { l = JSON.parse(raw); } catch { continue; }           // a torn last line is skipped
    yield l;
  }
  yield* more;
}

// The turns a record holds, with what was said in each.
export function turnLines(file: string): { n: number; by: string; lines: Line[] }[] {
  const out: { n: number; by: string; lines: Line[] }[] = [];
  for (const l of parsed(file)) {
    if (l.t === "turn") out.push({ n: l.n, by: l.by, lines: [] });
    else if (l.t === "prompt" || l.t === "update" || l.t === "stop") out.at(-1)?.lines.push(l);
  }
  return out.filter((t) => t.n > 0);
}

// A folder as the disk knows it (a link and its target are one project).
function real(path: string): string {
  if (!path) return "";
  try { return realpathSync(path); } catch { return path; }
}

// A record's first line, read alone: which project it belongs to.
function headerOf(file: string): { cwd?: string } | undefined {
  try {
    for (const raw of lines(file)) {
      const l = JSON.parse(raw);
      return l?.t === "header" ? l : undefined;
    }
  } catch { /* unreadable: not ours */ }
  return undefined;
}

function firstLine(text: string): string {
  const line = text.trim().split("\n")[0].trim();
  if (line.length <= TITLE_CHARS) return line;
  return line.slice(0, TITLE_CHARS).replace(/\s+\S*$/, "") + "…";
}

export function promptText(content: ContentBlock[]): string {
  return content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
}

export function promptImages(content: ContentBlock[]): string[] {
  return content.filter((b) => b.type === "image").map((b) => {
    const i = b as { mimeType: string; data: string };
    return `data:${i.mimeType};base64,${i.data}`;
  });
}

// The conversation so far, for an agent that was not part of it: the most
// recent turns kept whole, within `maxChars`, older ones marked as cut.
export function condensed(t: Transcript, maxChars: number): string {
  const parts = t.filter((e): e is Extract<Entry, { kind: "user" | "agent" }> => e.kind === "user" || e.kind === "agent")
    .map((e) => `${e.kind === "user" ? "Student" : "Assistant"}: ${e.text.trim()}`);
  const kept: string[] = [];
  let size = 0;
  const marker = "[…]";
  for (let i = parts.length - 1; i >= 0; i--) {
    const add = parts[i].length + (kept.length ? 2 : 0);
    const room = i > 0 ? maxChars - marker.length - 2 : maxChars;
    if (size + add > room) break;
    kept.unshift(parts[i]);
    size += add;
  }
  if (kept.length < parts.length) kept.unshift(marker);
  return kept.join("\n\n");
}
