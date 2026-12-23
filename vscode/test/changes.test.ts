import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Changes } from "../src/core/changes.ts";

const put = async (p: string, c: Buffer | null) => { if (c) writeFileSync(p, c); else rmSync(p); };
const file = (text: string | Buffer) => { const p = join(mkdtempSync(join(tmpdir(), "bh-ch-")), "f"); writeFileSync(p, text); return p; };
const edit = (c: Changes, p: string, text: string) => { c.before(p); writeFileSync(p, text); c.after(p); };

test("several edits of one file go back to the first, to the byte", async () => {
  const bytes = Buffer.from([0xff, 0, 0x80, 10]), p = file(bytes), c = new Changes();
  edit(c, p, "one");
  edit(c, p, "two");
  assert.deepEqual(await c.swap(put, () => false), { done: [p], left: [] });
  assert.ok(readFileSync(p).equals(bytes));
});

test("a file the person changed between two edits is listed and left", async () => {
  const p = file("a"), c = new Changes();
  edit(c, p, "one");
  writeFileSync(p, "person");
  edit(c, p, "two");
  assert.deepEqual(await c.swap(put, () => false), { done: [], left: [p] });
  assert.equal(readFileSync(p, "utf8"), "two");
});

test("two edits asked at once are both the assistant's", async () => {
  const p = file("a"), c = new Changes();
  c.before(p);
  writeFileSync(p, "one");
  c.before(p);
  writeFileSync(p, "two");
  c.after(p);
  c.after(p);
  assert.deepEqual((await c.swap(put, () => false)).done, [p]);
  assert.equal(readFileSync(p, "utf8"), "a");
});

test("a file too large to keep is listed, never put back; an edit that did nothing is not listed", async () => {
  const big = file(Buffer.alloc((5 << 20) + 1)), same = file("a"), c = new Changes();
  edit(c, big, "small");
  c.before(same);
  c.after(same);
  assert.deepEqual(c.changed.map((x) => x.path), [big]);
  assert.deepEqual((await c.swap(put, () => false)).left, [big]);
});

test("commands count for the request whose edits are listed, before or after them", () => {
  const p = file("a"), c = new Changes();
  c.begin();
  c.command();
  edit(c, p, "b");
  assert.equal(c.commands, true);
  c.begin();
  edit(c, p, "c");
  assert.equal(c.commands, false);
  c.command();
  assert.equal(c.commands, true);
});
