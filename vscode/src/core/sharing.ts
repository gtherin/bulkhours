// Chats shared with people of this machine (owner, 2026-12-23), each with its
// dashboard, to read or to edit. All lie in one public folder, sealed
// (sealed.ts): everybody can open the files, only who was picked can read them.
//   ~/shared/pub/chats/<person>/key       their public key
//   ~/shared/pub/chats/<person>/<id>/     what they share, under a random name:
//     share.json      the share's key sealed to each person, and the sealed card
//     chat.jsonl, dashboard.html, turns/  sealed, whatever their names say
// The public folder is sticky and each <person>/ is that person's alone to
// write: the machine vouches for who wrote what. Whoever is taken out does not
// read what comes next: the share gets a new key each time its people change.
// Until 1.3 a share was a readable copy in a team's folder: see oldShares.
import { randomBytes } from "node:crypto";
import { accessSync, chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { keysAt, openMine, seal, sealFor, unseal, type Keys } from "./sealed.ts";

export type Me = { username: string; uid: number };
export type Group = { name: string; people: string[] };
export type Item = { name: string; file: string };
// `file`: the chat as this person reads it - their own record, or their
// opened copy of a colleague's. `place`: where it lies, sealed with `keys`,
// the present one first; no key: a readable share of before.
export type Share = { name: string; owner: string; mine: boolean; file: string; place: string; keys: Buffer[]; people: string[]; writers: string[]; source: string; sealedTo: Record<string, string> };
type Card = { name: string; people: string[]; writers: string[]; source: string; was: string[]; sealedTo: Record<string, string> };
export type Hub = { place: string; me: Me; keys: Keys; etc: string; copies: string };

// What looks like a key is taken out of a shared chat: known shapes, private
// keys, and the value given to a name such as password or api_key. Not proof
// that none is left. The text is JSON: no quote or backslash is touched.
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[^"]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[key removed]"],
  [/\b(?:sk-[\w-]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|gh[pousr]_\w{20,}|github_pat_\w{20,}|hf_\w{20,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/g, "[key removed]"],
  [/((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)\w*(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?)[^\s"'\\,;(){}<>[\]]{12,}/gi, "$1[key removed]"],
];
export const withoutKeys = (text: string): string => SECRETS.reduce((s, [shape, by]) => s.replace(shape, by), text);

export const table = (file: string): string[][] => {
  try { return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split(":")); } catch { return []; }
};

// Every account, with its uid: this machine's, and on a hub those of who has
// not signed in here yet.
export const accounts = (etc: string): { name: string; uid: number }[] => [...table(join(etc, "passwd")).map((a) => ({ name: a[0], uid: Number(a[2]) })),
  ...words(etc, "uids").filter((w) => w.length > 2).map((w) => ({ name: w[1], uid: Number(w[2]) }))];
const words = (etc: string, file: string): string[][] => { try { return readFileSync(join(etc, "maqi", file), "utf8").split("\n").map((l) => l.split("#")[0].trim().split(/\s+/)).filter((w) => w.length > 1); } catch { return []; } };

// Who can be picked, by team. On a MaQI hub the teams are Forgejo's, and the
// hub keeps their list (<etc>/maqi/members: login teams; uids: login account
// uid). Elsewhere, the machine's groups this person is in.
const hubName = (login: string): string => login.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/-{2,}/g, "-");
const ROBOTS = /^maqi-/;
function members(etc: string): { login: string; account: string; teams: string[] }[] {
  const known = new Map(words(etc, "uids").map((w) => [w[0], w.length > 2 ? w[1] : w[0]]));
  return words(etc, "members").filter(([login]) => !ROBOTS.test(login))
    .map(([login, list]) => ({ login, account: known.get(hubName(login)) ?? hubName(login), teams: list.split(",") }));
}
export function groupsOf(me: Me, etc = "/etc"): Group[] {
  const teams = new Map<string, string[]>();
  for (const { account, teams: of } of members(etc)) for (const team of of) teams.set(team, [...(teams.get(team) ?? []), account]);
  if (!teams.size) for (const g of table(join(etc, "group"))) if (g[3]?.split(",").includes(me.username)) teams.set(g[0], g[3].split(","));
  const mine = (people: string[]) => (people.includes(me.username) ? 0 : 1);
  return [...teams].sort(([a, x], [b, y]) => mine(x) - mine(y) || a.localeCompare(b))
    .map(([name, people]) => ({ name, people: people.filter((p) => p && p !== me.username).sort() })).filter((g) => g.people.length);
}

// The Forgejo name of an account of this machine: carla-lucas is carla.lucas there.
export const loginOf = (account: string, etc = "/etc"): string => members(etc).find((m) => m.account === account)?.login ?? account;

// This person's part of the public folder, with their key in it; nothing on a
// machine that has none.
export function hubOf(home: string, me: Me, copies: string, etc = "/etc"): Hub | undefined {
  try {
    const place = realpathSync(join(home, "shared", "pub", "chats")), own = join(place, me.username);
    accessSync(place, constants.W_OK | constants.X_OK);
    const keys = keysAt(join(home, ".local", "state", "shared-chats", `${me.username}.key`));
    if (!existsSync(own)) { mkdirSync(own); chmodSync(own, 0o755); }
    if (!isOf(own, me.uid)) return undefined;      // somebody took the name
    const key = join(own, "key");
    if (!existsSync(key) || readFileSync(key, "utf8") !== keys.pub) put(key, keys.pub);
    return { place, me, keys, etc, copies };
  } catch { return undefined; }
}
function isOf(dir: string, uid: number): boolean {
  const st = lstatSync(dir, { throwIfNoEntry: false });
  return Boolean(st?.isDirectory() && st.uid === uid);
}

// None until that person opens a version that makes one.
export function keyOf(hub: Hub, who: string): string | undefined {
  const dir = join(hub.place, who);
  try { return accounts(hub.etc).some((a) => a.name === who && isOf(dir, a.uid)) ? readFileSync(join(dir, "key"), "utf8") : undefined; } catch { return undefined; }
}

const labelOf = (place: string, file: string): string => `${basename(place)}/${basename(file)}`;
export const chatIn = (s: { place: string }): string => join(s.place, "chat.jsonl");
export const DASHBOARD = "dashboard.html";
export const pageIn = (s: { place: string }): string => join(s.place, DASHBOARD);
// What the page is built from (media/dashboard): its drawing and its numbers
// travel with it both ways, so that whoever may edit can build it again and a
// change to a graph outlives the owner's next build. The owner's build.py goes
// to the others only: theirs never replaces it (together.ts takePage).
export const DRAWING = "page.html", PARTS = [DRAWING, "data.json"], BUILD = "build.py";
// Where those who may edit put their turns (together.ts).
export const turnsDir = (s: { place: string }): string => join(s.place, "turns");

type Sealed = { place: string; keys: Buffer[] };
export const openIn = (s: Sealed, file: string): Buffer | undefined => (s.keys.length ? unseal(s.keys, labelOf(s.place, file), readFileSync(file)) : readFileSync(file));
export const putIn = (s: Sealed, file: string, content: string | Buffer): void => put(file, seal(s.keys[0], labelOf(s.place, file), content));

// A page keeps its time: the last written of the versions is the one shown.
// Read as what it is, never through a link: an assistant locked to the folder
// could leave one there to a file of the person's home, and this is not locked.
export function givePageIn(s: Sealed, from: string, to: string): void {
  let fd: number;
  try { fd = openSync(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return;
    putIn(s, to, readFileSync(fd));
    utimesSync(to, st.atime, st.mtime);
  } finally { closeSync(fd); }
}
export function takeFrom(s: Sealed, from: string, to: string): boolean {
  const { atime, mtime } = statSync(from), content = openIn(s, from);
  if (!content) return false;
  put(to, content, 0o600);
  utimesSync(to, atime, mtime);
  return true;
}

// One share, or nothing when it is not whole or not for this person. Opened
// again only when its card changes: a closed one costs a try per person in it.
const opened = new Map<string, { at: string; card?: Card; key?: Buffer }>();
function cardOf(hub: Hub, place: string): { card: Card; key: Buffer } | undefined {
  const file = join(place, "share.json"), st = lstatSync(file), id = `${hub.keys.pub} ${place}`, at = `${st.mtimeMs} ${st.size} ${st.ino}`;
  let c = opened.get(id);
  if (!st.isFile() || st.size > 1e6) return undefined;
  if (c?.at !== at) {
    opened.set(id, c = { at });
    const { to, box } = JSON.parse(readFileSync(file, "utf8")) as { to: string[]; box: string };
    const key = openMine(hub.keys, basename(place), to), text = key && unseal([key], labelOf(place, file), Buffer.from(box, "base64"));
    if (key && text) Object.assign(c, { key, card: JSON.parse(text.toString("utf8")) });
  }
  return c.card && c.key ? { card: c.card, key: c.key } : undefined;
}

function read(hub: Hub, owner: string, id: string): Share[] {
  try {
    const place = join(hub.place, owner, id), got = cardOf(hub, place);
    if (!got) return [];
    const { name, people, writers, source, was, sealedTo } = got.card, mine = owner === hub.me.username;
    const s: Share = { name, owner, mine, place, keys: [got.key, ...was.map((k) => Buffer.from(k, "base64"))], people, writers, source, sealedTo, file: mine ? source : join(hub.copies, `${owner}--${id}`, "chat.jsonl") };
    if (mine) return [s];
    const at = statSync(chatIn(s)).mtime.getTime();
    if (statSync(s.file, { throwIfNoEntry: false })?.mtime.getTime() !== at) {
      mkdirSync(dirname(s.file), { recursive: true, mode: 0o700 });
      if (!takeFrom(s, chatIn(s), s.file)) return [];
    }
    return [s];
  } catch { return []; }
}

// What this person shares, and what others share with them. An opened copy
// goes when its share does.
export function sharesIn(hub: Hub): Share[] {
  const known = accounts(hub.etc), dirs = (at: string) => { try { return readdirSync(at); } catch { return []; } };
  const all = dirs(hub.place).filter((owner) => known.some((a) => a.name === owner && isOf(join(hub.place, owner), a.uid)))
    .flatMap((owner) => dirs(join(hub.place, owner)).filter((id) => /^[0-9a-f]{32}$/.test(id)).flatMap((id) => read(hub, owner, id)));
  const kept = new Set(all.map((s) => dirname(s.file)));
  for (const d of dirs(hub.copies)) if (!kept.has(join(hub.copies, d))) rmSync(join(hub.copies, d), { recursive: true, force: true });
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

// Whole or not at all: a reader never opens half a file. In a folder others
// write in, its temporary name is not guessed and never one that is there
// already: a link set in its place would lead elsewhere.
export function put(file: string, content: string | Buffer, mode = 0o644): void {
  const tmp = `${file}.${randomBytes(8).toString("hex")}.tmp`, fd = openSync(tmp, "wx", mode);
  try { writeFileSync(fd, content); fchmodSync(fd, mode); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

// A record as its readers get it: a question under way comes from its turn.
const TURN_LINE = /^\{"t":"turn"/, STOP_LINE = /^\{"t":"stop"/;
function answered(text: string): string {
  const all = text.split("\n"), at = all.reduce((last, l, i) => (TURN_LINE.test(l) ? i : last), -1);
  return at < 0 || all.slice(at).some((l) => STOP_LINE.test(l)) ? text : all.slice(0, at).map((l) => l + "\n").join("");
}
const contentOf = (record: string): string => withoutKeys(answered(readFileSync(record, "utf8")));

function putCard(hub: Hub, s: Share): void {
  const all = [...new Set([...s.people, ...s.writers])].flatMap((who) => { const pub = keyOf(hub, who); return pub ? [[who, pub]] : []; });
  s.sealedTo = Object.fromEntries(all);
  const card: Card = { name: s.name, people: s.people, writers: s.writers, source: s.source, was: s.keys.slice(1).map((k) => k.toString("base64")), sealedTo: s.sealedTo };
  const file = join(s.place, "share.json"), id = basename(s.place);
  put(file, JSON.stringify({ v: 2, to: [hub.keys.pub, ...Object.values(s.sealedTo)].map((pub) => sealFor(pub, id, s.keys[0])), box: seal(s.keys[0], labelOf(s.place, file), JSON.stringify(card)).toString("base64") }));
}

const WAS = 5;      // earlier keys kept for who stays: the turns written under them
export function share(hub: Hub, item: Item, people: string[], writers: string[] = []): void {
  const known = sharesIn(hub).find((s) => s.mine && s.source === item.file);
  const place = known?.place ?? join(hub.place, hub.me.username, randomBytes(16).toString("hex"));
  if (!known) { mkdirSync(place); chmodSync(place, 0o755); }
  const s: Share = { name: item.name, owner: hub.me.username, mine: true, file: item.file, place, keys: [randomBytes(32), ...(known?.keys ?? [])].slice(0, WAS + 1), people, writers, source: item.file, sealedTo: {} };
  putIn(s, chatIn(s), contentOf(item.file));
  const page = existsSync(pageIn(s)) ? openIn(s, pageIn(s)) : undefined;
  if (page) { const { atime, mtime } = statSync(pageIn(s)); putIn(s, pageIn(s), page); utimesSync(pageIn(s), atime, mtime); }
  for (const f of [...PARTS, BUILD].map((x) => join(s.place, x))) { const part = existsSync(f) ? openIn(s, f) : undefined; if (part) putIn(s, f, part); }
  const turns = turnsDir(s);
  if (writers.length && !existsSync(turns)) mkdirSync(turns);
  if (existsSync(turns)) chmodSync(turns, writers.length ? 0o1777 : 0o755);
  putCard(hub, s);
}

export function unshare(s: Share): void {
  if (!s.mine) return;
  unlinkSync(join(s.place, "share.json"));
  rmSync(s.place, { recursive: true, force: true });
}

// Changed since: readers get the new version, and who had no key yet theirs.
// A record gone or not readable leaves its last version. `pageOf`: the
// dashboard of the chat kept in a record.
export function refresh(hub: Hub, shares: Share[], pageOf: (source: string) => string | undefined = () => undefined): void {
  for (const s of shares.filter((x) => x.mine)) {
    try {
      if ([...s.people, ...s.writers].some((who) => keyOf(hub, who) !== s.sealedTo[who])) putCard(hub, s);
      if (statSync(s.source).mtimeMs > statSync(chatIn(s)).mtimeMs) putIn(s, chatIn(s), contentOf(s.source));
      const page = pageOf(s.source), at = page && statSync(page, { throwIfNoEntry: false })?.mtimeMs;
      if (at && at > (statSync(pageIn(s), { throwIfNoEntry: false })?.mtimeMs ?? 0)) {
        for (const f of [...PARTS, BUILD]) { const from = join(dirname(page), f), to = join(s.place, f); if (existsSync(from)) givePageIn(s, from, to); else rmSync(to, { force: true }); }
        givePageIn(s, page, pageIn(s));
      } else if (at) for (const f of [...PARTS, BUILD]) { const from = join(dirname(page), f), to = join(s.place, f); if (existsSync(from) && !existsSync(to)) givePageIn(s, from, to); }      // shared before 1.8.5
    } catch { /* kept as it was */ }
  }
}

// Until 1.3: ~/shared/<team>/shared-chats/<owner>--<name>/, readable by the
// team; and shared-dashboards/, a page alone. This person's own, to be shared
// again sealed and taken away.
export function oldShares(home: string, me: Me, etc = "/etc"): Share[] {
  const top = join(home, "shared"), dirs = (at: string) => { try { return readdirSync(at); } catch { return []; } };
  const teams = groupsOf(me, etc), groups = table(join(etc, "group"));
  return dirs(top).flatMap((n) => ["shared-chats", "shared-dashboards"].flatMap((kind) => dirs(join(top, n, kind)).flatMap((d): Share[] => {
    try {
      const place = realpathSync(join(top, n, kind, d));
      if (!isOf(place, me.uid)) return [];
      const { name, people, writers = [], source } = JSON.parse(readFileSync(join(place, "share.json"), "utf8")) as Card;
      const team = groups.find((g) => Number(g[2]) === statSync(join(top, n)).gid)?.[0] ?? n;
      const each = (list: string[]) => list.flatMap((p) => (p === "*" ? teams.find((g) => g.name === team)?.people ?? [] : [p]));
      return [{ name, owner: me.username, mine: true, file: source, place, keys: [], people: each(people), writers: each(writers), source, sealedTo: {} }];
    } catch { return []; }
  })));
}
