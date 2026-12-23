// The files the assistant's edits changed in the last request that changed
// any: each as it was just before, so the person sees the change and takes it
// back (audit, 2026-12-23). An edit is seen because it is allowed first; what
// a command writes is not, and the panel says so.
import { readFileSync, statSync } from "node:fs";

const MAX_BYTES = 5 << 20;

// null: no such file. `ours`: only the assistant changed it since `before`.
export type Change = { path: string; before: Buffer | null; after: Buffer | null; ours: boolean; writing: number };

function bytes(path: string): Buffer | null | undefined {
  try { return statSync(path).size > MAX_BYTES ? undefined : readFileSync(path); }
  catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined; }
}

const same = (a: Buffer | null | undefined, b: Buffer | null | undefined): boolean => a === b || Boolean(a && b && a.equals(b));

export class Changes {
  private list: Change[] = [];
  private fresh = true;
  private ranCommand = false;
  // A command allowed to write ran in the same request.
  commands = false;
  undone = false;

  get changed(): Change[] { return this.list.filter((c) => !same(c.before, c.after) || !c.ours); }

  // A request begins; the last changes stay until it changes something.
  begin(): void { this.fresh = true; this.ranCommand = false; }

  command(): void {
    this.ranCommand = true;
    if (!this.fresh) this.commands = true;
  }

  before(path: string): void {
    if (this.fresh) {
      this.list = [];
      this.fresh = this.undone = false;
      this.commands = this.ranCommand;
    }
    const now = bytes(path);
    let c = this.list.find((x) => x.path === path);
    // Too large or unreadable: listed, never put back.
    if (!c) this.list.push(c = { path, before: now ?? null, after: now ?? null, ours: now !== undefined, writing: 0 });
    // Changed by someone else between two of its edits.
    else if (!c.writing && !same(c.after, now)) c.ours = false;
    c.writing++;
  }

  after(path: string): void {
    const c = this.list.find((x) => x.path === path);
    if (!c) return;
    const now = bytes(path);
    if (now === undefined) c.ours = false; else c.after = now;
    c.writing = Math.max(0, c.writing - 1);
  }

  // Undo, or redo after an undo: only the files still as the assistant (or
  // the undo) left them.
  async swap(put: (path: string, content: Buffer | null) => Promise<void>, unsaved: (path: string) => boolean): Promise<{ done: string[]; left: string[] }> {
    const done: string[] = [], left: string[] = [];
    for (const c of this.changed) {
      const [from, to] = this.undone ? [c.before, c.after] : [c.after, c.before];
      if (!c.ours || unsaved(c.path) || !same(bytes(c.path), from)) { left.push(c.path); continue; }
      await put(c.path, to);
      done.push(c.path);
    }
    if (done.length) this.undone = !this.undone;
    return { done, left };
  }
}
