import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide, defaults, inside, judge, projectsIn, tooWide, type Grant, type Permissions, judgeNotebook } from "../src/core/workingFolder.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "wf-home-")));
const project = join(home, "project");
const other = join(home, "project-b");
[project, other, join(home, "data"), join(home, ".maqi"), join(home, ".cache")].forEach((d) => mkdirSync(d));
symlinkSync(other, join(project, "link"));
symlinkSync(join(other, "not-made-yet.py"), join(project, "later"));

const edit = (file_path: string, more = {}) => decide({ title: "write", kind: "other", rawInput: { file_path, ...more } }, project, home);
const allowing = (...grants: Grant[]): Permissions => ({ ...defaults(), grants });
const said = (v: { decision: string; why: string }) => `${v.decision} ${v.why}`;

test("where a file is decides: the working folder, elsewhere, or a protected place", () => {
  const cases: Record<string, string> = {
    [`${project}/new/a.py`]: "allow inside", "src/a.py": "allow inside", "~/project/a.py": "allow inside",
    [`${other}/a.py`]: "ask outside", "../project-b/a.py": "ask outside", "/etc/hosts": "ask outside",
    [`${project}/link/a.py`]: "ask outside",
    [`${project}/data/a.txt`]: "ask data", "src/data/loader.py": "ask data", "data.py": "allow inside", [`${project}/later`]: "ask outside", [`${project}/.git/config`]: "reject protected", "AGENTS.md": "reject protected",
    [`${other}/CLAUDE.md`]: "reject protected", "out.parquet": "reject protected", "~/.ssh/config": "reject protected",
    "/run/maqi/any/file": "reject protected", "~/.maqi/x": "reject protected", "~/.maqi/memory/x.md": "ask outside",
    "a.ipynb": "ask notebook", "a.csv": "ask csv", "..a.py": "allow inside",
  };
  for (const [path, want] of Object.entries(cases)) assert.equal(said(edit(path)), want, path);
});

test("full access is always put to the person, and never opens a protected file", () => {
  assert.equal(said(edit("a.py", { sandbox_permissions: "danger-full-access" })), "ask fullAccess");
  assert.equal(said(edit("AGENTS.md", { sandbox_permissions: "danger-full-access" })), "reject protected");
});

test("a command the sandbox keeps in the folder runs; the others are put to the person", () => {
  const run = (command: string, access?: string, folder = project) => said(decide({ title: "bash", rawInput: { command, sandbox_permissions: access } }, folder, home));
  assert.equal(run("make", "workspace-write"), "allow inside");
  assert.equal(run("git commit -m x", "workspace-write"), "allow inside");
  for (const c of ["rm -r data", "echo x >AGENTS.md", "cp a ./.git/hooks/x", "mv a b.parquet", "python -c \"d.to_parquet('x.parquet')\""]) assert.equal(run(c, "workspace-write"), "ask named", c);
  for (const c of ["ls data", "python read.py data/a.parquet 2>&1", "head a.parquet 2>/dev/null"]) assert.equal(run(c, "workspace-write"), "allow inside", c);
  assert.equal(run("make", "workspace-write", home), "ask noFolder");
  assert.equal(run("make", "danger-full-access"), "ask fullAccess");
  assert.equal(run("make"), "ask unconfined");
  assert.deepEqual(decide({}, project, home), { decision: "ask", why: "unconfined", target: "" });
});

test("always allow covers what it names, and never a protected file", () => {
  const act = (file_path: string) => ({ title: "write", rawInput: { file_path, sandbox_permissions: "danger-full-access" } });
  const first = decide(act(`${other}/a.py`), project, home);
  assert.deepEqual(first.grant, { kind: "folder", of: other });
  const later = (path: string) => said(decide(act(path), project, home, allowing(first.grant!)));
  assert.equal(later(`${other}/b/c.py`), "allow inside");
  assert.equal(later(`${other}/AGENTS.md`), "reject protected");
  assert.equal(later(`${other}/a.csv`), "ask csv");
  assert.equal(later("/etc/hosts"), "ask outside");
  assert.deepEqual(decide(act("~/a.py"), project, home).grant, { kind: "file", of: join(home, "a.py") }, "never the whole home");
  const csv = decide(act("a.csv"), project, home).grant!;
  assert.equal(said(decide(act("a.csv"), project, home, allowing(csv))), "allow inside");
  assert.equal(said(decide(act("b.csv"), project, home, allowing(csv))), "ask csv");
  const loader = decide(act(`${project}/src/data/a.py`), project, home).grant!;
  assert.deepEqual(loader, { kind: "folder", of: join(project, "src/data") });
  assert.equal(said(decide(act("src/data/b.py"), project, home, allowing(loader))), "allow inside");
  assert.equal(said(decide(act("src/data/b.parquet"), project, home, allowing(loader))), "reject protected");
  const run = (command: string, access: string) => decide({ title: "bash", rawInput: { command, sandbox_permissions: access } }, project, home, allowing({ kind: "command", of: "rm data/a" }));
  assert.deepEqual(["workspace-write", "danger-full-access"].map((x) => said(run("rm data/a", x))), ["allow inside", "ask fullAccess"]);
  assert.equal(run("python job.py", "danger-full-access").grant, undefined, "the script can change before the next run");
});

