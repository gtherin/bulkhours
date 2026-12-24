// The window's side of an assistant that outlives it (keeper.ts): the same
// calls as AgentSession, so a tab does not know which one it has.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { hostname } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { Host, ToolServer } from "./acpSession.ts";
import type { Launch } from "./agents.ts";
import type { Asked, FromKeeper, Going, Start, State, ToKeeper } from "./keeper.ts";
import type { Rules } from "./workingFolder.ts";

// How to start one: its program, its folder, and the editor's secret.
export type Keep = { command: string; args: string[]; dir: string; token: string };

export const keptFile = (dir: string, record: string): string => join(dir, `${createHash("sha256").update(record).digest("hex").slice(0, 16)}.json`);

// A socket's path has a limit (108 bytes on Linux).
const MAX_PATH = 100;
const WAIT_MS = 10_000;

export function lines<T>(socket: Socket, hear: (m: T) => void): void {
  const utf8 = new StringDecoder("utf8");
  let rest = "";
  socket.on("data", (d) => {
    const parts = (rest + utf8.write(d)).split("\n");
    rest = parts.pop()!;
    for (const p of parts) { let m: T; try { m = JSON.parse(p); } catch { continue; } hear(m); }
  });
}

// The assistant answering in this record, if its process is there.
export function keeperOf(dir: string, record: string): string | undefined {
  try {
    const { pid, host, sock } = JSON.parse(readFileSync(keptFile(dir, record), "utf8"));
    if (host !== hostname()) return undefined;
    process.kill(pid, 0);
    return sock;
  } catch { return undefined; }
}

export class KeptSession {
  private readonly socket: Socket;
  private readonly host: Host;
  private state: State;
  // Under way when this window came: its question, and its end.
  readonly going: Going | undefined;
  private backlog: FromKeeper[] | undefined;
  private ends: { resolve: (reason: string) => void; reject: (e: Error) => void } | undefined;
  private over = false;

  private constructor(socket: Socket, host: Host, first: Extract<FromKeeper, { op: "session" }>) {
    this.socket = socket;
    this.host = host;
    this.state = first.state;
    this.going = first.going;
    this.backlog = first.missed.map((update) => ({ op: "update", update }));
  }

  get sessionId(): string { return this.state.sessionId; }
  get acceptsImages(): boolean { return this.state.acceptsImages; }
  get canResume(): boolean { return this.state.canResume; }
  get resumed(): boolean { return this.state.resumed; }
  get label(): string { return this.state.label; }
  get working(): boolean { return this.state.working; }

  static async start(keep: Keep, launch: Launch, cwd: string, host: Host, version: string, resume: string | undefined, label: string, tools: ToolServer[] = []): Promise<KeptSession | undefined> {
    const sock = join(keep.dir, `${randomUUID().slice(0, 13)}.sock`);
    if (Buffer.byteLength(sock) > MAX_PATH) return undefined;
    mkdirSync(keep.dir, { recursive: true, mode: 0o700 });
    const start: Start = { sock, dir: keep.dir, token: keep.token, label, launch, cwd, version, resume, tools };
    const child = spawn(keep.command, keep.args, { detached: true, cwd: "/", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "ignore"] });
    const ready = await new Promise<boolean>((resolve) => {
      const late = setTimeout(() => { child.kill(); resolve(false); }, WAIT_MS);
      const end = (yes: boolean) => { clearTimeout(late); resolve(yes); };
      child.once("error", () => end(false)).once("exit", () => end(false));
      child.stdin!.on("error", () => {});
      child.stdout!.once("data", () => end(true));
      child.stdin!.end(JSON.stringify(start));
    });
    child.stdout?.destroy();
    child.unref();
    if (!ready) return undefined;                                        // the assistant starts in the window, as before
    const s = await KeptSession.knock(sock, keep.token, host);
    if (s instanceof KeptSession) { s.begin(); return s; }
    throw new Error("the assistant's process did not answer");
  }

  // The one answering in this record: this window takes its place; or it is
  // another window's, or none is there.
  static async find(keep: Keep, record: string, host: Host): Promise<KeptSession | { going: boolean } | undefined> {
    const sock = keeperOf(keep.dir, record);
    try { return sock ? await KeptSession.knock(sock, keep.token, host) : undefined; } catch { return undefined; }
  }

  private static knock(sock: string, token: string, host: Host): Promise<KeptSession | { going: boolean }> {
    return new Promise((resolve, reject) => {
      const socket = connect(sock);
      let mine: KeptSession | undefined;
      socket.on("error", reject);
      socket.on("close", () => { mine?.lost(); reject(new Error("the assistant's process ended")); });
      socket.on("connect", () => socket.write(JSON.stringify({ op: "hello", token } satisfies ToKeeper) + "\n"));
      lines<FromKeeper>(socket, (m) => {
        if (mine) mine.hear(m);
        else if (m.op === "session") resolve(mine = new KeptSession(socket, host, m));
        else if (m.op === "no") resolve({ going: m.going });
        else if (m.op === "failed") reject(new Error(m.message));
        else if (m.op === "log") host.log?.(m.line);
      });
    });
  }

  // What was said before this window was ready, then the rest as it comes.
  begin(): void {
    const had = this.backlog ?? [];
    this.backlog = undefined;
    had.forEach((m) => this.hear(m));
  }

  // The end of the answer that was under way.
  ended(): Promise<string> { return new Promise((resolve, reject) => { this.ends = { resolve, reject }; }); }

  prompt(text: string, context: { uri: string; name: string }[], images: { mimeType: string; data: string }[], preface: string, note: string, rules: Rules, going?: Going): Promise<string> {
    if (this.over) return Promise.reject(new Error("the assistant's process ended"));
    const end = this.ended();
    this.send({ op: "prompt", prompt: { text, context, images, preface, note }, going, rules });
    return end;
  }

  rules(rules: Rules): void { this.send({ op: "rules", rules }); }
  // The window wrote the answer: nothing is left to write for it.
  done(): void { this.send({ op: "done" }); }
  async cancel(): Promise<void> { this.send({ op: "cancel" }); }
  dispose(): void { this.send({ op: "end" }); this.socket.end(); }
  // The window goes, the assistant stays with what it is doing.
  leave(): void { this.ends = undefined; this.socket.destroy(); }

  private send(m: ToKeeper): void { if (!this.socket.destroyed && this.socket.writable) this.socket.write(JSON.stringify(m) + "\n"); }

  private hear(m: FromKeeper): void {
    if (this.backlog) { this.backlog.push(m); return; }
    if (m.op === "update") this.host.onUpdate(m.update as SessionUpdate);
    else if (m.op === "log") this.host.log?.(m.line);
    else if (m.op === "working") this.state = { ...this.state, working: m.is };
    else if (m.op === "ask") void this.reply(m);
    else if (m.op === "stop") { const e = this.ends; this.ends = undefined; if (m.error) e?.reject(new Error(m.error)); else e?.resolve(m.reason ?? "error"); }
  }

  private async reply(m: Asked): Promise<void> {
    try {
      const ok = m.kind === "read" ? await this.host.readTextFile(m.path, m.line, m.limit)
        : m.kind === "write" ? (await this.host.writeTextFile(m.path, m.content), null) : await this.host.askPermission(m.req);
      this.send({ op: "reply", id: m.id, ok });
    } catch (e) { this.send({ op: "reply", id: m.id, error: (e as Error).message || "refused" }); }
  }

  private lost(): void {
    this.over = true;
    this.state = { ...this.state, working: false };
    const e = this.ends;
    this.ends = undefined;
    e?.reject(new Error("the assistant's process ended"));
  }
}
