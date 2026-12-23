import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { chatIn, groupsOf, hubOf, keyOf, loginOf, oldShares, pageIn, put, refresh, share, sharesIn, turnsDir, unshare, withoutKeys } from "../src/core/sharing.ts";

const { uid } = userInfo();
const line = (text: string) => JSON.stringify({ t: "prompt", content: [{ type: "text", text }] }) + "\n";
const later = (file: string, s = 5) => utimesSync(file, new Date(), new Date(Date.now() + s * 1000));
const mode = (p: string) => (statSync(p).mode & 0o7777).toString(8);

// One machine, one account in the test: every name is its own, each with a home.
function machine(names = ["ann", "ben", "cat"]) {
  const root = mkdtempSync(join(tmpdir(), "hub-")), pub = join(root, "pub");
  mkdirSync(join(pub, "chats"), { recursive: true });
  writeFileSync(join(root, "passwd"), names.map((n) => `${n}:x:${uid}:1::/:/bin/sh\n`).join(""));
  writeFileSync(join(root, "group"), `other:x:1:zoe\nresearch:x:2:${names.join()}\n`);
  const at = (who: string) => {
    const home = join(root, "home", who);
    if (!existsSync(home)) { mkdirSync(join(home, "shared"), { recursive: true }); symlinkSync(pub, join(home, "shared", "pub")); }
    return hubOf(home, { username: who, uid }, join(home, "copies"), root)!;
  };
  const item = { name: "Ports 2026", file: join(root, "c.jsonl") };
  writeFileSync(item.file, line("one"));
  const seen = (who: string) => sharesIn(at(who));
  const text = (who: string) => seen(who).map((s) => readFileSync(s.file, "utf8")).join("");
  return { root, item, at, seen, text };
}
const everything = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((d) => (d.isDirectory() ? everything(join(dir, d.name)) : d.name + readFileSync(join(dir, d.name), "latin1"))).join("\n");

test("a write in a shared folder never follows what a colleague put there, and leaves nothing behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "put-")), mine = join(dir, "mine"), to = join(dir, "0001.jsonl");
  writeFileSync(mine, "private");
  symlinkSync(mine, to);
  put(to, "shared");
  assert.deepEqual([readFileSync(mine, "utf8"), readFileSync(to, "utf8"), mode(to), readdirSync(dir).length], ["private", "shared", "644", 2]);
});

test("everybody can open the files; only who was picked reads them, and nothing in them says what or with whom", () => {
  const m = machine();
  ["ann", "ben", "cat"].forEach(m.at);
  share(m.at("ann"), m.item, ["ben"]);
  const [got] = m.seen("ben");
  assert.deepEqual([got.name, got.owner, got.mine, readFileSync(got.file, "utf8")], ["Ports 2026", "ann", false, line("one")]);
  assert.deepEqual(m.seen("cat"), []);
  const own = join(m.root, "pub/chats/ann");
  assert.doesNotMatch(everything(own), /Ports|prompt|"ben"|c\.jsonl/);
  assert.deepEqual([own, got.place, chatIn(got), join(got.place, "share.json")].map(mode), ["755", "755", "644", "644"]);
  assert.equal(mode(join(m.root, "home/ann/.local/state/shared-chats/ann.key")), "600");
  assert.equal(mode(got.file), "600");
});

test("a file put in another's place, or altered, does not open", () => {
  const m = machine();
  ["ann", "ben"].forEach(m.at);
  share(m.at("ann"), m.item, ["ben"]);
  const [got] = m.seen("ben"), sealed = readFileSync(chatIn(got));
  writeFileSync(pageIn(got), sealed);
  sealed[sealed.length - 1] ^= 1;
  writeFileSync(chatIn(got), sealed); later(chatIn(got));
  assert.deepEqual(m.seen("ben"), []);
});

test("who is taken out reads nothing that comes next; who stays reads all of it", () => {
  const m = machine();
  ["ann", "ben", "cat"].forEach(m.at);
  share(m.at("ann"), m.item, ["ben", "cat"], ["ben"]);
  const [was] = m.seen("cat"), copy = m.seen("cat")[0].file;
  assert.ok(existsSync(copy));
  share(m.at("ann"), m.item, ["ben"], ["ben"]);
  writeFileSync(m.item.file, line("two"), { flag: "a" }); later(m.item.file);
  refresh(m.at("ann"), m.seen("ann"));
  assert.deepEqual([m.seen("cat"), existsSync(copy)], [[], false], "their opened copy goes too");
  assert.equal(m.text("ben"), line("one") + line("two"));
  const [now] = m.seen("ben");
  assert.equal(now.place, was.place, "the same share");
  assert.ok(!was.keys.some((k) => k.equals(now.keys[0])));
  assert.ok(now.keys.some((k) => k.equals(was.keys[0])), "turns written before still open");
});

test("someone without a key yet is waited for, and reads once they have one; a new key is followed", () => {
  const m = machine();
  share(m.at("ann"), m.item, ["ben"]);
  assert.equal(keyOf(m.at("ann"), "ben"), undefined);
  assert.deepEqual(m.seen("ben"), []);
  refresh(m.at("ann"), m.seen("ann"));
  assert.equal(m.text("ben"), line("one"));
  unlinkSync(join(m.root, "home/ben/.local/state/shared-chats/ben.key"));
  assert.deepEqual(m.seen("ben"), []);
  refresh(m.at("ann"), m.seen("ann"));
  assert.equal(m.text("ben"), line("one"));
});

