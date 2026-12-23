// Chats and dashboards shared with colleagues of this machine (owner,
// 2026-12-23: "can we use the shared directory to share chats ?", then
// "dashboards the same way"). A share is a copy in a group's folder, never a
// link into a home:
//   ~/shared/<group>/shared-dashboards/<owner>--<name>/{share.json,<name>.html}
//   ~/shared/<group>/shared-chats/<owner>--<name>/{share.json,<name>.jsonl,dashboard.html}
// Since 1.3.0 a chat is what is shared, and its dashboard goes with it: to
// read, or to edit. A dashboard shared by itself earlier can only be ended.
// The parent is sticky and the copy is the owner's alone to write (0750): the
// group reads it, nobody else changes or removes it. Who it is for is by name;
// that list is kept by the panel, not by the machine: it says so before sharing.
import { accessSync, chmodSync, closeSync, constants, existsSync, fchmodSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { slug } from "./conversationStore.ts";

export type Me = { username: string; uid: number };
export type Group = { name: string; dir: string; people: string[] };
export type Kind = "dashboard" | "chat";
export type Item = { kind: Kind; name: string; file: string };
export type Share = { kind: Kind; name: string; owner: string; mine: boolean; group: string; file: string; people: string[]; writers: string[]; source: string };
type Card = { v: 1; name: string; people: string[]; writers?: string[]; source: string };

export const EVERYONE = "*";
const PLACES: Record<Kind, { dir: string; ext: string }> = { dashboard: { dir: "shared-dashboards", ext: "html" }, chat: { dir: "shared-chats", ext: "jsonl" } };
const KINDS = Object.keys(PLACES) as Kind[];

// What looks like a key is taken out of a shared chat: known shapes, private
// keys, and the value given to a name such as password or api_key. Not proof
// that none is left. The text is JSON: no quote or backslash is touched.
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[^"]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[key removed]"],
  [/\b(?:sk-[\w-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|gh[pousr]_\w{20,}|github_pat_\w{20,}|hf_\w{20,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/g, "[key removed]"],
  [/((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\w*(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?)[^\s"'\\,;(){}<>[\]]{12,}/gi, "$1[key removed]"],
];
export const withoutKeys = (text: string): string => SECRETS.reduce((s, [shape, by]) => s.replace(shape, by), text);

const contentOf = (kind: Kind, source: string): string | Buffer => (kind === "chat" ? withoutKeys(readFileSync(source, "utf8")) : readFileSync(source));

export const table = (file: string): string[][] => {
  try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split(":")); } catch { return []; }
};

// Who is in each group. On a MaQI hub the groups are Forgejo's teams, and the
// hub keeps the teams' list (<etc>/maqi/members: login teams; uids: login
// account uid): it names those who have not signed in here yet. Elsewhere, the
// machine's own groups.
const hubName = (login: string): string => login.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/-{2,}/g, "-");
const ROBOTS = /^maqi-/;
function members(etc: string): { login: string; account: string; teams: string[] }[] {
  const words = (file: string) => { try { return readFileSync(join(etc, "maqi", file), "utf8").split("\n").map((l) => l.split("#")[0].trim().split(/\s+/)).filter((w) => w.length > 1); } catch { return []; } };
  const accounts = new Map(words("uids").map((w) => [w[0], w.length > 2 ? w[1] : w[0]]));
  return words("members").filter(([login]) => !ROBOTS.test(login))
    .map(([login, list]) => ({ login, account: accounts.get(hubName(login)) ?? hubName(login), teams: list.split(",") }));
}
function teams(etc: string): Map<string, string[]> | undefined {
  const out = new Map<string, string[]>();
  for (const { account, teams } of members(etc)) for (const team of teams) out.set(team, [...(out.get(team) ?? []), account]);
  return out.size ? out : undefined;
}

// The Forgejo name of an account of this machine: carla-lucas is carla.lucas there.
export const loginOf = (account: string, etc = "/etc"): string => members(etc).find((m) => m.account === account)?.login ?? account;

// The fewest folders that reach these people, the smallest group first: who is
// not picked could still open the file.
export function reach(groups: Group[], people: string[]): Map<Group, string[]> {
  const out = new Map<Group, string[]>();
  for (let left = people; left.length;) {
    const of = (g: Group) => left.filter((p) => g.people.includes(p));
    const best = [...groups].sort((a, b) => of(b).length - of(a).length || a.people.length - b.people.length)[0];
    if (!best || !of(best).length) break;
    const got = of(best);
    out.set(best, got);
    left = left.filter((p) => !got.includes(p));
  }
  return out;
}

// The group folders this person can write in, with who else is in the group.
export function groupsOf(home: string, me: Me, etc = "/etc"): Group[] {
  const top = join(home, "shared");
  let names: string[] = [];
  try { names = readdirSync(top); } catch { return []; }
  const groups = table(join(etc, "group")), team = teams(etc);
  return names.sort().flatMap((n): Group[] => {
    try {
      const dir = realpathSync(join(top, n));
      const st = statSync(dir);
      accessSync(dir, constants.W_OK | constants.X_OK);
      const row = groups.find((g) => Number(g[2]) === st.gid);
      const people = (team?.get(row?.[0] ?? "") ?? (row?.[3] ?? "").split(",")).filter((p) => p && p !== me.username).sort();
      return st.isDirectory() && row && people.length ? [{ name: row[0], dir, people }] : [];
    } catch { return []; }
  });
}

// One share, or nothing when it is not whole. Its owner is the account that
// wrote it, never a name the file gives.
function read(group: Group, kind: Kind, dir: string, me: Me, accounts: string[][]): Share[] {
  try {
    const at = join(group.dir, PLACES[kind].dir, dir), card = join(at, "share.json");
    const { name, people, writers = [], source } = JSON.parse(readFileSync(card, "utf8")) as Card;
    const file = join(at, `${slug(name)}.${PLACES[kind].ext}`);
    const owners = [lstatSync(at), lstatSync(card), lstatSync(file)];
    if (!owners[1].isFile() || !owners[2].isFile() || new Set(owners.map((o) => o.uid)).size > 1) return [];
    const { uid } = owners[0], mine = uid === me.uid;
    const owner = mine ? me.username : accounts.find((a) => Number(a[2]) === uid)?.[0];
    if (!owner || !Array.isArray(people) || !Array.isArray(writers) || ![...people, ...writers].every((p) => typeof p === "string")) return [];
    return [{ kind, name: String(name), owner, mine, group: group.name, file, people, writers, source: String(source) }];
  } catch { return []; }
}

// What this person shares, and what others share with them.
export function sharesIn(groups: Group[], me: Me, etc = "/etc"): Share[] {
  const accounts = table(join(etc, "passwd"));
  return groups.flatMap((g) => KINDS.flatMap((kind) => {
    let dirs: string[] = [];
    try { dirs = readdirSync(join(g.dir, PLACES[kind].dir)); } catch { return []; }
    return dirs.flatMap((d) => read(g, kind, d, me, accounts)).filter((s) => s.mine || s.people.includes(EVERYONE) || s.people.includes(me.username));
  })).sort((a, b) => a.name.localeCompare(b.name));
}

// Whole or not at all: a reader never opens half a file.
// Written, not copied: copyFile keeps the original's group, which shuts readers out.
// In a folder others write in, its temporary name is not guessed and never
// one that is there already: a link set in its place would lead elsewhere.
export function put(file: string, content: string | Buffer): void {
  const tmp = `${file}.${randomBytes(8).toString("hex")}.tmp`, fd = openSync(tmp, "wx", 0o640);
  try { writeFileSync(fd, content); fchmodSync(fd, 0o640); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

// A page keeps its time: the last written of the versions is the one shown.
export function putPage(from: string, to: string): void {
  const { atime, mtime } = statSync(from);
  put(to, readFileSync(from));
  utimesSync(to, atime, mtime);
}
export const DASHBOARD = "dashboard.html";
export const pageIn = (s: { file: string }): string => join(dirname(s.file), DASHBOARD);

// Where those who may write put their turns (together.ts).
export const turnsDir = (s: { file: string }): string => join(dirname(s.file), "turns");

export function share(group: Group, me: Me, item: Item, people: string[], writers: string[] = []): void {
  const { dir, ext } = PLACES[item.kind], place = join(group.dir, dir);
  if (!existsSync(place)) { mkdirSync(place); chmodSync(place, 0o3770); }
  const known = sharesIn([group], me).find((s) => s.mine && s.source === item.file);
  let at = known && dirname(known.file);
  for (let n = 1; !at; n++) {
    const wanted = join(place, `${me.username}--${slug(item.name)}${n > 1 ? `-${n}` : ""}`);
    try { mkdirSync(wanted); at = wanted; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  chmodSync(at, 0o2750);
  const file = join(at, `${slug(item.name)}.${ext}`);
  put(file, contentOf(item.kind, item.file));
  if (known && known.file !== file) unlinkSync(known.file);      // renamed since
  const turns = turnsDir({ file });
  if (writers.length && !existsSync(turns)) mkdirSync(turns);
  if (existsSync(turns)) chmodSync(turns, writers.length ? 0o3770 : 0o2750);
  const card: Card = { v: 1, name: item.name, people, writers, source: item.file };
  put(join(at, "share.json"), JSON.stringify(card));
}

export function unshare(s: Share): void {
  if (!s.mine) return;
  const dir = dirname(s.file);
  unlinkSync(join(dir, "share.json"));
  unlinkSync(s.file);
  if (existsSync(pageIn(s))) unlinkSync(pageIn(s));
  const turns = turnsDir(s);
  if (existsSync(turns)) { readdirSync(turns).forEach((f) => unlinkSync(join(turns, f))); rmdirSync(turns); }
  rmdirSync(dir);
}

// Changed since: readers get the new version. One gone or not readable
// leaves its last version. `pageOf`: the dashboard of the chat kept in a record.
export function refresh(shares: Share[], pageOf: (source: string) => string | undefined = () => undefined): void {
  for (const s of shares.filter((x) => x.mine)) {
    try {
      if (statSync(s.source).mtimeMs > statSync(s.file).mtimeMs) put(s.file, contentOf(s.kind, s.source));
      const page = s.kind === "chat" ? pageOf(s.source) : undefined, at = page && statSync(page, { throwIfNoEntry: false })?.mtimeMs;
      if (at && at > (statSync(pageIn(s), { throwIfNoEntry: false })?.mtimeMs ?? 0)) putPage(page, pageIn(s));
    } catch { /* kept as it was */ }
  }
}