test("another agent's edit is read from its kind and its one location; several files are asked", () => {
  const at = (locations: string[]) => said(decide({ title: "Edit a.py", kind: "edit", locations }, project, home));
  assert.equal(at([`${project}/a.py`]), "allow inside");
  assert.equal(at([`${project}/a.py`, "/etc/hosts"]), "ask unconfined");
  assert.equal(at([`${project}/a.py`, `${project}/AGENTS.md`]), "reject protected");
});

test("a home, or a folder above it, lets nothing through", () => {
  assert.equal(tooWide(home, home), true);
  assert.equal(tooWide("/", home), true);
  assert.equal(tooWide(project, home), false);
  assert.equal(said(decide({ title: "write", rawInput: { file_path: `${project}/a.py` } }, home, home)), "ask noFolder");
});

test("a name that only starts the same is not inside", () => {
  assert.equal(inside(other, project), false);
  assert.equal(inside(project, project), true);
});

test("the projects offered leave out hidden and data folders", () => {
  assert.deepEqual(projectsIn(home), [project, other]);
  assert.deepEqual(projectsIn("/nowhere"), []);
});

test("the person's choices tighten a conversation: ask first, read only, nothing outside", () => {
  const p = (more: Partial<Permissions>) => ({ ...defaults(), ...more });
  const file = (path: string, more: Partial<Permissions>) => said(decide({ title: "write", rawInput: { file_path: path } }, project, home, p(more)));
  const run = (access: string, more: Partial<Permissions>) => said(decide({ title: "bash", rawInput: { command: "make", sandbox_permissions: access } }, project, home, p(more)));
  assert.deepEqual([file("a.py", { inside: "ask" }), run("workspace-write", { inside: "ask" })], ["ask byChoice", "ask byChoice"]);
  assert.deepEqual([file("a.py", { inside: "read" }), run("workspace-write", { inside: "read" }), run("danger-full-access", { inside: "read" })],
    ["reject byChoice", "reject byChoice", "reject byChoice"]);
  assert.deepEqual([file("/etc/hosts", { outside: "refuse" }), run("danger-full-access", { outside: "refuse" }), file("a.py", { outside: "refuse" })],
    ["reject byChoice", "reject byChoice", "allow inside"]);
  const grants: Grant[] = [{ kind: "folder", of: other }];
  assert.equal(file(`${other}/a.py`, { outside: "refuse", grants }), "allow inside", "a folder allowed by name stays allowed");
  assert.equal(file("a.py", { inside: "read", grants: [{ kind: "folder", of: project }] }), "reject byChoice");
});

test("a conversation's own run directory is written to like its folder, what is beside it is not", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "bh-run-"))), folder = join(home, "p"), run = join(home, ".local/state/x/sessions/a");
  for (const d of [folder, run]) mkdirSync(d, { recursive: true });
  const at = (path: string, permissions = defaults()) => judge({ folder, home, permissions, trusted: true, run }, { title: "write", rawInput: { file_path: path, sandbox_permissions: "workspace-write" } }).decision;
  assert.deepEqual([join(run, "tools/a.py"), join(run, "../b/a.py"), join(home, "x.py"), join(folder, "a.py")].map((f) => at(f)), ["allow", "ask", "ask", "allow"]);
  assert.equal(at(join(run, "tools/a.py"), { ...defaults(), inside: "ask", outside: "refuse" }), "reject", "the person's tighter choice holds there too");
});

test("notebook cells: changed in the folder, never run without a yes, closed in a colleague's chat", () => {
  const go = (act: "edit" | "run", path: string, over: object = {}, only?: any) => judgeNotebook({ folder: "/h/p", home: "/h", permissions: { ...defaults(), ...over }, trusted: true, only }, act, path).decision;
  assert.deepEqual([go("edit", "/h/p/a.ipynb"), go("run", "/h/p/a.ipynb"), go("edit", "/h/q/a.ipynb"), go("run", "/h/q/a.ipynb")], ["allow", "ask", "ask", "ask"]);
  const always = { grants: [{ kind: "notebook", of: "/h/p/a.ipynb" }] }, theirs = { folder: "/h/p", page: "/h/p", own: "/h/o" };
  assert.deepEqual([go("run", "/h/p/a.ipynb", always), go("run", "/h/p/b.ipynb", always)], ["allow", "ask"]);
  assert.deepEqual([go("run", "/h/p/a.ipynb", { ...always, inside: "read" }), go("run", "/h/q/a.ipynb", { outside: "refuse" })], ["reject", "reject"]);
  assert.deepEqual([go("edit", "/h/p/a.ipynb", always, theirs), go("run", "/h/p/a.ipynb", always, theirs)], ["reject", "reject"]);
});