test("a chat follows without what looks like a key; its owner alone ends it, and a lost record leaves its last version", () => {
  const m = machine(), key = `sk-${"a1B2".repeat(8)}`;
  ["ann", "ben"].forEach(m.at);
  writeFileSync(m.item.file, line(`use ${key}`));
  share(m.at("ann"), m.item, ["ben"]);
  assert.equal(m.text("ben"), line("use [key removed]"));
  writeFileSync(m.item.file, line('password = "hunter2hunter2"\nTOKEN=abcdefghijklmnop')); later(m.item.file);
  refresh(m.at("ben"), m.seen("ben"));
  assert.equal(m.text("ben"), line("use [key removed]"), "a reader's panel writes nothing");
  refresh(m.at("ann"), m.seen("ann"));
  assert.equal(m.text("ben"), line('password = "[key removed]"\nTOKEN=[key removed]'));
  unlinkSync(m.item.file);
  refresh(m.at("ann"), m.seen("ann"));
  unshare(m.seen("ben")[0]);
  assert.equal(m.seen("ben").length, 1);
  unshare(m.seen("ann")[0]);
  assert.deepEqual([m.seen("ben"), readdirSync(join(m.root, "pub/chats/ann"))], [[], ["key"]]);
});

test("only a folder its own account made counts; no public folder, no sharing", () => {
  const m = machine();
  m.at("ann");
  writeFileSync(join(m.root, "passwd"), `ann:x:${uid}:1::/:/bin/sh\nben:x:${uid + 1}:1::/:/bin/sh\n`);
  mkdirSync(join(m.root, "pub/chats/ben")); writeFileSync(join(m.root, "pub/chats/ben/key"), "planted");
  assert.equal(keyOf(m.at("ann"), "ben"), undefined);
  assert.equal(hubOf(join(m.root, "home/ann"), { username: "ben", uid: uid + 1 }, "", m.root), undefined);
  assert.equal(hubOf("/nowhere", { username: "ann", uid }, "", m.root), undefined);
});

test("a broken card, a link for a chat: not a share, and no harm to the others", () => {
  const m = machine();
  ["ann", "ben"].forEach(m.at);
  share(m.at("ann"), m.item, ["ben"]);
  const again = join(m.root, "again.jsonl"); writeFileSync(again, line("other"));
  share(m.at("ann"), { name: "Ports 2026", file: again }, ["ben"]);
  const got = m.seen("ben");
  assert.equal(got.length, 2, "two of one name are two");
  writeFileSync(join(got[0].place, "share.json"), "{");
  unlinkSync(chatIn(got[1])); symlinkSync("/etc/hosts", chatIn(got[1]));
  assert.deepEqual(m.seen("ben"), []);
});

test("who may edit is given a folder everybody can add to and nobody can clear; taken back, it is closed", () => {
  const m = machine();
  share(m.at("ann"), m.item, ["ben"], ["ben"]);
  assert.equal(mode(turnsDir(m.seen("ann")[0])), "1777");
  share(m.at("ann"), m.item, ["ben"]);
  assert.equal(mode(turnsDir(m.seen("ann")[0])), "755");
});

test("the readable shares of before are found, with a whole team as its people", () => {
  const m = machine(), home = join(m.root, "home/ann"), me = { username: "ann", uid };
  m.at("ann");
  const place = join(home, "shared/research/shared-chats/ann--ports");
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, "share.json"), JSON.stringify({ v: 1, kind: "chat", name: "Ports", people: ["*"], writers: ["ben"], source: m.item.file }));
  const [s] = oldShares(home, me, m.root);
  assert.deepEqual([s.name, s.people, s.writers, s.source, s.keys], ["Ports", ["ben", "cat"], ["ben"], m.item.file, []]);
  assert.deepEqual(oldShares(home, { username: "ben", uid: uid + 1 }, m.root), []);
  unshare(s);
  assert.equal(existsSync(place), false);
});

test("everyone of the person's groups can be picked, themselves aside", () => {
  const m = machine();
  assert.deepEqual(groupsOf({ username: "ann", uid }, m.root), [{ name: "research", people: ["ben", "cat"] }]);
  assert.deepEqual(groupsOf({ username: "zed", uid }, m.root), []);
});

test("ordinary text and code are left as they are", () => {
  for (const s of ["tokens: 1200 in, 300 out", "token = get_token(user)", "the secret: patience", "risk-adjusted returns", "sk-learn"]) assert.equal(withoutKeys(s), s);
  assert.equal(withoutKeys("-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"), "[key removed]");
});

test("on a hub, a team's people are Forgejo's, one's own teams first, signed in yet or not", () => {
  const m = machine();
  mkdirSync(join(m.root, "maqi"));
  writeFileSync(join(m.root, "maqi/members"), "# rendered\nAnn research\nCharles-Albert admins,research\nyadh.hafsi research\nmaqi-op research\n");
  writeFileSync(join(m.root, "maqi/uids"), "charles-albert cal 20009\nyadh-hafsi yadh-hafsi 20050\n");
  assert.deepEqual(groupsOf({ username: "ann", uid }, m.root), [{ name: "research", people: ["cal", "yadh-hafsi"] }, { name: "admins", people: ["cal"] }]);
  assert.deepEqual(["cal", "yadh-hafsi", "zoe"].map((a) => loginOf(a, m.root)), ["Charles-Albert", "yadh.hafsi", "zoe"]);
});
