import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { ConversationStore, type Line } from "../src/core/conversationStore.ts";
import { hubOf, openIn, putIn, refresh, share, sharesIn, turnsDir, unshare, type Me } from "../src/core/sharing.ts";
import { askingNow, beat, claim, entriesOf, finish, givePage, since, soFar, takePage, takeIn, turnsOf, unheard } from "../src/core/together.ts";

const { uid } = userInfo();
const ann = { username: "ann", uid }, ben = { username: "ben", uid };
const ask = (text: string): Line => ({ t: "prompt", content: [{ type: "text", text }] });
const tool = (id: string): Line => ({ t: "update", update: { sessionUpdate: "tool_call", toolCallId: id, title: "bash" } });

function chat(writers = ["ben"]) {
  const home = mkdtempSync(join(tmpdir(), "together-"));
  mkdirSync(join(home, "shared/pub/chats"), { recursive: true });
  // One account in the test: every name is its own.
  writeFileSync(join(home, "passwd"), ["ann", "ben", "cat"].map((n) => `${n}:x:${uid}:1::/:/bin/sh\n`).join(""));
  const at = (me: Me) => hubOf(home, me, join(home, `copies-${me.username}`), home)!;
  const store = new ConversationStore(join(home, "state"));
  const record = store.start({ agent: "a", session: "s", model: "m", school: "x", cwd: "/p" });
  record.append([ask("first"), { t: "stop", reason: "end_turn" }]);
  at(ben);
  share(at(ann), { name: "Ports", file: record.file }, ["ben", "cat"], writers);
  const s = sharesIn(at(ben))[0];
  return { home, store, record, s, dir: turnsDir(s), at, read: (f: string) => openIn(s, join(turnsDir(s), f))!.toString("utf8") };
}

test("a turn is one person's until it ends, then reaches the others once; their calls keep apart", () => {
  const { home, store, record, s, read } = chat();
  const got = claim(s, ben, 0, ask("mine"), home) as { n: number };
  assert.equal(got.n, 1);
  assert.deepEqual(claim(s, ann, 0, ask("me too"), home), { busy: "ben" });
  assert.equal(takeIn(s, record, 0, home), 0, "not before its answer");
  const own = store.continued(s.file, "Ports", { cwd: "/b", school: "x" }, { owner: "ann", more: [], joined: true })!;
  assert.equal(store.joined(s.file), own.conversation.file);
  own.conversation.asked(1, "ben");
  own.conversation.append([ask("mine password=hunter2hunter2"), tool("c1"), { t: "stop", reason: "end_turn" }]);
  finish(s, ben, 1, own.conversation);
  assert.doesNotMatch(read("0001.jsonl"), /hunter2/);
  assert.equal(takeIn(s, record, 0, home), 1);
  const o = store.read(record.file)!;
  assert.deepEqual(o.transcript.map((e) => (e.kind === "user" ? [e.by ?? "", e.text.slice(0, 5)] : e.kind === "tool" ? e.id : "")), [["", "first"], ["ben", "mine "], "1:c1"]);
  assert.equal(takeIn(s, record, o.turn, home), 0);
  assert.deepEqual(unheard(o.transcript, "ann").length, 2);
  assert.equal(claim(s, ann, o.turn, ask("next"), home) && askingNow(s, home)?.by, "ann");
});

test("an answer is followed as it is written, without its keys, and taken in once ended", () => {
  const { home, store, record, s } = chat();
  claim(s, ben, 0, ask("mine"), home);
  const own = store.continued(s.file, "Ports", { cwd: "/b", school: "x" }, { owner: "ann", more: [], joined: true })!.conversation;
  own.asked(1, "ben"); own.prompt([{ type: "text", text: "mine" }]);
  const say = (text: string) => own.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } } as any);
  const seen = () => entriesOf(askingNow(s, home)!).map((e) => ("text" in e ? e.text : e.kind));
  say("It is ");
  let told = soFar(s, ben, 1, [ask("mine"), ...own.running()], "");
  assert.deepEqual(seen(), ["mine", "It is "]);
  say("7, token=abcdefghijklmnop");
  for (let i = 0; i < 200 && !seen()[1].includes("7"); i++) { told = soFar(s, ben, 1, [ask("mine"), ...own.running()], told); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
  assert.deepEqual(seen(), ["mine", "It is 7, token=[key removed]"]);
  assert.equal(takeIn(s, record, 0, home), 0, "not in the record before its end");
  own.end("end_turn");
  finish(s, ben, 1, own);
  assert.deepEqual([askingNow(s, home), takeIn(s, record, 0, home)], [undefined, 1]);
});

