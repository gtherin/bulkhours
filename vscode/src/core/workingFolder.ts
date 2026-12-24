// The working folder: where the assistant edits freely (owner, 2026-12-23).
// Everything else is put to the person, and a few places are never edited.
// MaQI's JupyterLab assistant has its own, stricter list (maqi-instance,
// jupyterhub/maqi-agent/src/maqi_agent/policy.py).
// For commands the agent's sandbox holds the line: its session starts in the
// working folder, and `workspace-write` writes nowhere else (measured on
// maqi-research, 2026-12-23). It limits files, not the network.
import { readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type Decision = "allow" | "reject" | "ask";
export type Why = "inside" | "outside" | "protected" | "noFolder" | "notebook" | "csv" | "data" | "named" | "unconfined" | "fullAccess" | "byChoice" | "cell";
// `grant`: what "Always allow" would cover for this action - a folder, a file
// or one exact command - and nothing when there is nothing to name.
export type Grant = { kind: "folder" | "file" | "command" | "notebook" | "answer"; of: string };
export type Verdict = { decision: Decision; why: Why; target: string; grant?: Grant };
export type Action = { title?: string | null; kind?: string | null; rawInput?: unknown; locations?: string[] };
// What the person chose for one conversation (the Permissions button).
// `rest`: they accepted the edits still to come in the answer under way.
export type Permissions = { inside: "free" | "ask" | "read"; outside: "ask" | "refuse"; grants: Grant[]; rest?: boolean };
export const defaults = (): Permissions => ({ inside: "free", outside: "ask", grants: [] });

const FILE_WRITE_TOOLS = new Set(["edit", "write", "multi_edit", "multiedit", "apply_patch", "create", "replace"]);
const PATH_KEYS = ["file_path", "path", "filePath", "target"];
const PROTECTED_FOLDERS = new Set([".ssh", ".maqi", ".git"]);
const INSTRUCTION_FILES = new Set(["AGENTS.md", "CLAUDE.md"]);
const DATA_EXTRACTS = /\.(parquet|feather|arrow|ipc|dbn|zst|orc|avro)$/i;
const NOT_PROJECTS = new Set(["data", "node_modules", "venv", "__pycache__"]);

export function inside(path: string, folder: string): boolean {
  const r = relative(folder, path);
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
}

// The real place a path names, links followed, for a file not made yet too
// (a link to one is followed by hand: writing it makes its target).
export function realPlace(path: string, links = 40): string {
  try { return realpathSync(path); } catch {
    const up = dirname(path);
    if (up === path) return path;
    let to = "";
    try { to = links > 0 ? readlinkSync(path) : ""; } catch { /* no link */ }
    return to ? realPlace(resolve(realPlace(up), to), links - 1) : join(realPlace(up), basename(path));
  }
}

// A home, or a folder above it, is no working folder: every project is in it.
export function tooWide(folder: string, home: string): boolean {
  return inside(realPlace(home), realPlace(folder));
}

function field(raw: unknown, key: string): string {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof v === "string" ? v : "";
}

function fileOf(a: Action): string {
  if (a.kind !== "edit" && !FILE_WRITE_TOOLS.has((a.title ?? "").trim().toLowerCase())) return "";
  const named = PATH_KEYS.map((k) => field(a.rawInput, k)).find(Boolean);
  return named ?? (a.locations?.length === 1 ? a.locations[0] : "");
}

// The folders between the home (or the working folder) and a path.
function partsOf(path: string, folder: string, home: string): string[] {
  const base = [home, folder].find((b) => inside(path, b));
  return base === undefined ? [] : relative(base, path).split(sep);
}

function isProtected(path: string, folder: string, home: string): boolean {
  if (INSTRUCTION_FILES.has(basename(path)) || DATA_EXTRACTS.test(path) || inside(path, "/run/maqi")) return true;
  const parts = partsOf(path, folder, home);
  // `.maqi/memory/` is the one writable corner under a protected name.
  if (parts[parts.indexOf(".maqi") + 1] === "memory" && parts.includes(".maqi")) return false;
  return parts.some((p) => PROTECTED_FOLDERS.has(p));
}

// A command the sandbox keeps in the folder may still change a protected file
// there: one that names such a file and writes is put to the person. This
// reads the command's text only, it is a reminder and not a wall.
const WRITES = /(^|[\s;|&("'])(rm|mv|cp|ln|tee|dd|truncate|touch|chmod|rsync|install|unlink|sed\s+-i|git\s+(clean|rm|checkout|reset|restore))\s|>|\b(to|write)_\w+\(|\bCOPY\b/;
const HARMLESS = /\d?>&\d|&?\d?>\s*\/dev\/null/g;
function changesProtected(command: string): boolean {
  return WRITES.test(command.replace(HARMLESS, ""))
    && command.split(/[\s"'`=<>|;&()/]+/).some((w) => w === "data" || PROTECTED_FOLDERS.has(w) || INSTRUCTION_FILES.has(w) || DATA_EXTRACTS.test(w));
}

const granted = (p: Permissions, kind: Grant["kind"], of: string): boolean => p.grants.some((g) => g.kind === kind && g.of === of);

function decideCommand(a: Action, wide: boolean, p: Permissions): Verdict {
  const command = field(a.rawInput, "command");
  const access = field(a.rawInput, "sandbox_permissions");
  const no: Verdict = { decision: "reject", why: "byChoice", target: command };
  if (p.inside === "read") return no;
  // Only a sandboxed command is known to stay in the folder (dsh). The others
  // are never offered "always": the script they run can change in between.
  if (access !== "workspace-write") {
    return p.outside === "refuse" ? no : { decision: "ask", why: access === "danger-full-access" ? "fullAccess" : "unconfined", target: command };
  }
  const why: Why = wide ? "noFolder" : changesProtected(command) ? "named" : p.inside === "ask" ? "byChoice" : "inside";
  if (why === "inside" || granted(p, "command", command)) return { decision: "allow", why: "inside", target: command };
  return { decision: "ask", why, target: command, ...(command ? { grant: { kind: "command", of: command } } : {}) };
}

function decideFile(a: Action, target: string, folder: string, home: string, p: Permissions, live = false): Verdict {
  const wide = tooWide(folder, home), here = !wide && inside(target, folder), parent = dirname(target);
  const file: Grant = { kind: "file", of: target };
  const around: Grant = tooWide(parent, home) ? file : { kind: "folder", of: parent };
  const no = (why: Why): Verdict => ({ decision: "reject", why, target });
  const ask = (why: Why, grant = file): Verdict => ({ decision: "ask", why, target, grant });
  const allow: Verdict = { decision: "allow", why: "inside", target };
  if (isProtected(target, folder, home)) return no("protected");
  if (here && p.inside === "read") return no("byChoice");
  if (granted(p, "file", target)) return allow;
  const folders = p.grants.filter((g) => g.kind === "folder" && inside(target, g.of));
  if (!folders.length && !here) return p.outside === "refuse" ? no("byChoice") : wide ? ask("noFolder") : ask("outside", around);
  if (!live && /\.ipynb$/i.test(target)) return ask("notebook");
  if (/\.csv$/i.test(target)) return ask("csv");
  const isData = (path: string) => partsOf(path, folder, home).includes("data");
  if (isData(parent) && !folders.some((g) => isData(g.of))) return ask("data", around);
  if (folders.length) return allow;
  if (p.inside === "ask" && !p.rest) return ask("byChoice", { kind: "answer", of: target });
  return field(a.rawInput, "sandbox_permissions") === "danger-full-access" ? ask("fullAccess") : allow;
}

const placeOf = (path: string, folder: string, home: string): string => realPlace(resolve(folder, path.replace(/^~(?=\/|$)/, home)));

// The files an action edits; none for a command.
export function filesOf(a: Action, workingFolder: string, homeDir: string): string[] {
  const folder = realPlace(workingFolder), home = realPlace(homeDir), named = fileOf(a);
  const all = [...(named ? [named] : []), ...(a.kind === "edit" ? a.locations ?? [] : [])];
  return [...new Set(all.map((path) => placeOf(path, folder, home)))];
}

export function decide(a: Action, workingFolder: string, homeDir: string, p: Permissions = defaults()): Verdict {
  const folder = realPlace(workingFolder), home = realPlace(homeDir);
  const place = (path: string) => placeOf(path, folder, home);
  // An edit of several files is refused when one of them is protected.
  const kept = (a.kind === "edit" ? a.locations ?? [] : []).map(place).find((f) => isProtected(f, folder, home));
  if (kept) return { decision: "reject", why: "protected", target: kept };
  const named = fileOf(a);
  return named ? decideFile(a, place(named), folder, home, p) : decideCommand(a, tooWide(folder, home), p);
}

// A chat's own rules, for its window and for its assistant once that window is
// gone (keeper.ts). `only`: in a colleague's chat, the places it may open.
// `run`: the conversation's own run directory, where its scripts go.
// `trusted`: the platform's own agent, whose word on a sandbox is taken.
export type Rules = { folder: string; home: string; permissions: Permissions; trusted: boolean; only?: { folder: string; page: string; own: string }; run?: string };

export function judge(r: Rules, action: Action): Verdict {
  const a = r.trusted ? action : { ...action, rawInput: { ...(action.rawInput as object | undefined), sandbox_permissions: undefined } };
  const own: Grant[] = r.run && r.permissions.inside === "free" ? [{ kind: "folder", of: realPlace(r.run) }] : [];
  return decide(a, r.folder, r.home, r.only ? { inside: r.permissions.inside, outside: "refuse", grants: [{ kind: "folder", of: realPlace(r.only.page) }, ...own] }
    : { ...r.permissions, grants: [...r.permissions.grants, ...own] });
}

// A notebook open in JupyterLab, changed or run there (maqi_agent/
// notebook_chat.py). Changing a cell follows the folder's rules. Running one
// never does by itself: it is code with the person's full access, outside the
// sandbox. "Always" is for one notebook, whatever its cells become.
export function judgeNotebook(r: Rules, act: "edit" | "delete" | "run", path: string): Verdict {
  const target = realPlace(path), folder = realPlace(r.folder), home = realPlace(r.home), p = r.permissions;
  if (r.only) return { decision: "reject", why: "byChoice", target };
  const change = decideFile({ kind: "edit" }, target, folder, home, p, true);
  if (act !== "run" || change.decision === "reject") return change;
  if (granted(p, "notebook", target)) return { decision: "allow", why: "inside", target };
  return { decision: "ask", why: "cell", target, grant: { kind: "notebook", of: target } };
}

export function openTo(r: Rules, path: string): void {
  if (r.only && ![r.only.folder, r.only.page, r.only.own].some((d) => inside(realPlace(path), realPlace(d)))) throw new Error(`not open in this shared conversation: ${path}`);
}

const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };

// The folders a folder holds (links to folders too), offered as working folders.
export function projectsIn(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((d) => (d.isDirectory() || (d.isSymbolicLink() && isFolder(join(folder, d.name)))) && !d.name.startsWith(".") && !NOT_PROJECTS.has(d.name))
      .map((d) => join(folder, d.name)).sort();
  } catch { return []; }
}
