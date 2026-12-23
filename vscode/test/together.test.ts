import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { ConversationStore, type Line } from "../src/core/conversationStore.ts";
import { groupsOf, share, sharesIn, turnsDir } from "../src/core/sharing.ts";
import { askingNow, beat, claim, finish, since, takeIn, turnsOf, unheard } from "../src/core/together.ts";

const { uid, gid } = userInfo();
const ann = { username: "ann", uid }, ben = { username: "ben", uid: uid + 1 };
const ask = (text: string): Line => ({ t: "prompt", content: [{ type: "text", text }] });
const tool = (id: string): Line => ({ t: "update", update: { sessionUpdate: "tool_call", toolCallId: id, title: "bash" } });

function chat(writers = ["ben"]) {
  const home = mkdtempSync(join(tmpdir(), "together-"));
  mkdirSync(join(home, "shared")); mkdirSync(join(home, "research"));
  symlinkSync(join(home, "research"), join(home, "shared", "research"));
  writeFileSync(join(home, "group"), `research:x:${gid}:ann,ben,cat\n`);
  // One account in the test: both names are its own.
  writeFileSync(join(home, "passwd"), `ann:x:${uid}:1::/:/bin/sh\nben:x:${uid}:1::/:/bin/sh\ncat:x:${uid}:1::/:/bin/sh\n`);
  const store = new ConversationStore(join(home, "state"));
  const record = store.start({ agent: "a", session: "s", model: "m", school: "x", cwd: "/p" });
  record.append([ask("first"), { t: "stop", reason: "end_turn" }]);
  share(groupsOf(home, ann, home)[0], ann, { kind: "chat", name: "Ports", file: record.file }, ["ben", "cat"], writers);
  const s = sharesIn(groupsOf(home, ben, home), ben, home)[0];
  return { home, store, record, s, dir: turnsDir(s) };
}

test("a turn is one person's until it ends, then reaches the others once; their calls keep apart", () => {
  const { home, store, record, s } = chat();
  const got = claim(s, ben, 0, ask("mine"), home) as { n: number };
  assert.equal(got.n, 1);
  assert.deepEqual(claim(s, ann, 0, ask("me too"), home), { busy: "ben" });
  assert.equal(takeIn(s, record, 0, home), 0, "not before its answer");
  const own = store.continued(s.file, "Ports", { cwd: "/b", school: "x" }, { owner: "ann", more: [], joined: true })!;
  assert.equal(store.joined(s.file), own.conversation.file);
  own.conversation.asked(1, "ben");
  own.conversation.append([ask("mine password=hunter2hunter2"), tool("c1"), { t: "stop", reason: "end_turn" }]);
  finish(s, ben, 1, own.conversation);
  assert.doesNotMatch(readFileSync(join(turnsDir(s), "0001.jsonl"), "utf8"), /hunter2/);
  assert.equal(takeIn(s, record, 0, home), 1);
  const o = store.read(record.file)!;
  assert.deepEqual(o.transcript.map((e) => (e.kind === "user" ? [e.by ?? "", e.text.slice(0, 5)] : e.kind === "tool" ? e.id : "")), [["", "first"], ["ben", "mine "], "1:c1"]);
  assert.equal(takeIn(s, record, o.turn, home), 0);
  assert.deepEqual(unheard(o.transcript, "ann").length, 2);
  assert.equal(claim(s, ann, o.turn, ask("next"), home) && askingNow(s, home)?.by, "ann");
});

test("a turn that never began is given back; one whose person is gone frees the chat", () => {
  const { home, s, dir } = chat();
  claim(s, ben, 0, ask("mine"), home);
  finish(s, ben, 1, undefined);
  assert.deepEqual(readdirSync(dir), []);
  claim(s, ben, 0, ask("mine"), home);
  const f = join(dir, "0001.jsonl"), old = new Date(Date.now() - 600_000);
  utimesSync(f, old, old);
  assert.equal(askingNow(s, home), undefined);
  beat(s, 1);
  assert.equal(askingNow(s, home)?.by, "ben");
});

test("only who may write is read, under their account's name; links, broken lines and strangers are not", () => {
  const { home, s, dir } = chat();
  assert.equal((statSync(dir).mode & 0o7777).toString(8), "3770");
  const put = (n: number, by: string) => writeFileSync(join(dir, `000${n}.jsonl`), `{"t":"by","by":"${by}"}\nnot json\n${JSON.stringify(ask("x"))}\n{"t":"title","title":"stolen"}\n{"t":"stop","reason":"end_turn"}\n`);
  put(1, "ben"); put(2, "cat"); put(3, "root");
  symlinkSync(join(dir, "0001.jsonl"), join(dir, "0004.jsonl"));
  assert.deepEqual(turnsOf(s, home).map((t) => [t.n, t.by, t.lines.map((l) => l.t)]), [[1, "ben", ["prompt", "stop"]]]);
  assert.deepEqual(since(s, 0, home).map((t) => t.n), [1]);
});
