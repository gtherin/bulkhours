// The dashboards of a working folder, started and stopped from the chat
// (owner, 2026-12-23: "a chat should have a working dir... and have the
// dashboards buttons"). No VS Code here: the panel opens the address.
import { randomBytes } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { isMarimo } from "./render.ts";

export type Kind = "streamlit" | "marimo";
export type Dashboard = { name: string; file: string; kind: Kind };
export type State = "stopped" | "starting" | "running";
export type Tools = { python: string; marimo?: string };

const APP_FILES = ["app.py", "streamlit_app.py"];
const START_MS = 60_000;

export function kindOf(source: string): Kind | undefined {
  if (isMarimo(source)) return "marimo";
  return /^\s*(import|from) streamlit\b/m.test(source) ? "streamlit" : undefined;
}

function read(file: string, name: string): Dashboard[] {
  try {
    const kind = kindOf(readFileSync(file, "utf8"));
    return kind ? [{ name, file, kind }] : [];
  } catch { return []; }
}

const appOf = (dir: string): Dashboard[] => APP_FILES.flatMap((f) => read(join(dir, f), basename(dir))).slice(0, 1);

// dashboards/<name>.py and dashboards/<name>/app.py (the folder itself when
// it is the one named dashboards), then the project's own app.py.
export function dashboardsIn(folder: string): Dashboard[] {
  const home = basename(folder) === "dashboards" ? folder : join(folder, "dashboards");
  const entries = existsSync(home) ? readdirSync(home, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")) : [];
  const kept = entries.flatMap((e) => e.name.endsWith(".py") ? read(join(home, e.name), e.name.slice(0, -3)) : appOf(join(home, e.name)));
  return [...kept, ...(home === folder ? [] : appOf(folder))].sort((a, b) => a.name.localeCompare(b.name));
}

// Served on this machine only, and only to who holds its secret: every
// account of a shared hub reaches a local port (audit, 2026-12-23). The secret
// goes by environment or stdin, never in the arguments `ps` shows to all.
// Streamlit has no login: the secret is its base path, and it answers nothing
// outside. It takes a browser that comes from `host` (code-server's address,
// through its proxy) and refuses other sites. marimo has a password.
export type Command = { command: string; args: string[]; env: Record<string, string>; input: string; path: string };
export function commandFor(d: Dashboard, port: number, host: string, tools: Tools, secret: string): Command {
  if (d.kind === "streamlit") {
    return { command: tools.python, env: { STREAMLIT_SERVER_BASE_URL_PATH: secret }, input: "", path: `/${secret}/`,
      args: ["-m", "streamlit", "run", d.file, "--server.port", String(port), "--server.address", "127.0.0.1", "--server.headless", "true",
        "--server.runOnSave", "true", "--browser.serverAddress", host, "--browser.gatherUsageStats", "false"] };
  }
  const args = ["run", d.file, "--port", String(port), "--host", "127.0.0.1", "--headless", "--token", "--token-password-file", "-"];
  return { command: tools.marimo || tools.python, args: tools.marimo ? args : ["-m", "marimo", ...args], env: {}, input: secret, path: `/?access_token=${secret}` };
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer().once("error", reject);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
  });
}

const answers = (port: number, path: string): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

// Where a running dashboard is: its port, and its path with the secret.
export type Served = { port: number; path: string };
type Run = { d: Dashboard; child: ChildProcess; state: State; ready: Promise<Served> };

export class Dashboards {
  private readonly runs = new Map<string, Run>();
  private readonly changed: () => void;
  constructor(changed: () => void) { this.changed = changed; }

  state(file: string): State { return this.runs.get(file)?.state ?? "stopped"; }

  // Started and since renamed or deleted: still listed, so it can be stopped.
  started(): Dashboard[] { return [...this.runs.values()].map((r) => r.d); }

  // Where it answers; one already started is not started twice.
  start(d: Dashboard, folder: string, port: number, host: string, tools: Tools): Promise<Served> {
    const known = this.runs.get(d.file);
    if (known) return known.ready;
    const { command, args, env, input, path } = commandFor(d, port, host, tools, randomBytes(24).toString("hex"));
    const child = spawn(command, args, { cwd: folder, env: { ...process.env, ...env }, stdio: ["pipe", "ignore", "pipe"] });
    child.stdin!.on("error", () => { /* it ended first: `close` says why */ });
    child.stdin!.end(input);
    let said = "";
    child.stderr!.on("data", (b: Buffer) => { said = (said + b.toString()).slice(-2000); });
    let failed = "";
    const ended = (why: string) => { failed ||= why; if (this.runs.get(d.file)?.child === child) { this.runs.delete(d.file); this.changed(); } };
    child.once("error", (e) => ended(e.message));
    child.once("close", (code) => ended(said.trim().split("\n").slice(-6).join("\n") || `exited (${code})`));
    const ready = this.waitFor(port, path, () => failed).then(() => { run.state = "running"; this.changed(); return { port, path }; },
      (e) => { child.kill(); throw e; });
    const run: Run = { d, child, state: "starting", ready };
    this.runs.set(d.file, run);
    this.changed();
    return ready;
  }

  private async waitFor(port: number, path: string, failed: () => string): Promise<void> {
    for (const until = Date.now() + START_MS; Date.now() < until;) {
      if (failed()) throw new Error(failed());
      if (await answers(port, path)) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`no answer after ${START_MS / 1000} s`);
  }

  stop(file: string): void { this.runs.get(file)?.child.kill(); }

  dispose(): void { this.runs.forEach((r) => r.child.kill()); }
}
