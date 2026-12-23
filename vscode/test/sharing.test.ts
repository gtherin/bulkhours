import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { EVERYONE, groupsOf, loginOf, put, reach, refresh, share, sharesIn, unshare, withoutKeys } from "../src/core/sharing.ts";

const { uid, gid } = userInfo();
const me = { username: "ann", uid }, ben = { username: "ben", uid: uid + 1 }, cat = { username: "cat", uid: uid + 2 };
function hub(members = "ann,ben,cat") {
  const home = mkdtempSync(join(tmpdir(), "hub-"));
  mkdirSync(join(home, "shared")); mkdirSync(join(home, "research"));
  symlinkSync(join(home, "research"), join(home, "shared", "research"));
  writeFileSync(join(home, "group"), `other:x:1:zoe\nresearch:x:${gid}:${members}\n`);
  writeFileSync(join(home, "passwd"), `ann:x:${uid}:1::/:/bin/sh\n`);
  const page = { kind: "dashboard" as const, name: "Ports 2026", file: join(home, "ports.html") };
  writeFileSync(page.file, "one");
  return { home, page, groups: (who = me) => groupsOf(home, who, home), seen: (who: typeof me) => sharesIn(groupsOf(home, who, home), who, home) };
}

test("a write in a shared folder never follows what a colleague put there, and leaves nothing behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "put-")), mine = join(dir, "mine"), to = join(dir, "0001.jsonl");
  writeFileSync(mine, "private");
  symlinkSync(mine, to);
  symlinkSync(mine, `${to}.${process.pid}.tmp`);
  put(to, "shared");
  assert.deepEqual([readFileSync(mine, "utf8"), readFileSync(to, "utf8"), (statSync(to).mode & 0o777).toString(8)], ["private", "shared", "640"]);
  assert.equal(readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 1, "only the planted one");
});

test("a group is offered with its other members; alone in it, or no shared folder, there is none", () => {
  assert.deepEqual(hub().groups().map((g) => [g.name, g.people]), [["research", ["ben", "cat"]]]);
  assert.deepEqual(hub("ann").groups(), []);
  assert.deepEqual(groupsOf("/nowhere", me), []);
});

test("only who was named sees it, under the name of the account that wrote it; the group reads, its owner alone writes", () => {
  const h = hub();
  share(h.groups()[0], me, h.page, ["ben"]);
  const [got] = h.seen(ben);
  assert.deepEqual([got.name, got.owner, got.mine, readFileSync(got.file, "utf8")], ["Ports 2026", "ann", false, "one"]);
  assert.deepEqual(h.seen(cat), []);
  const mode = (p: string) => (statSync(p).mode & 0o7777).toString(8);
  assert.deepEqual([dirname(dirname(got.file)), dirname(got.file), got.file].map(mode), ["3770", "2750", "640"]);
  share(h.groups()[0], me, h.page, [EVERYONE]);
  assert.equal(h.seen(cat).length, 1, "the same share, for all now");
});

test("a rebuilt page reaches its readers, a deleted one keeps its last version, and only its owner ends the sharing", () => {
  const h = hub();
  share(h.groups()[0], me, h.page, ["ben"]);
  writeFileSync(h.page.file, "two");
  utimesSync(h.page.file, new Date(), new Date(Date.now() + 5000));
  const [got] = h.seen(ben);
  refresh(h.seen(ben));
  assert.equal(readFileSync(got.file, "utf8"), "one", "a reader's panel writes nothing");
  refresh(h.seen(me));
  assert.equal(readFileSync(got.file, "utf8"), "two");
  unlinkSync(h.page.file);
  refresh(h.seen(me));
  assert.equal(readFileSync(got.file, "utf8"), "two");
  unshare(got);
  assert.ok(existsSync(got.file));
  unshare(h.seen(me)[0]);
  assert.deepEqual([h.seen(ben), existsSync(dirname(got.file))], [[], false]);
});

test("two pages of one name are two shares; a link or a broken card is not one", () => {
  const h = hub(), again = join(h.home, "again.html");
  writeFileSync(again, "other");
  const g = h.groups()[0];
  share(g, me, h.page, ["ben"]); share(g, me, { ...h.page, file: again }, ["ben"]);
  const got = h.seen(ben);
  assert.deepEqual(got.map((s) => readFileSync(s.file, "utf8")).sort(), ["one", "other"]);
  unlinkSync(got[0].file); symlinkSync("/etc/hosts", got[0].file);
  writeFileSync(join(dirname(got[1].file), "share.json"), "{");
  assert.deepEqual(h.seen(ben), []);
});

test("a chat is shared without what looks like a key, stays readable line by line, and follows", () => {
  const h = hub(), chat = join(h.home, "c.jsonl");
  const key = `sk-${"a1B2".repeat(8)}`;
  const line = (text: string) => JSON.stringify({ t: "prompt", content: [{ type: "text", text }] }) + "\n";
  writeFileSync(chat, line(`use ${key}`) + line('password = "hunter2hunter2"\nTOKEN=abcdefghijklmnop'));
  share(h.groups()[0], me, { kind: "chat", name: "Ports", file: chat }, ["ben"]);
  const [got] = h.seen(ben);
  assert.equal(got.kind, "chat");
  const read = () => readFileSync(got.file, "utf8").trim().split("\n").map((l) => JSON.parse(l).content[0].text);
  assert.deepEqual(read(), ["use [key removed]", 'password = "[key removed]"\nTOKEN=[key removed]']);
  writeFileSync(chat, line("and later"), { flag: "a" });
  utimesSync(chat, new Date(), new Date(Date.now() + 5000));
  refresh(h.seen(me));
  assert.equal(read()[2], "and later");
});

test("ordinary text and code are left as they are", () => {
  for (const s of ["tokens: 1200 in, 300 out", "token = get_token(user)", "the secret: patience", "risk-adjusted returns", "sk-learn"]) assert.equal(withoutKeys(s), s);
  assert.equal(withoutKeys("-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----"), "[key removed]");
});

test("on a hub, a team's people are Forgejo's, under their account here, signed in yet or not", () => {
  const h = hub("ann");
  mkdirSync(join(h.home, "maqi"));
  writeFileSync(join(h.home, "maqi/members"), "# rendered\nAnn research\nCharles-Albert owners,research\nyadh.hafsi research\nmaqi-op research\n");
  writeFileSync(join(h.home, "maqi/uids"), "charles-albert cal 20009\nyadh-hafsi yadh-hafsi 20050\n");
  assert.deepEqual(h.groups()[0].people, ["cal", "yadh-hafsi"]);
  assert.deepEqual(["cal", "yadh-hafsi", "zoe"].map((a) => loginOf(a, h.home)), ["Charles-Albert", "yadh.hafsi", "zoe"]);
});

test("people are reached by the fewest folders, the smallest that holds them", () => {
  const g = (name: string, ...people: string[]) => ({ name, dir: `/${name}`, people });
  const all = [g("everybody", "a", "b", "c", "d"), g("pair", "a", "b"), g("other", "e")];
  const to = (...p: string[]) => [...reach(all, p)].map(([x, who]) => [x.name, who.join()]);
  assert.deepEqual(to("a", "b"), [["pair", "a,b"]]);
  assert.deepEqual(to("a", "c", "e"), [["everybody", "a,c"], ["other", "e"]]);
  assert.deepEqual(to("nobody"), []);
});