test("the dashboard is one for all: the last version by who may edit; a reader's or an older one is not taken", () => {
  const { home, s, dir, at } = chat(), theirs = mkdtempSync(join(tmpdir(), "ben-")), mine = mkdtempSync(join(tmpdir(), "ann-"));
  const now = Date.now(), write = (d: string, text: string, at: number) => { writeFileSync(join(d, "dashboard.html"), text); utimesSync(join(d, "dashboard.html"), new Date(at), new Date(at)); };
  const page = (d: string) => readFileSync(join(d, "dashboard.html"), "utf8");
  assert.equal(takePage(s, theirs, home), "", "none yet");
  write(mine, "first", now - 9000); writeFileSync(join(mine, "page.html"), "drawing 1"); writeFileSync(join(mine, "data.json"), "[1]"); writeFileSync(join(mine, "build.py"), "ann's");
  const drawing = (d: string, f = "page.html") => readFileSync(join(d, f), "utf8");
  refresh(at(ann), sharesIn(at(ann)), () => join(mine, "dashboard.html"));
  assert.deepEqual([takePage(s, theirs, home), page(theirs), takePage(s, theirs, home)], ["ann", "first", ""]);
  assert.deepEqual(["page.html", "data.json", "build.py"].map((f) => drawing(theirs, f)), ["drawing 1", "[1]", "ann's"], "with what builds it");
  assert.ok(!readFileSync(join(s.place, "page.html"), "utf8").includes("drawing"), "sealed");
  claim(s, ben, 0, ask("change it"), home);
  givePage(s, 1, theirs, now);
  assert.deepEqual(readdirSync(dir), ["0001.jsonl"], "not changed in this turn: nothing given");
  write(theirs, "second", now + 10); writeFileSync(join(theirs, "build.py"), "ben's"); writeFileSync(join(theirs, "page.html"), "drawing 2");
  givePage(s, 1, theirs, now);
  // A link left in the folder is not followed: what it leads to is not given.
  const secret = join(mkdtempSync(join(tmpdir(), "home-")), "secret"); writeFileSync(secret, "ben's private file");
  unlinkSync(join(theirs, "data.json")); symlinkSync(secret, join(theirs, "data.json"));
  givePage(s, 1, theirs, now);
  assert.deepEqual(readdirSync(dir).sort(), ["0001.html", "0001.jsonl", "0001.page.html", "0001.py"]);
  assert.deepEqual([takePage(s, mine, home), page(mine), readFileSync(join(mine, "build.py"), "utf8"), readFileSync(join(mine, "dashboard.previous.html"), "utf8")], ["ben", "second", "ben's", "first"]);
  assert.deepEqual([drawing(mine), drawing(mine, "page.previous.html")], ["drawing 2", "drawing 1"], "his change is in the owner's next build");
  // Named as cat's, who may only read: as its turn, it does not count.
  putIn(s, join(dir, "0002.jsonl"), '{"t":"by","by":"cat"}\n{"t":"stop","reason":"end_turn"}\n');
  putIn(s, join(dir, "0002.html"), "third"); utimesSync(join(dir, "0002.html"), new Date(now + 5000), new Date(now + 5000));
  assert.deepEqual([takePage(s, mine, home), page(mine)], ["", "second"]);
  unshare(sharesIn(at(ann))[0]);
  assert.deepEqual(readdirSync(join(home, "shared/pub/chats/ann")), ["key"]);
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
  assert.equal((statSync(dir).mode & 0o7777).toString(8), "1777");
  const put = (n: number, by: string) => putIn(s, join(dir, `000${n}.jsonl`), `{"t":"by","by":"${by}"}\nnot json\n${JSON.stringify(ask("x"))}\n{"t":"title","title":"stolen"}\n{"t":"stop","reason":"end_turn"}\n`);
  put(1, "ben"); put(2, "cat"); put(3, "root");
  symlinkSync(join(dir, "0001.jsonl"), join(dir, "0004.jsonl"));
  writeFileSync(join(dir, "0005.jsonl"), '{"t":"by","by":"ben"}\n{"t":"stop","reason":"end_turn"}\n');   // not sealed
  assert.deepEqual(turnsOf(s, home).map((t) => [t.n, t.by, t.lines.map((l) => l.t)]), [[1, "ben", ["prompt", "stop"]]]);
  assert.deepEqual(since(s, 0, home).map((t) => t.n), [1]);
});

test("one chat open in two windows of one person: a question is written once, and one written twice before is read once", () => {
  const { home, store, record, at } = chat(), mine = sharesIn(at(ann))[0];
  claim(mine, ann, 0, ask("mine"), home);
  record.asked(1, "ann"); record.append([ask("mine")]);
  assert.equal(takeIn(mine, record, 0, home), 0, "the other window, while it is answered");
  refresh(at(ann), sharesIn(at(ann)));
  record.append([tool("c1"), { t: "stop", reason: "end_turn" }]);
  finish(mine, ann, 1, record);
  const before = readFileSync(record.file, "utf8");
  assert.equal(takeIn(mine, record, 0, home), 1, "news for that window");
  assert.equal(readFileSync(record.file, "utf8"), before);
  record.asked(2, "ann"); record.append([ask("two")]); record.asked(2, "ann"); record.append([ask("two"), { t: "stop", reason: "cancelled" }, tool("c2"), { t: "stop", reason: "end_turn" }]);
  assert.deepEqual(store.read(record.file)!.transcript.filter((e) => e.kind === "user").length, 3);
});
