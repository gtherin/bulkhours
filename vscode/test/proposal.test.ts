import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hunksOf, proposed } from "../src/core/proposal.ts";

const dir = mkdtempSync(join(tmpdir(), "bh-prop-"));
const file = (name: string, text: string | Buffer) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const of = (raw: object, path: string, diffs: any[] = []) => proposed(raw, [path], diffs, (p) => p);

test("an edit is told on the whole file: once, everywhere, with CRLF, and `$` taken literally", () => {
  const a = file("a.py", "x = 1\ny = x\nx = 1\n");
  assert.deepEqual(of({ old_string: "y = x", new_string: "y = '$&'" }, a), [{ path: a, before: "x = 1\ny = x\nx = 1\n", after: "x = 1\ny = '$&'\nx = 1\n", whole: true }]);
  assert.equal(of({ old_string: "x = 1", new_string: "x = 2", replace_all: true }, a)[0].after, "x = 2\ny = x\nx = 2\n");
  const w = file("w.py", "a\r\nb\r\nc\r\n");
  assert.equal(of({ old_string: "a\nb", new_string: "a\nB" }, w)[0].after, "a\r\nB\r\nc\r\n");
});

test("a write is compared with what is there; what cannot be placed is shown as said", () => {
  const a = file("b.py", "old\n"), none = join(dir, "none.py");
  assert.deepEqual(of({ content: "new\n" }, a), [{ path: a, before: "old\n", after: "new\n", whole: true }]);
  assert.deepEqual(of({ content: "" }, none), [{ path: none, before: null, after: "", whole: true }]);
  assert.deepEqual(of({ old_string: "absent", new_string: "b" }, a), [{ path: a, before: "absent", after: "b", whole: false }]);
  assert.equal(of({ content: "t" }, file("c.bin", Buffer.from([0, 1, 2])))[0].whole, false, "a binary file is not shown as text");
  assert.deepEqual(of({}, a, [{ path: a, oldText: "old", newText: "young" }])[0].after, "young\n", "an agent that sends a diff");
  assert.deepEqual(of({ patch: "*** Update File" }, a), [{ path: a, before: null, after: "*** Update File", whole: false }]);
  assert.deepEqual(of({ command: "ls" }, a), []);
});

test("only what differs is drawn, three lines around it, far changes apart, long ones cut and counted", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `l${i + 1}`), next = [...lines];
  next[9] = "ten"; next.splice(30, 1);
  const d = hunksOf(lines.join("\n") + "\n", next.join("\n") + "\n");
  assert.deepEqual(d.hunks.map((h) => [h.line, h.rows.map((r) => r.sign).join("")]), [[7, "   -+   "], [28, "   -   "]]);
  assert.deepEqual([d.added, d.removed, d.more], [1, 2, 0]);
  const made = hunksOf(null, Array(400).fill("z").join("\n"));
  assert.deepEqual([made.added, made.hunks[0].rows.length, made.more, made.hunks[0].line], [400, 300, 100, 1]);
  assert.deepEqual(hunksOf("same\n", "same\n").hunks, []);
});
