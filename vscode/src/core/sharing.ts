// Dashboards shared with colleagues of this machine (owner, 2026-12-23: "can
// we use the shared directory to share chats ?", then "dashboards the same
// way"). A share is a copy in a group's folder, never a link into a home:
//   ~/shared/<group>/shared-dashboards/<owner>--<name>/{share.json,<name>.html}
// The parent is sticky and the copy is the owner's alone to write (0750): the
// group reads it, nobody else changes or removes it. Who it is for is by name;
// that list is kept by the panel, not by the machine: it says so before sharing.
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { slug } from "./conversationStore.ts";

export type Me = { username: string; uid: number };
export type Group = { name: string; dir: string; people: string[] };
export type Share = { name: string; owner: string; mine: boolean; group: string; file: string; people: string[]; source: string };
type Card = { v: 1; name: string; people: string[]; source: string };

export const EVERYONE = "*";
const PLACE = "shared-dashboards";

const table = (file: string): string[][] => {
  try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split(":")); } catch { return []; }
};

// The group folders this person can write in, with who else is in the group.
export function groupsOf(home: string, me: Me, etc = "/etc"): Group[] {
  const top = join(home, "shared");
  let names: string[] = [];
  try { names = readdirSync(top); } catch { return []; }
  const groups = table(join(etc, "group"));
  return names.sort().flatMap((n): Group[] => {
    try {
      const dir = realpathSync(join(top, n));
      const st = statSync(dir);
      accessSync(dir, constants.W_OK | constants.X_OK);
      const row = groups.find((g) => Number(g[2]) === st.gid);
      const people = (row?.[3] ?? "").split(",").filter((p) => p && p !== me.username).sort();
      return st.isDirectory() && row && people.length ? [{ name: row[0], dir, people }] : [];
    } catch { return []; }
  });
}

// One share, or nothing when it is not whole. Its owner is the account that
// wrote it, never a name the file gives.
function read(group: Group, dir: string, me: Me, accounts: string[][]): Share[] {
  try {
    const at = join(group.dir, PLACE, dir), card = join(at, "share.json");
    const { name, people, source } = JSON.parse(readFileSync(card, "utf8")) as Card;
    const file = join(at, `${slug(name)}.html`);
    const owners = [lstatSync(at), lstatSync(card), lstatSync(file)];
    if (!owners[1].isFile() || !owners[2].isFile() || new Set(owners.map((o) => o.uid)).size > 1) return [];
    const { uid } = owners[0], mine = uid === me.uid;
    const owner = mine ? me.username : accounts.find((a) => Number(a[2]) === uid)?.[0];
    if (!owner || !Array.isArray(people) || !people.every((p) => typeof p === "string")) return [];
    return [{ name: String(name), owner, mine, group: group.name, file, people, source: String(source) }];
  } catch { return []; }
}

// What this person shares, and what others share with them.
export function sharesIn(groups: Group[], me: Me, etc = "/etc"): Share[] {
  const accounts = table(join(etc, "passwd"));
  return groups.flatMap((g) => {
    let dirs: string[] = [];
    try { dirs = readdirSync(join(g.dir, PLACE)); } catch { return []; }
    return dirs.flatMap((d) => read(g, d, me, accounts)).filter((s) => s.mine || s.people.includes(EVERYONE) || s.people.includes(me.username));
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// Whole or not at all: a reader never opens half a page.
// Written, not copied: copyFile keeps the original's group, which shuts readers out.
function put(file: string, write: (tmp: string) => void): void {
  const tmp = `${file}.${process.pid}.tmp`;
  write(tmp);
  chmodSync(tmp, 0o640);
  renameSync(tmp, file);
}

export function share(group: Group, me: Me, page: { name: string; file: string }, people: string[]): void {
  const place = join(group.dir, PLACE);
  if (!existsSync(place)) { mkdirSync(place); chmodSync(place, 0o3770); }
  const known = sharesIn([group], me).find((s) => s.mine && s.source === page.file);
  let at = known && dirname(known.file);
  for (let n = 1; !at; n++) {
    const wanted = join(place, `${me.username}--${slug(page.name)}${n > 1 ? `-${n}` : ""}`);
    try { mkdirSync(wanted); at = wanted; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  chmodSync(at, 0o2750);
  put(join(at, `${slug(page.name)}.html`), (tmp) => writeFileSync(tmp, readFileSync(page.file)));
  const card: Card = { v: 1, name: page.name, people, source: page.file };
  put(join(at, "share.json"), (tmp) => writeFileSync(tmp, JSON.stringify(card)));
}

export function unshare(s: Share): void {
  if (!s.mine) return;
  const dir = dirname(s.file);
  unlinkSync(join(dir, "share.json"));
  unlinkSync(s.file);
  rmdirSync(dir);
}

// A page rebuilt since: readers get the new one. A page gone or not readable
// leaves its last version.
export function refresh(shares: Share[]): void {
  for (const s of shares.filter((x) => x.mine)) {
    try {
      if (statSync(s.source).mtimeMs > statSync(s.file).mtimeMs) put(s.file, (tmp) => writeFileSync(tmp, readFileSync(s.source)));
    } catch { /* kept as it was */ }
  }
}
