// The versions of a chat's dashboard: its page, its numbers and the code that
// makes it, in a git repository of their own (owner, 2026-12-24: "we should
// git properly the dashboards and the code to generate it"). It lies with the
// chats, not in the dashboard's folder: that one is often inside a project's
// repository, and is the assistant's to write - this is not. Never pushed,
// never shared: a colleague gets the present version only.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DASHBOARD } from "./sharing.ts";

export type Version = { id: string; at: number; by: string; why: string };
const MAX_BYTES = 20 << 20, WHY_CHARS = 80, PACK_EVERY = 20;
const KEPT = /^(?!.*\.(previous|proposed)\.)[^.].*\.(html|py|js|css|json|csv|toml|md|txt)$/;

const queues = new Map<string, Promise<unknown>>();

export class Versions {
  private readonly repo: string;
  private readonly dir: string;
  constructor(repo: string, dir: string) { this.repo = repo; this.dir = dir; }

  // The dashboard as it is now, unless it is the last one kept.
  keep(by: string, why: string): Promise<void> { return this.inTurn(() => this.commit(by, why)); }

  // Oldest first; the last is the present one.
  list(): Promise<Version[]> { return this.inTurn(() => this.all()); }

  page(id: string): Promise<string> { return this.inTurn(async () => (await this.file(id, DASHBOARD)).toString("utf8")); }

  // An earlier one becomes the present one, as a new version: none is lost.
  // A file made since stays.
  use(id: string, by: string, why: string): Promise<void> {
    return this.inTurn(async () => {
      if (!(await this.all()).some((v) => v.id === id)) throw new Error(`no version ${id}`);
      await this.commit(by, "");
      const names = (await this.git("ls-tree", "-z", "--name-only", id)).toString("utf8").split("\0").filter((f) => f && KEPT.test(f) && basename(f) === f);
      // The page last: it is what is watched, and given to the others.
      for (const f of names.sort((a, b) => Number(a === DASHBOARD) - Number(b === DASHBOARD))) {
        const tmp = join(this.dir, `.${f}.${process.pid}`);
        writeFileSync(tmp, await this.file(id, f));
        renameSync(tmp, join(this.dir, f));
      }
      await this.commit(by, why);
    });
  }

  private async commit(by: string, why: string): Promise<void> {
    if (!existsSync(join(this.dir, DASHBOARD))) return;
    await this.made();
    const files = readdirSync(this.dir).filter((f) => { const st = lstatSync(join(this.dir, f)); return KEPT.test(f) && st.isFile() && st.size <= MAX_BYTES; });
    if (!files.includes(DASHBOARD)) return;
    await this.git("read-tree", "--empty");
    await this.git("add", "-f", "--", ...files);
    const last = (await this.all()).length;
    if (last && (await this.git("write-tree")).equals(await this.git("rev-parse", "HEAD^{tree}"))) return;
    const who = by.replace(/[<>\r\n]/g, "") || "?";
    await this.git("-c", `user.name=${who}`, "-c", "user.email=", "commit", "-q", "--allow-empty-message", "-m", why.trim().split("\n")[0].slice(0, WHY_CHARS));
    if ((last + 1) % PACK_EVERY === 0) await this.git("gc", "-q", "--prune=now");
  }

  private async made(): Promise<void> {
    if (existsSync(join(this.repo, "HEAD"))) return;
    mkdirSync(this.repo, { recursive: true, mode: 0o700 });
    await this.git("init", "-q");
    mkdirSync(join(this.repo, "info"), { recursive: true });
    writeFileSync(join(this.repo, "info", "attributes"), "* -text -filter -ident\n");    // byte for byte, whatever the folder's own say
  }

  private async all(): Promise<Version[]> {
    if (!existsSync(join(this.repo, "HEAD"))) return [];
    if (!(await this.git("for-each-ref")).length) return [];
    return (await this.git("log", "--reverse", "--format=%H%x1f%ct%x1f%an%x1f%s")).toString("utf8").split("\n").filter(Boolean).map((l) => {
      const [id, at, by, why] = l.split("\x1f");
      return { id, at: Number(at) * 1000, by, why };
    });
  }

  private file(id: string, name: string): Promise<Buffer> {
    if (!/^[0-9a-f]{40,64}$/.test(id)) throw new Error("not a version");
    return this.git("cat-file", "blob", `${id}:${name}`);
  }

  // The person's own git settings, hooks and programs have no part in it.
  private git(...args: string[]): Promise<Buffer> {
    const env = { PATH: process.env.PATH, HOME: this.repo, LC_ALL: "C", GIT_DIR: this.repo, ...(args[0] === "init" ? {} : { GIT_WORK_TREE: this.dir }), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
    return new Promise((resolve, reject) => execFile("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.bare=false", ...args],
      { cwd: this.dir, env, encoding: "buffer", maxBuffer: 4 * MAX_BYTES, timeout: 60_000 }, (e, out, said) => (e ? reject(new Error(said.toString().trim() || e.message)) : resolve(out))));
  }

  // One thing at a time in a repository, whoever asks.
  private inTurn<T>(what: () => Promise<T>): Promise<T> {
    const next = (queues.get(this.repo) ?? Promise.resolve()).then(what, what);
    queues.set(this.repo, next.catch(() => {}));
    return next;
  }
}
