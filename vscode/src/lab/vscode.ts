// The part of VS Code the chat uses, for JupyterLab: files on this machine,
// questions asked in the panel's page (media/lab.js), editors and pages opened
// by JupyterLab around it. scripts/build.mjs puts it in place of "vscode".
import { mkdirSync, readFileSync, renameSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// What main.ts gives: the way to the page in front, and where things are.
export type Page = { ask(what: object): Promise<any>; tell(what: object): void };
export const host = {
  page: { ask: async () => undefined, tell: () => {} } as Page,
  root: "", address: "", settings: "", log: "",
  python: undefined as string | undefined,   // the notebooks' own
  front: "",                              // the file open in JupyterLab
  unsaved: [] as string[],
  commands: new Map<string, (...a: any[]) => unknown>(),
};

export class Uri {
  readonly scheme: string; readonly authority: string; readonly path: string; readonly query: string;
  private readonly text: string;
  constructor(p: { scheme: string; authority?: string; path: string; query?: string }, text?: string) {
    this.scheme = p.scheme; this.authority = p.authority ?? ""; this.path = p.path; this.query = p.query ?? "";
    this.text = text ?? (p.scheme === "file" ? pathToFileURL(p.path).href : `${p.scheme}://${this.authority}${p.path}${this.query ? `?${this.query}` : ""}`);
  }
  static file(path: string): Uri { return new Uri({ scheme: "file", path }); }
  static from(p: { scheme: string; authority?: string; path: string; query?: string }): Uri { return new Uri(p); }
  static parse(text: string): Uri {
    const u = new URL(text);
    return new Uri({ scheme: u.protocol.slice(0, -1), authority: u.host, path: u.protocol === "file:" ? fileURLToPath(u) : u.pathname, query: u.search.slice(1) }, text);
  }
  static joinPath(u: Uri, ...more: string[]): Uri { return Uri.file(join(u.path, ...more)); }
  get fsPath(): string { return this.path; }
  toString(_plain?: boolean): string { return this.text; }
}

export class EventEmitter<T> {
  private readonly heard = new Set<(e: T) => unknown>();
  readonly event = (f: (e: T) => unknown) => { this.heard.add(f); return { dispose: () => { this.heard.delete(f); } }; };
  fire(e: T): void { for (const f of this.heard) f(e); }
}
export class Position { readonly line: number; readonly character: number; constructor(line: number, character: number) { this.line = line; this.character = character; } }
export class Range { readonly start: Position; readonly end: Position; constructor(start: Position, end: Position) { this.start = start; this.end = end; } }
export class WorkspaceEdit { replace(): void {} }
export class ThemeColor { readonly id: string; constructor(id: string) { this.id = id; } }
export class RelativePattern { readonly base: Uri; readonly pattern: string; constructor(base: Uri, pattern: string) { this.base = base; this.pattern = pattern; } }
export const QuickPickItemKind = { Separator: -1, Default: 0 };
export const ViewColumn = { Beside: -2 };
export const StatusBarAlignment = { Left: 1, Right: 2 };

// Values kept between two starts, in one file of the person's.
export function memento(file: string): { get<T>(k: string, other?: T): T | undefined; update(k: string, v: unknown): Promise<void> } {
  let all: Record<string, unknown> = {};
  try { all = JSON.parse(readFileSync(file, "utf8")); } catch { /* none yet */ }
  return {
    get: (k, other) => (all[k] ?? other) as any,
    update: async (k, v) => {
      if (v === undefined) delete all[k]; else all[k] = v;
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(`${file}.tmp`, JSON.stringify(all), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  };
}

let settings: ReturnType<typeof memento> | undefined;
const sides = new Map<string, { provideTextDocumentContent(u: Uri): string }>();
const textOf = (u: Uri): string => sides.get(u.scheme)?.provideTextDocumentContent(u) ?? readFileSync(u.path, "utf8");
const saved = (path: string) => ({ isDirty: true, uri: Uri.file(path) });

export const workspace = {
  get workspaceFolders() { return [{ uri: Uri.file(host.root) }]; },
  getWorkspaceFolder: () => undefined,
  getConfiguration: (prefix: string) => {
    settings ??= memento(host.settings);
    return { get: (k: string, other?: unknown) => settings!.get(`${prefix}.${k}`, `${prefix}.${k}` === "python.defaultInterpreterPath" ? host.python : other), update: (k: string, v: unknown) => settings!.update(`${prefix}.${k}`, v) };
  },
  textDocuments: [] as unknown[],
  get notebookDocuments() { return host.unsaved.map(saved); },
  registerTextDocumentContentProvider: (scheme: string, p: { provideTextDocumentContent(u: Uri): string }) => { sides.set(scheme, p); return { dispose: () => { sides.delete(scheme); } }; },
  openTextDocument: async (what: Uri | { content: string }) => {
    const text = what instanceof Uri ? textOf(what) : what.content;
    return { text, uri: what instanceof Uri ? what : undefined, getText: () => text };
  },
  fs: {
    writeFile: async (u: Uri, bytes: Uint8Array) => { mkdirSync(dirname(u.path), { recursive: true }); writeFileSync(u.path, bytes); },
    delete: async (u: Uri) => { rmSync(u.path); },
  },
  applyEdit: async () => false,
  asRelativePath: (u: Uri) => { const r = relative(host.root, u.path); return r.startsWith("..") ? u.path : r; },
  // Looked at, not listened to: a home is on the network, where a change made
  // by another machine is never announced.
  createFileSystemWatcher: (p: RelativePattern) => {
    const file = join(p.base.path, p.pattern), changed = new EventEmitter<Uri>();
    const look = () => changed.fire(Uri.file(file));
    watchFile(file, { interval: 1000 }, look);
    return { onDidChange: changed.event, onDidCreate: () => ({ dispose() {} }), dispose: () => unwatchFile(file, look) };
  },
};

type Item = { label: string; description?: string; detail?: string; kind?: number; picked?: boolean; alwaysShow?: boolean };
const toldItem = (i: Item) => ({ label: i.label, description: i.description, detail: i.detail, part: i.kind === QuickPickItemKind.Separator, picked: i.picked, always: i.alwaysShow });
let lists = 0;
const live = new Map<number, (typed: string) => void>();
export function typed(list: number, value: string): void { live.get(list)?.(value); }
type Ask = { title?: string; placeHolder?: string; canPickMany?: boolean; prompt?: string; value?: string; password?: boolean };
const say = (level: string) => async (text: string, first?: { modal?: boolean; detail?: string } | string, ...rest: string[]): Promise<string | undefined> => {
  const o = typeof first === "object" ? first : {}, choices = typeof first === "string" ? [first, ...rest] : rest;
  if (!o.modal && !choices.length) return void host.page.tell({ lab: "said", level, text });
  const at = await host.page.ask({ lab: "confirm", level, text, detail: o.detail, choices });
  return typeof at === "number" ? choices[at] : undefined;
};

// A page of the person's or a colleague's, in a tab of JupyterLab. It never
// gets JupyterLab's own address: its scripts must not act as the person there.
let pages = 0;
const shown = new Map<number, { message: EventEmitter<unknown>; closed: EventEmitter<void> }>();
export function fromPage(id: number, message: unknown): void { shown.get(id)?.message.fire(message); }
export function pageClosed(id: number): void { shown.get(id)?.closed.fire(); shown.delete(id); }

export const window = {
  get activeTextEditor() { return host.front ? { document: { uri: Uri.file(host.front) } } : undefined; },
  get tabGroups() { return { activeTabGroup: { activeTab: host.front ? { input: { uri: Uri.file(host.front) } } : undefined } }; },
  // A list whose items follow what is typed: each keeps its number, so an
  // answer names the one that was clicked, whatever was sent since.
  createQuickPick: () => {
    const n = ++lists, all: Item[] = [], changed = new EventEmitter<string>(), accepted = new EventEmitter<void>(), hidden = new EventEmitter<void>();
    let now: Item[] = [], shown = false;
    const told = () => now.map((i) => ({ ...toldItem(i), id: all.push(i) - 1 }));
    const box = {
      placeholder: "", value: "", matchOnDescription: true, selectedItems: [] as Item[],
      get items() { return now; }, set items(v: Item[]) { now = v; if (shown) host.page.tell({ lab: "items", live: n, items: told() }); },
      onDidChangeValue: changed.event, onDidAccept: accepted.event, onDidHide: hidden.event,
      show() {
        shown = true;
        live.set(n, (v) => { box.value = v; changed.fire(v); });
        void host.page.ask({ lab: "pick", placeHolder: box.placeholder, live: n, items: told() }).then((got) => {
          shown = false;
          if (typeof got === "number" && all[got]) { box.selectedItems = [all[got]]; accepted.fire(); }
          hidden.fire();
        });
      },
      hide() {}, dispose() { live.delete(n); },
    };
    return box;
  },
  showQuickPick: async (items: Item[], o: Ask = {}) => {
    const got = await host.page.ask({ lab: "pick", title: o.title, placeHolder: o.placeHolder, many: Boolean(o.canPickMany),
      items: items.map(toldItem) });
    if (o.canPickMany) return Array.isArray(got) ? got.map((i) => items[i]).filter(Boolean) : undefined;
    return typeof got === "number" ? items[got] : undefined;
  },
  showInputBox: async (o: Ask) => { const got = await host.page.ask({ lab: "input", prompt: o.prompt, value: o.value, password: o.password }); return typeof got === "string" ? got : undefined; },
  showOpenDialog: async (o: { defaultUri?: Uri }) => { const got = await host.page.ask({ lab: "input", prompt: "", value: o.defaultUri?.path ?? host.root }); return typeof got === "string" && got.trim() ? [Uri.file(got.trim())] : undefined; },
  showInformationMessage: say("info"), showWarningMessage: say("warn"), showErrorMessage: say("warn"),
  showTextDocument: async (what: Uri | { text: string; uri?: Uri }, o?: { selection?: Range }) => {
    const uri = what instanceof Uri ? what : what.uri;
    if (uri) return openFile(uri, o?.selection?.start.line);
    host.page.tell({ lab: "text", title: "", text: (what as { text: string }).text });
  },
  createWebviewPanel: (_type: string, title: string) => {
    const id = ++pages, message = new EventEmitter<unknown>(), closed = new EventEmitter<void>();
    shown.set(id, { message, closed });
    let html = "", name = title;
    const draw = () => host.page.tell({ lab: "page", id, title: name, html });
    return {
      get title() { return name; }, set title(t: string) { name = t; host.page.tell({ lab: "pageTitle", id, title: t }); },
      webview: {
        get html() { return html; }, // An address in the page is the page's own (#part), never JupyterLab's.
        set html(h: string) { html = h.replace('<base href="about:srcdoc/">', '<base href="about:srcdoc">'); draw(); },
        cspSource: "data:", asWebviewUri: () => "about:srcdoc",
        postMessage: async (m: unknown) => { host.page.tell({ lab: "toPage", id, message: m }); return true; },
        onDidReceiveMessage: message.event,
      },
      reveal: draw, onDidDispose: closed.event, dispose: () => pageClosed(id),
    };
  },
};

function openFile(uri: Uri, line?: number): void {
  const path = relative(host.root, uri.path);
  if (path.startsWith("..")) return host.page.tell({ lab: "text", title: basename(uri.path), text: textOf(uri) });
  host.page.tell({ lab: "open", path, line });
}

export const env = {
  language: "en",
  // A program on this machine, seen from the person's browser: JupyterLab's own way to it.
  asExternalUri: async (u: Uri) => {
    const [, port] = u.toString().match(/^https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)/) ?? [];
    return port ? Uri.parse(`${host.address}proxy/${port}${u.path}`) : u;
  },
  openExternal: async (u: Uri | string) => { host.page.tell({ lab: "link", url: u.toString() }); return true; },
};

export const extensions = { getExtension: () => undefined };

export const commands = {
  registerCommand: (id: string, f: (...a: any[]) => unknown) => { host.commands.set(id, f); return { dispose: () => { host.commands.delete(id); } }; },
  executeCommand: async (id: string, ...a: any[]): Promise<unknown> => {
    if (id === "vscode.open") return openFile(a[0]);
    if (id === "simpleBrowser.show") return host.page.tell({ lab: "link", url: a[0] });
    if (id === "vscode.diff") return host.page.tell({ lab: "diff", title: a[2], before: textOf(a[0]), after: textOf(a[1]) });
    return host.commands.get(id)?.(...a);
  },
};
