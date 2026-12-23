import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { EVERYONE, groupsOf, refresh, share, sharesIn, unshare } from "../src/core/sharing.ts";

const { uid, gid } = userInfo();
const me = { username: "ann", uid }, ben = { username: "ben", uid: uid + 1 }, cat = { username: "cat", uid: uid + 2 };
function hub(members = "ann,ben,cat") {
  const home = mkdtempSync(join(tmpdir(), "hub-"));
  mkdirSync(join(home, "shared")); mkdirSync(join(home, "research"));
  symlinkSync(join(home, "research"), join(home, "shared", "research"));
  writeFileSync(join(home, "group"), `other:x:1:zoe\nresearch:x:${gid}:${members}\n`);
  writeFileSync(join(home, "passwd"), `ann:x:${uid}:1::/:/bin/sh\n`);
  const page = { name: "Ports 2026", file: join(home, "ports.html") };
  writeFileSync(page.file, "one");
  return { home, page, groups: (who = me) => groupsOf(home, who, home), seen: (who: typeof me) => sharesIn(groupsOf(home, who, home), who, home) };
}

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
  share(g, me, h.page, ["ben"]); share(g, me, { name: h.page.name, file: again }, ["ben"]);
  const got = h.seen(ben);
  assert.deepEqual(got.map((s) => readFileSync(s.file, "utf8")).sort(), ["one", "other"]);
  unlinkSync(got[0].file); symlinkSync("/etc/hosts", got[0].file);
  writeFileSync(join(dirname(got[1].file), "share.json"), "{");
  assert.deepEqual(h.seen(ben), []);
});
