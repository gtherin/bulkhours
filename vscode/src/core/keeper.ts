// An assistant that outlives its window (owner, 2026-12-23: "should we have a
// detach mode to be able to do requests ? we should have an async process").
// One process per assistant, started by the window (keptSession.ts) and reached
// by a socket in <state>/kept/. While a window is there, it only passes things
// on. Once it is gone the answer goes on: the chat's own rules decide, what
// they put to the person waits for them, and the answer is written in the
// chat's record (and told to who shares it) from here.
//
// A window is let in with a secret only the editor holds: a command the model
// runs is the same user, and could otherwise come back as a window and approve
// its own requests.
import { servedBy } from "./servedBy.ts";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { hostname } from "node:os";
import { timingSafeEqual } from "node:crypto";
import type { RequestPermissionOutcome, RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk";
import { AgentSession, type ToolServer } from "./acpSession.ts";
import type { Launch } from "./agents.ts";
import { Calls } from "./calls.ts";
import { sliceLines } from "./choices.ts";
import { answeredIn, Conversation, type Line } from "./conversationStore.ts";
import { hubOf, sharesIn, type Me, type Share } from "./sharing.ts";
import { finish, givePage, LIVE_MS, soFar, togetherIn } from "./together.ts";
import { judge, openTo, type Rules } from "./workingFolder.ts";
import { keptFile, lines } from "./keptSession.ts";

export type Start = { sock: string; dir: string; token: string; label: string; launch: Launch; cwd: string; version: string; resume?: string; tools?: ToolServer[] };
// The question under way. `share`: its turn in a chat several write in.
export type Going = { record: string; asked: Line; began: number;
  share?: { n: number; shared: string; page: string; home: string; copies: string; etc: string; me: Me } };
export type Prompt = { text: string; context: { uri: string; name: string }[]; images: { mimeType: string; data: string }[]; preface: string; note: string };
export type ToKeeper = { op: "hello"; token: string } | { op: "prompt"; prompt: Prompt; going?: Going; rules: Rules } | { op: "rules"; rules: Rules }
  | { op: "reply"; id: number; ok?: unknown; error?: string } | { op: "cancel" } | { op: "done" } | { op: "end" };
export type State = { sessionId: string; acceptsImages: boolean; canResume: boolean; resumed: boolean; label: string; working: boolean };
export type Asked = { op: "ask"; id: number } & ({ kind: "permit"; req: RequestPermissionRequest } | { kind: "read"; path: string; line?: number | null; limit?: number | null } | { kind: "write"; path: string; content: string });
export type FromKeeper = { op: "session"; state: State; going?: Going; missed: SessionUpdate[] } | { op: "no"; going: boolean } | { op: "failed"; message: string }
  | { op: "update"; update: SessionUpdate } | { op: "stop"; reason?: string; error?: string } | { op: "working"; is: boolean } | { op: "log"; line: string } | Asked;

// Alone longer than this, it stops. A finished answer frees the memory at
// once; a computation left running is waited for, then its result a while.
const ALONE_MS = 12 * 3600_000, AFTER_JOB_MS = 30 * 60_000, TICK_MS = 2_000;

type Open = Asked & { settle: (r: { ok?: unknown; error?: string }) => void };

export class Keeper {
  private readonly s: Start;
  private readonly exit: () => void;
  private window: Socket | undefined;
  private session: AgentSession | undefined;
  private starting: Promise<void> | undefined;
  private readonly calls = new Calls();
  private readonly open = new Map<number, Open>();
  private nextId = 1;
  private rules: Rules | undefined;
  private going: Going | undefined;
  private busy = false;
  private said = new Conversation("");
  private last: { reason?: string; error?: string } | undefined;
  private readonly latest = new Map<string, SessionUpdate>();   // commands, usage: for who comes back
  private aloneSince = 0;
  private jobEnded = 0;
  private wasWorking = false;
  private told = "";
  private toldAt = 0;
  private card = "";

  constructor(s: Start, exit: () => void) {
    this.s = s;
    this.exit = exit;
    setInterval(() => this.tick(), TICK_MS);
  }

  come(socket: Socket): void {
    let known = false;
    socket.on("error", () => {});
    lines<ToKeeper>(socket, (m) => {
      if (known) return void this.hear(m);
      if (m.op !== "hello" || !same(m.token, this.s.token) || this.window) { send(socket, { op: "no", going: this.busy }); return socket.end(); }
      known = true;
      this.window = socket;
      socket.once("close", () => this.left(socket));
      this.starting ??= this.start();
      void this.starting.then(() => this.greet(socket));
    });
  }

  nobodyCame(): void { if (!this.starting) this.close(); }

  private async start(): Promise<void> {
    try {
      this.session = await AgentSession.start(this.s.launch, this.s.cwd, {
        readTextFile: (path, line, limit) => this.ask({ kind: "read", path, line, limit }) as Promise<string>,
        writeTextFile: (path, content) => this.ask({ kind: "write", path, content }) as Promise<void>,
        askPermission: (req) => this.ask({ kind: "permit", req }) as Promise<RequestPermissionOutcome>,
        onUpdate: (u) => this.heard(u),
        log: (line) => this.tell({ op: "log", line }),
      }, this.s.version, this.s.resume, this.s.tools);
    } catch (e) {
      this.tell({ op: "failed", message: (e as Error).message });
      this.close();
    }
  }

  private greet(socket: Socket): void {
    const s = this.session;
    if (!s || this.window !== socket) return;
    this.aloneSince = 0;
    this.tell({ op: "session", going: this.busy ? this.going : undefined,
      state: { sessionId: s.sessionId, acceptsImages: s.acceptsImages, canResume: s.canResume, resumed: s.resumed, label: this.s.label, working: s.working },
      missed: [...this.latest.values(), ...(this.busy ? this.said.running().flatMap((l) => (l.t === "update" ? [l.update] : [])) : [])] });
    for (const { settle: _, ...a } of this.open.values()) this.tell(a);
  }

  private async hear(m: ToKeeper): Promise<void> {
    if (m.op === "prompt") return this.prompt(m);
    if (m.op === "rules") this.rules = m.rules;
    else if (m.op === "reply") this.open.get(m.id)?.settle(m);
    else if (m.op === "cancel") await this.session?.cancel();
    else if (m.op === "done") this.going = undefined;
    else if (m.op === "end") this.close();
  }

  private async prompt({ prompt: p, going, rules }: Extract<ToKeeper, { op: "prompt" }>): Promise<void> {
    this.rules = rules;
    this.going = going;
    this.said = new Conversation(going?.record ?? "");
    this.last = undefined;
    this.told = "";
    this.busy = true;
    if (going) this.sign(going.record);
    try {
      this.last = { reason: await this.session!.prompt(p.text, p.context, p.images, p.preface, p.note) };
    } catch (e) { this.last = { error: (e as Error).message }; }
    this.busy = false;
    if (this.window) this.tell({ op: "stop", ...this.last }); else this.writeDown();
  }

  private heard(u: SessionUpdate): void {
    this.calls.note(u);
    if (u.sessionUpdate === "available_commands_update" || u.sessionUpdate === "usage_update") this.latest.set(u.sessionUpdate, u);
    this.said.update(u);
    this.tell({ op: "update", update: u });
  }

  private tell(m: FromKeeper): void { if (this.window) send(this.window, m); }

  // The editor answers while it is there: it sees unsaved files, and the person.
  private ask(a: { kind: "permit"; req: RequestPermissionRequest } | { kind: "read"; path: string; line?: number | null; limit?: number | null } | { kind: "write"; path: string; content: string }): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++, open: Open = { op: "ask", id, ...a, settle: (r) => { this.open.delete(id); if (r.error) reject(new Error(r.error)); else resolve(r.ok); } };
      this.open.set(id, open);
      const { settle: _, ...m } = open;
      if (this.window) this.tell(m); else void this.alone(open);
    });
  }

  // Nobody there: the chat's rules, and nothing they would put to the person.
  private async alone(a: Open): Promise<void> {
    try {
      const rules = this.rules;
      if (!rules) throw new Error("no rules given yet");
      if (a.kind === "permit") {
        const v = judge(rules, await this.calls.of(a.req));
        if (v.decision === "ask" || this.window) return;               // waits for them
        const option = a.req.options.find((o) => o.kind === (v.decision === "allow" ? "allow_once" : "reject_once"));
        return a.settle({ ok: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } });
      }
      openTo(rules, a.path);
      if (a.kind === "read") return a.settle({ ok: sliceLines(readFileSync(a.path, "utf8"), a.line, a.limit) });
      if (judge(rules, { kind: "edit", rawInput: { file_path: a.path } }).decision !== "allow") throw new Error(`the person is away and must allow this: ${a.path}`);
      writeFileSync(a.path, a.content);
      a.settle({ ok: null });
    } catch (e) { a.settle({ error: (e as Error).message }); }
  }

  private left(socket: Socket): void {
    if (this.window !== socket) return;
    this.window = undefined;
    this.aloneSince = Date.now();
    this.jobEnded = 0;
    for (const a of [...this.open.values()]) void this.alone(a);
    if (!this.busy) this.writeDown();
    this.tick();
  }

  // The answer joins the chat's record, unless the window wrote it already.
  private writeDown(): void {
    const g = this.going;
    this.going = undefined;
    if (!g) return;
    try {
      if (!answeredIn(g.record)) this.said.end(this.last?.reason ?? "error", servedBy(this.s.launch.env, this.session?.sessionId ?? "", g.began));
      const s = this.shareOf(g);
      if (!s) return;
      finish(s, g.share!.me, g.share!.n, new Conversation(g.record));
      if (g.share!.page) givePage(s, g.share!.n, g.share!.page, g.began);
    } catch { /* the record's folder is gone: nowhere to say it */ }
  }

  // As it is now: someone taken out of it has its keys changed.
  private shareOf(g: Going): Share | undefined {
    if (!g.share) return undefined;
    const { home, me, copies, etc, shared } = g.share, hub = hubOf(home, me, copies, etc);
    return hub && togetherIn(sharesIn(hub), g.record, shared, me);
  }

  private tick(): void {
    const working = this.session?.working ?? false;
    if (working !== this.wasWorking) this.tell({ op: "working", is: this.wasWorking = working });
    if (this.window || !this.aloneSince) return;
    const now = Date.now();
    if (now - this.aloneSince > ALONE_MS) return this.stop();
    if (this.busy) {
      if (this.going?.share && now - this.toldAt >= LIVE_MS) {
        this.toldAt = now;
        try { const s = this.shareOf(this.going); if (s) this.told = soFar(s, this.going.share.me, this.going.share.n, [this.going.asked, ...this.said.running()], this.told); } catch { /* told at the end */ }
      }
      return;
    }
    if (working) { this.jobEnded = now; return; }
    if (!this.jobEnded || now - this.jobEnded > AFTER_JOB_MS) this.close();
  }

  // The server stops, or nobody came back: what was said so far is kept.
  stop(): void {
    if (this.busy) this.last = { reason: "cancelled" };
    this.writeDown();
    this.close();
  }

  // Where a window finds the assistant answering in a record.
  private sign(record: string): void {
    const card = keptFile(this.s.dir, record);
    if (this.card && this.card !== card) this.unsign();
    writeFileSync(this.card = card, JSON.stringify({ pid: process.pid, host: hostname(), sock: this.s.sock }), { mode: 0o600 });
  }

  private unsign(): void {
    try { if (JSON.parse(readFileSync(this.card, "utf8")).pid === process.pid) unlinkSync(this.card); } catch { /* another took its place */ }
  }

  private close(): void {
    this.session?.dispose();
    if (this.card) this.unsign();
    try { unlinkSync(this.s.sock); } catch { /* gone */ }
    this.window?.end();
    this.exit();
  }
}

const same = (a: unknown, b: string): boolean => typeof a === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const send = (s: Socket, m: FromKeeper): void => { if (!s.destroyed) s.write(JSON.stringify(m) + "\n"); };

// `node keeper.cjs`, its Start on stdin: the key in it is in no file and in no
// list of processes.
export function main(): void {
  delete process.env.ELECTRON_RUN_AS_NODE;
  let text = "";
  process.stdin.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => {
    const s = JSON.parse(text) as Start;
    mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    const keeper = new Keeper(s, () => setTimeout(() => process.exit(0), 50));
    for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(signal, () => (signal === "SIGHUP" ? undefined : setTimeout(() => keeper.stop(), 200)));
    process.on("uncaughtException", () => keeper.stop());
    createServer((c) => keeper.come(c)).listen(s.sock, () => { process.stdout.on("error", () => {}); process.stdout.write("ready\n"); });
    setTimeout(() => keeper.nobodyCame(), 30_000);
  });
}
