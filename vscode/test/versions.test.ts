import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Versions } from "../src/core/versions.ts";

function board() {
  const top = mkdtempSync(join(tmpdir(), "versions-")), dir = join(top, "project/dashboards/x"), repo = join(top, "state/x.git");
  mkdirSync(dir, { recursive: true });
  const put = (f: string, text: string) => writeFileSync(join(dir, f), text), read = (f: string) => readFileSync(join(dir, f), "utf8");
  return { top, dir, repo, put, read, versions: new Versions(repo, dir) };
}

test("the page and its code are kept at each change, and an earlier one comes back without losing any", async () => {
  const { dir, repo, put, read, versions } = board();
  assert.deepEqual(await versions.list(), []);
  await versions.keep("ann", "nothing yet");
  put("dashboard.html", "one\r\n"); put("build.py", "1"); put(".gitattributes", "* text=auto");
  await versions.keep("ann", "draw it\nmore");
  await versions.keep("ann", "nothing changed");
  put("dashboard.html", "two"); put("build.py", "2");
  await versions.keep("bob <b@x>", "add a tab");
  put("dashboard.html", "by hand"); put("new.py", "3");
  const [first, second] = await versions.list();
  assert.deepEqual([first.by, first.why, second.by, second.why], ["ann", "draw it", "bob b@x", "add a tab"]);
  assert.equal(await versions.page(first.id), "one\r\n");
  await versions.use(first.id, "ann", "back");
  assert.deepEqual([read("dashboard.html"), read("build.py"), read("new.py")], ["one\r\n", "1", "3"]);
  const all = await versions.list();
  assert.equal(all.length, 4);
  assert.equal(await versions.page(all[2].id), "by hand", "what was there is kept first");
  assert.equal(existsSync(join(dir, ".git")), false);
  assert.equal(execFileSync("stat", ["-c", "%a", repo], { encoding: "utf8" }).trim(), "700");
});

test("no link, no hidden file, nothing laid aside, and no program of the person's own is run", async () => {
  const { top, dir, repo, put, versions } = board();
  writeFileSync(join(top, "private.json"), "secret");
  put("dashboard.html", "one"); put(".env", "x"); put("dashboard.previous.html", "x"); put("build.proposed.txt", "x"); put("a.parquet", "x"); put("--all.py", "odd name");
  symlinkSync(join(top, "private.json"), join(dir, "data.json"));
  await versions.keep("ann", "");
  const names = execFileSync("git", ["--git-dir", repo, "ls-tree", "--name-only", "HEAD"], { encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(names, ["--all.py", "dashboard.html"]);
  await assert.rejects(versions.page("HEAD"), /not a version/);
  await assert.rejects(versions.use("f".repeat(40), "ann", ""), /no version/);
});

test("many at once are kept in turn, and packed", async () => {
  const { put, repo, versions } = board();
  for (let i = 0; i < 21; i++) { put("dashboard.html", `page ${i}`); await Promise.all([versions.keep("ann", `${i}`), versions.list()]); }
  assert.equal((await versions.list()).length, 21);
  assert.match(execFileSync("git", ["--git-dir", repo, "count-objects", "-v"], { encoding: "utf8" }), /packs: 1/);
});
