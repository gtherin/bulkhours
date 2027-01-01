import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { servedBy } from "../src/core/servedBy.ts";

// dsh's log (0.3.0-rc.4): compressed frames, each a few lines, added one by one.
const frame = (...lines: object[]) => zstdCompressSync(Buffer.from(lines.map((l) => JSON.stringify(l) + "\n").join("")));
const reply = (time: number, responseModel?: string) => ({ type: "assistant/message", time, data: { replayState: { response: { model: "fast", ...(responseModel ? { responseModel } : {}) } } } });
function home(...frames: Buffer[]): Record<string, string> {
  const h = mkdtempSync(join(tmpdir(), "bh-served-")), dir = join(h, "sessions", "--work--", "session-1");
  mkdirSync(join(h, "sessions", "--other--"), { recursive: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "session.v4.jsonl.zstd"), Buffer.concat(frames));
  return { DSH_HOME: h };
}

test("the backup that answered since the question is named", () => {
  const h = home(frame({ type: "session" }), frame(reply(10, "a/Old")), frame({ type: "step/start", time: 20 }, reply(21, "zai-org/GLM-5.3")), frame({ type: "session/title", time: 22 }));
  assert.equal(servedBy(h, "session-1", 20), "zai-org/GLM-5.3");
  assert.equal(servedBy(h, "session-1", 22), "", "an earlier answer's backup is not this one's");
});

test("the model asked for answered, or nothing can be read: no backup is named", () => {
  assert.equal(servedBy(home(frame(reply(10, "a/Old")), frame(reply(21))), "session-1", 20), "");
  assert.equal(servedBy(home(Buffer.from("not a log")), "session-1", 0), "");
  assert.equal(servedBy(home(frame(reply(5, "a/B"))), "session-2", 0), "");
  assert.equal(servedBy({ DSH_HOME: "/nowhere" }, "session-1", 0), "");
  assert.equal(servedBy(home(frame(reply(5, "a/B"))), "../session-1", 0), "");
});

test("a frame being written at the end does not hide the ones before", () => {
  assert.equal(servedBy(home(frame(reply(21, "x/Y")), frame(reply(22)).subarray(0, 12)), "session-1", 20), "x/Y");
});
