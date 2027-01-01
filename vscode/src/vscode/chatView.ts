// The chat panel: conversations as tabs (src/vscode/tab.ts), each with its
// own agent session; the shown one is drawn, permission requests included.
import * as vscode from "vscode";
import { saidIn, search, wordsOf, type Said, type Searched } from "../core/chatSearch.ts";
import { parseAgents, type AgentSpec } from "../core/agents.ts";
import { chooseAgent, chooseModel } from "../core/choices.ts";
import type { CellAct, CellAnswer, Notebooks } from "../core/notebooks.ts";
import { MESSAGES, sayError, t, type Lang, type MessageKey } from "../core/i18n.ts";
import type { Key } from "../core/keys.ts";
import type { School } from "../core/school.ts";
import { answeredIn, ConversationStore, stateRoot, otherRoots, type Opened, type Page, type Summary } from "../core/conversationStore.ts";
import { homedir } from "node:os";
import type { KeySource } from "./credentials.ts";
import { starterOf, Tab, type Pasted, type TabHost } from "./tab.ts";
import { pythonFor } from "./python.ts";
import { avatarData, type FileRef } from "../core/fileLinks.ts";
import type { PageState } from "../core/render.ts";
import { Versions } from "../core/versions.ts";
import { movePage, showLink, showPage, tellPages, versionKept, type PageHistory, type PageSharing } from "./renderEditor.ts";
import { userInfo } from "node:os";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { keeperOf, type Keep } from "../core/keptSession.ts";
import { basename, dirname, isAbsolute, join } from "node:path";
import { Dashboards, dashboardsIn, freePort, hasOwn, ownPage, type Dashboard } from "../core/dashboards.ts";
import { accounts, DASHBOARD, groupsOf, hubOf, keyOf, loginOf, oldShares, put, refresh, share, sharesIn, unshare, withoutKeys, type Group, type Hub, type Item, type Me, type Share } from "../core/sharing.ts";
import { addNotice, plain } from "../core/transcript.ts";
import { askingNow, waitingIn, entriesOf, mayWrite, pulse, sameShare, since, takeIn, togetherIn, turnsOf } from "../core/together.ts";
import { adopted, copyOf, jupyterChats, type JupyterChat } from "../core/jupyterChats.ts";
import { inside, projectsIn, realPlace, tooWide } from "../core/workingFolder.ts";

type FromPanel =
  | { type: "ready" } | { type: "signIn" } | { type: "signInCode" } | { type: "cancel" } | { type: "sendWaiting"; id?: number } | { type: "dropWaiting"; id: number } | { type: "newChat" }
  | { type: "send"; text: string; images?: Pasted[] } | { type: "model"; model: string }
  | { type: "compact" } | { type: "clear" } | { type: "pickAgent" }
  | { type: "choose"; agent: string; model?: string }
  | { type: "permission"; id: number; optionId: string | null } | { type: "preview"; id: number; i: number }
  | { type: "tab"; id: number } | { type: "closeTab"; id: number } | { type: "rename"; id: number; title: string }
  | { type: "openFile"; path: string; line?: number; endLine?: number } | { type: "folder" }
  | { type: "dashboard"; file: string; stop?: boolean } | { type: "ownDashboard" } | { type: "share" } | { type: "openShared"; file: string } | { type: "continueShared" } | { type: "joinShared" } | { type: "undo" } | { type: "diff"; i: number }
  | { type: "permissions"; inside?: string; outside?: string; drop?: number; add?: boolean }
  | { type: "openConversation"; file: string } | { type: "pickShared" } | { type: "bringJupyter" } | { type: "runPending" };

type Credits = { spent: number; budget: number; currency: "USD" | "EUR" };
// LiteLLM writes spend in batches (about a minute, measured 2026-11-10): the
// meter is read after a turn, then once more when the batch has landed.
const SPEND_LANDS_MS = 75_000;
const KEY_RETRY_MS = 30_000;
const KEY_RETRIES = 20;
// An agent idle this long is stopped to free its memory (265 MB for dsh, about
// 500 MB for Claude Code, measured 2026-11-10; a shared GPU machine holds one
// per student) - only when it saves its sessions and can resume them.
const IDLE_MS = 15 * 60_000;
// The open tabs of a project, as conversation records, back after a reload:
// pointers only, the record stays the one source (ADR-0223).
const OPEN_TABS = "bulkhours.tabs", OPEN_CHATS = "open-chats.json";
const KEEPER = "bulkhours.keeper";
// The working folder last chosen in this window; none: the folder VS Code has open.
const WORKING_FOLDER = "bulkhours.workingFolder";
// Agents working at once: each is a process (265 MB for dsh, measured
// 2026-11-10) on a machine many students share (architect bfd92a).
const MAX_RUNNING = 3;
// Conversations an empty tab presents: all of the project's, newest first
// (owner, 2026-11-12: six of seven shown read as "where are the others?").
const RECENT = 200;

const SHARED_MS = 10_000;
// A shared chat being read is looked at again this often.
const FOLLOW_MS = 5_000;
// Whether something was said there is looked at more often: it costs a listing.
const LOOK_MS = 700;
// What the panel may ask while a colleague's chat is shown: nothing that acts in it.
// Whether new chats show each edit before it is made.
const ASKS_FIRST = "bulkhours.asksFirst";
const NOT_LOCKED = new Set<FromPanel["type"]>(["folder", "permissions", "dashboard"]);
const WHILE_READING = new Set<FromPanel["type"]>(["ready", "tab", "closeTab", "newChat", "openShared", "continueShared", "joinShared", "openFile", "openConversation", "signIn", "signInCode"]);

export class ChatView implements vscode.WebviewViewProvider, vscode.Disposable, TabHost {
  private view: vscode.WebviewView | undefined;
  // The conversations open as tabs; one is shown, all of them run.
  private tabs: Tab[] = [];
  private active: Tab;
  private nextAsk = 1;
  readonly ctx: vscode.ExtensionContext;
  private readonly school: School;
  readonly creds: KeySource;
  readonly log: vscode.OutputChannel;
  readonly lang: Lang;
  private readonly meter: (c: Credits | undefined) => void;
  private credits: Credits | undefined;
  private spendTimer: ReturnType<typeof setTimeout> | undefined;
  private keyTimer: ReturnType<typeof setTimeout> | undefined;
  readonly idleMs: number;
  // The variant's state folder (stateRoot): conversations and agent files.
  readonly stateDir: string;
  readonly store: ConversationStore;
  // Where the machine lists its accounts and groups.
  etc = "/etc";
  me: Me = userInfo();
  private readonly dashboards = new Dashboards(() => void this.render());
  private restored = false;
  // What the tab strip showed last: a busy tab behind the shown one redraws
  // the strip only when this changes, never the whole conversation.
  private strip = "";

  constructor(ctx: vscode.ExtensionContext, school: School, creds: KeySource, log: vscode.OutputChannel,
              lang: Lang = "en", meter: (c: Credits | undefined) => void = () => {}, idleMs = IDLE_MS) {
    this.ctx = ctx;
    this.school = school;
    this.sharing = { media: join(ctx.extensionPath, "media"), accent: school.accent, of: (file) => this.pageState(file), title: (file) => this.pageTitle(file),
      ask: (file) => { const tab = this.tabOf(file); return tab ? this.share(tab) : Promise.resolve(); }, latest: () => this.follow(), history: (file) => this.pageHistory(file) };
    this.creds = creds;
    this.log = log;
    this.lang = lang;
    this.meter = meter;
    this.idleMs = idleMs;
    this.stateDir = stateRoot(process.env, homedir(), {
      setting: vscode.workspace.getConfiguration(school.prefix).get<string>("stateDirectory"), name: school.stateName });
    this.store = new ConversationStore(this.stateDir, otherRoots(process.env, homedir(), school.stateName || "gateka", this.stateDir));
    this.active = this.addTab();
    this.sides = vscode.workspace.registerTextDocumentContentProvider(this.sideScheme, { provideTextDocumentContent: (uri) => this.sideText.get(uri.query) ?? "" });
    creds.onDidChange(() => { this.tabs.forEach((t) => t.forget()); void this.render(); });
  }

  get schoolId(): string { return this.school.id; }

  get brand(): string { return this.school.title; }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = panelHtml(view.webview, media, this.school, this.lang);
    view.webview.onDidReceiveMessage((m: FromPanel) => this.onPanel(m).catch((e) => this.fail(e)));
  }

  // VS Code closing: no agent process outlives the editor.
  dispose(): void {
    clearTimeout(this.spendTimer);
    clearTimeout(this.keyTimer);
    clearInterval(this.readingTimer);
    this.dashboards.dispose();
    this.sides.dispose();
    this.tabs.forEach((t) => t.leave());
  }

  // + : a new conversation in a new tab (an empty tab is reused).
  newChat(): void {
    this.restore();
    const empty = this.tabs.find((t) => t.empty && !t.busy);
    this.show(empty ?? this.addTab());
  }

  private addTab(): Tab {
    const tab = new Tab(this);
    this.tabs.push(tab);
    return tab;
  }

  private show(tab: Tab): void {
    this.active = tab;
    this.showTitle(tab.title);
    this.saveTabs();
    this.follow();
    void this.render();
  }

  // A closed tab's agent stops; its conversation stays in the history.
  private async closeTab(tab: Tab): Promise<void> {
    if (!(await this.stopFirst(tab, "closeStops", "stopAndClose"))) return;
    const at = this.tabs.indexOf(tab);
    tab.dispose();
    this.tabs.splice(at, 1);
    if (!this.tabs.length) this.addTab();
    this.show(this.active === tab ? this.tabs[Math.min(at, this.tabs.length - 1)] : this.active);
  }

  private saveTabs(): void {
    const files = this.tabs.filter((t) => t.conversation).map((t) => t.conversation!.file), active = this.active.conversation?.file ?? "";
    void this.ctx.workspaceState?.update(OPEN_TABS, { files, active });
    if (!this.school.connection || !this.restored) return;
    try {
      const all = (this.openChats()?.files ?? []).filter((f) => files.includes(f) || !this.shown.has(f));
      mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
      put(join(this.stateDir, OPEN_CHATS), JSON.stringify({ files: [...new Set([...all, ...files])], active }), 0o600);
      this.shown = new Set(files);
    } catch (e) { this.log.append(`open chats not kept: ${(e as Error).message}\n`); }
  }

  // On a platform, the chats left open are kept with the person's account: in
  // a browser, VS Code keeps a window's memory in that browser and by folder,
  // and a chat was gone from the next one (owner, 2026-12-28: "is there a
  // memory?"). Several windows write it: each takes out only what it closed.
  private shown = new Set<string>();
  private openChats(): { files: string[]; active: string } | undefined {
    if (!this.school.connection) return undefined;
    try {
      const { files, active } = JSON.parse(readFileSync(join(this.stateDir, OPEN_CHATS), "utf8"));
      return Array.isArray(files) ? { files: files.filter((f) => typeof f === "string"), active: String(active) } : undefined;
    } catch { return undefined; }
  }

  // At the panel's first opening: the tabs open before the reload come back
  // (or the project's last conversation), each resumed at its next message.
  private restore(): void {
    if (this.restored) return;
    this.restored = true;
    try {
      const folder = this.workingFolder();
      if (!this.active.empty) return;
      const here = this.ctx.workspaceState?.get<{ files: string[]; active: string }>(OPEN_TABS), kept = this.openChats();
      const saved = kept && here?.active && kept.files.includes(here.active) ? { ...kept, active: here.active } : kept ?? here;
      this.shown = new Set(saved?.files);
      const opened = saved?.files.length
        ? saved.files.map((f) => this.reopen(f))
        : [folder ? this.store.latest(folder) : undefined];
      for (const o of opened) {
        if (!o) continue;
        const tab = this.active.empty ? this.active : this.addTab();
        tab.take(o);
        if (!saved || o.conversation.file === saved.active) this.active = tab;
      }
      // A conversation prepared for this folder and never started gets its
      // own tab: whoever prepared it meant it to be used.
      const openFiles = new Set(this.tabs.map((x) => x.conversation?.file));
      for (const c of folder ? this.store.list(folder) : []) {
        if (!c.fresh || openFiles.has(c.file)) continue;
        const o = this.store.read(c.file);
        if (o) (this.active.empty ? this.active : this.addTab()).take(o);
      }
      this.showTitle(this.active.title);
      this.saveTabs();
      this.follow();
      this.tabs.forEach((x) => this.rejoin(x));
    } catch (e) {
      this.log.append(`conversation record unreadable: ${(e as Error).message}\n`);
    }
  }

  private rejoin(tab: Tab): void {
    tab.rejoin().catch((e) => { tab.failed((e as Error).message); void this.render(); });
  }

  // A tab saved before the reload whose record is gone is dropped, and said.
  private reopen(file: string): Opened | undefined {
    try {
      const o = this.store.read(file);
      if (o) return o;
    } catch (e) {
      this.log.append(`tab not reopened, ${file}: ${(e as Error).message}\n`);
      return undefined;
    }
    this.log.append(`tab not reopened, its record is gone: ${file}\n`);
    return undefined;
  }

  // The history, newest first: what was begun in the folder VS Code has open,
  // or below it, and in the shown conversation's folder.
  conversations(): Summary[] {
    return safeList(() => this.store.list());
  }

  // What + offers: this person's chats and who is in them, then those shared
  // with them. One they already write in is listed once, as its owner's.
  chats(): { mine: (Summary & { people: string; open: boolean; answering: boolean })[]; theirs: { name: string; owner: string; file: string; writes: boolean }[] } {
    const { shares } = this.sharedNow(true), theirs = shares.filter((s) => !s.mine);
    const joined = new Set(theirs.map((s) => this.store.joined(s.file)));
    return {
      mine: (this.listed = this.conversations()).filter((c) => !joined.has(c.file)).map((c) => ({ ...c, answering: Boolean(keeperOf(join(this.stateDir, "kept"), c.file)) && !answeredIn(c.file), open: this.tabs.some((x) => x.conversation?.file === c.file),
        people: shares.filter((s) => s.mine && s.source === realPlace(c.file)).map((s) => this.namesOf(s.people, s.writers)).join(", ") })),
      theirs: theirs.map((s) => ({ name: s.name, owner: s.owner, file: s.file, writes: mayWrite(s, this.me.username) })),
    };
  }

  // What was said in them, by the words typed: in the chats as listed when the
  // list opened. A record is read again only once it has changed.
  private listed: Summary[] | undefined;
  private readonly read = new Map<string, Searched & { size: number }>();
  search(typed: string): ReturnType<typeof search> {
    if (!wordsOf(typed).length) return { found: [], more: 0 };
    return search((this.listed ?? this.conversations()).map((c) => {
      const size = statSync(c.file).size, had = this.read.get(c.file);
      if (had?.updated === c.updated && had.size === size && had.title === c.title) return had;
      const now = { file: c.file, title: c.title, updated: c.updated, size, said: saidIn(this.store.read(c.file)?.transcript ?? []) };
      this.read.set(c.file, now);
      return now;
    }), typed);
  }

  // What this person asked in JupyterLab before this chat was there, on a
  // platform that has one. One already copied here is among their chats.
  jupyter(): JupyterChat[] {
    if (!this.school.connection) return [];
    const copies = this.conversations().map((c) => basename(c.file));
    return jupyterChats(homedir()).filter((c) => !copies.some((f) => f.endsWith(copyOf(c))));
  }

  openJupyter(c: JupyterChat): Promise<void> {
    this.jupyterCache = undefined;
    return this.open(this.store.adopt(...adopted(c, this.me.username, this.schoolId)));
  }

  // All of them at once, each with its own dates; what cannot be read is said, never dropped silently.
  async bringJupyter(): Promise<void> {
    let n = 0;
    for (const c of this.jupyter()) {
      try { this.store.adopt(...adopted(c, this.me.username, this.schoolId)); n++; } catch (e) { void vscode.window.showWarningMessage(`${c.path}: ${(e as Error).message}`); }
    }
    this.recentCache = this.jupyterCache = undefined;
    if (n) void vscode.window.showInformationMessage(t(this.lang, "broughtJupyter", { n }));
    await this.render();
  }

  // For the empty panel's button: a look through folders, not at every drawing.
  private jupyterCache: { at: number; n: number } | undefined;
  private jupyterLeft(): number {
    if (!this.jupyterCache || Date.now() - this.jupyterCache.at > 300_000) this.jupyterCache = { at: Date.now(), n: this.jupyter().length };
    return this.jupyterCache.n;
  }

  // Only one the list offered: the panel never names a file of its own.
  openShared(file: string): void {
    const s = this.sharedNow(true).shares.find((x) => !x.mine && x.file === file);
    if (s) this.openChat(s);
  }

  // Where a new conversation begins: the last folder chosen, else the open one.
  workingFolder(): string | undefined {
    const chosen = this.ctx.workspaceState?.get<string>(WORKING_FOLDER);
    return chosen && isFolder(chosen) ? chosen : openedFolder();
  }

  // The shown conversation's folder, the others keep theirs.
  async pickFolder(uri?: vscode.Uri): Promise<void> {
    const tab = this.active;
    const folder = uri?.fsPath ?? (await this.askFolder());
    if (!folder || folder === tab.folder) return;
    if (!isFolder(folder) || tooWide(folder, homedir())) {
      void vscode.window.showWarningMessage(t(this.lang, "folderTooWide"));
      return;
    }
    if (!(await this.stopFirst(tab, "folderStops", "stopAndMove"))) return;
    tab.move(folder);
    await this.ctx.workspaceState?.update(WORKING_FOLDER, folder);
    this.recentCache = undefined;
    await this.render();
  }

  // The Python of a folder, as last found: shown on the folder's button.
  private readonly pythons = new Map<string, string>();
  async python(folder: string): Promise<string> {
    const python = await pythonFor(folder);
    this.pythons.set(folder, python);
    return python;
  }

  // A change in VS Code's own diff: before the request, and the file now.
  private readonly sideText = new Map<string, string>();
  private readonly sides: vscode.Disposable;
  private get sideScheme(): string { return `${this.school.prefix}-before`; }
  // One address per content: VS Code keeps what it read of an address.
  private side(path: string, content: Buffer | string | null): vscode.Uri {
    const query = createHash("sha1").update(path).update(content ?? "").digest("hex");
    this.sideText.set(query, content?.toString("utf8") ?? "");
    return vscode.Uri.from({ scheme: this.sideScheme, path, query });
  }
  private async diff(tab: Tab, i: number): Promise<void> {
    const c = tab.changes.changed[i];
    if (!c) return;
    const now = existsSync(c.path) ? vscode.Uri.file(c.path) : this.side(c.path, null);
    await vscode.commands.executeCommand("vscode.diff", this.side(c.path, c.before), now, t(this.lang, "beforeNow", { name: basename(c.path) }), { preview: true });
  }
  // The same for a change still in question: the file, and what it would be.
  private async preview(tab: Tab, id: number, i: number): Promise<void> {
    const c = tab.proposal(id, i);
    if (c) await vscode.commands.executeCommand("vscode.diff", this.side(c.path, c.before), this.side(c.path, c.after), t(this.lang, "nowProposed", { name: basename(c.path) }), { preview: true });
  }

  // The one Dashboard button (owner, 2026-12-23: "one dashboard per chat, no
  // need to have several button"): this conversation's own; with none yet, what
  // it or its folder has from before; else the request that draws it is put in
  // the box, for the person to complete and send.
  private async ownDashboard(tab: Tab): Promise<void> {
    const s = this.theirsIn(tab) ?? this.together(tab), dir = tab.pageDir(s);
    if (s) tab.catchUpPage(s);
    if (tab.lock) return existsSync(join(dir, DASHBOARD)) ? showPage(join(dir, DASHBOARD), this.lang, this.sharing, tab.name) : this.addReference(t(this.lang, "suggestGraphs"));
    if (dir && !this.hasDashboard(tab) && s && existsSync(join(dir, DASHBOARD))) return showPage(join(dir, DASHBOARD), this.lang, this.sharing, s.name);
    if (tab.reading) return void vscode.window.showInformationMessage(t(this.lang, "dashboardNone"));
    this.dashboardsCache = this.rendersCache = undefined;
    const all = this.boards(tab);
    const picked = all.length > 1 ? await vscode.window.showQuickPick(all, { placeHolder: t(this.lang, "dashboardOwn") }) : all[0];
    if (picked) await picked.go();
    else if (!all.length && tab.folder && !tooWide(tab.folder, homedir()) && !(await this.haveOne(tab))) return this.addReference(t(this.lang, "suggestGraphs"));
    this.dashboardsCache = this.boardCache = undefined;
    await this.render();
  }

  // None where this chat works, but the person has some elsewhere: one of them
  // can be this chat's. False: they want a new one.
  private async haveOne(tab: Tab): Promise<boolean> {
    const dirs = new Set([homedir(), openedFolder(), this.workingFolder()].flatMap((f) => {
      try { return f ? dashboardsIn(f).filter((d) => basename(d.file) === DASHBOARD).map((d) => dirname(d.file)).filter((d) => hasOwn(d, starterOf(this.ctx))) : []; } catch { return []; }
    }));
    if (!dirs.size) return false;
    const draw = { label: `$(add) ${t(this.lang, "suggestGraphs")}`, description: "", dir: "" };
    const pick = await vscode.window.showQuickPick([...[...dirs].sort().map((dir) => ({ label: basename(dir), description: dir, dir })), draw],
      { title: t(this.lang, "dashboardWhich"), placeHolder: t(this.lang, "dashboardWhichHint") });
    if (pick === draw) return false;
    if (pick?.dir) {
      tab.useDashboard(pick.dir);
      showPage(join(pick.dir, DASHBOARD), this.lang, this.sharing, tab.name);
    }
    return true;
  }

  // Pages something serves stay beside the chat's own; older pages and apps
  // only until it has one.
  private boards(tab: Tab): { label: string; description: string; go: () => unknown }[] {
    const own = this.hasDashboard(tab), name = tab.name;
    return [
      ...(own ? [{ label: t(this.lang, "dashboardOwn"), description: "", go: async () => {
        try { showPage(await ownPage(tab.pageDir(), tab.folder!, await this.python(tab.folder!)), this.lang, this.sharing, name); }
        catch (e) { tab.failed(t(this.lang, "dashboardFailed", { name, message: (e as Error).message }), true); }
      } }] : []),
      ...this.rendersOf(tab).filter((r) => r.url || !own).map((r) => ({ label: r.name, description: r.url ?? "",
        go: () => (r.url ? showLink(r.url) : showPage(r.file, this.lang, this.sharing)) })),
      ...(own ? [] : this.older(tab)).map((d) => ({ label: d.name, description: d.kind === "page" ? "" : d.kind, go: () => this.dashboard(tab, d) })),
    ];
  }

  private async pickShared(tab: Tab): Promise<void> {
    const items = this.sharedNow().shares.filter((s) => !s.mine && s !== this.theirsIn(tab)).map((s) => ({ label: s.name, description: s.owner, file: s.file }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder: t(this.lang, "sharedTitle") });
    if (picked) await this.openShared(picked.file);
  }

  // For the panel, redrawn at every chunk of an answer: looked up every two seconds.
  private boardCache: { tab: number; folder?: string; at: number; has: boolean } | undefined;
  private boardShown(tab: Tab): boolean {
    const c = this.boardCache;
    if (c && c.tab === tab.id && c.folder === tab.folder && Date.now() - c.at < 2000) return c.has;
    const s = this.theirsIn(tab) ?? this.together(tab), dir = s && tab.pageDir(s);
    const has = Boolean(dir && existsSync(join(dir, DASHBOARD))) || (!tab.reading && this.boards(tab).length > 0);
    this.boardCache = { tab: tab.id, folder: tab.folder, at: Date.now(), has };
    return has;
  }

  private hasDashboard(tab: Tab): boolean {
    return tab.hasDashboard();
  }

  private async dashboard(tab: Tab, d: Dashboard): Promise<void> {
    if (d.kind === "page") return showPage(d.file, this.lang, this.sharing, d.name);
    const port = await freePort();
    const external = (p: number) => vscode.env.asExternalUri(vscode.Uri.parse(`http://localhost:${p}/`));
    const address = await external(port);
    const python = await this.python(tab.folder!);
    const marimo = vscode.workspace.getConfiguration(this.school.prefix).get<string>("marimo");
    try {
      const at = await this.dashboards.start(d, tab.folder!, port, address.authority.replace(/:\d+$/, ""), { python, marimo });
      // The path goes on after: code-server's address for a port drops it.
      const base = (await external(at.port)).toString(true).replace(/\/$/, "");
      await vscode.commands.executeCommand("simpleBrowser.show", base + at.path);
    } catch (e) {
      tab.failed(t(this.lang, "dashboardFailed", { name: d.name, message: (e as Error).message }), true);
      await this.render();
    }
  }

  private running(tab: Tab): Dashboard[] { return tab.folder && !tab.lock ? this.dashboards.started().filter((d) => inside(d.file, tab.folder!) && this.dashboards.state(d.file) !== "stopped") : []; }

  private older(tab: Tab): Dashboard[] {
    if (tab.lock || !tab.folder || tooWide(tab.folder, homedir())) return [];
    return this.dashboardsOf(tab).filter((d) => basename(d.file) !== DASHBOARD);   // another chat's own is opened from that chat
  }

  // The people this person can share with, and the shares that concern them.
  // Read at most every ten seconds; what they share is brought up to date then.
  private sharedCache: { at: number; hub?: Hub; groups: Group[]; shares: Share[] } | undefined;
  private sharedNow(fresh = false): { hub?: Hub; groups: Group[]; shares: Share[] } {
    if (!fresh && this.sharedCache && Date.now() - this.sharedCache.at < SHARED_MS) return this.sharedCache;
    const hub = hubOf(homedir(), this.me, join(this.stateDir, "shared-with-me"), this.etc);
    if (!hub) return { groups: [], shares: [] };
    this.sealOld(hub);
    const groups = groupsOf(this.me, this.etc), shares = sharesIn(hub);
    refresh(hub, shares, (source) => { const tab = this.tabs.find((x) => x.conversation && realPlace(x.conversation.file) === source), dir = tab?.pageDir(); return tab && dir && this.hasDashboard(tab) ? join(dir, DASHBOARD) : undefined; });
    this.sharedCache = { at: Date.now(), hub, groups, shares };
    return this.sharedCache;
  }

  // What this person shared before 1.4 lies readable in a team's folder: the
  // chats are shared again sealed, with the same people, and the readable
  // copies go. What the others said there is taken in first.
  private sealed = false;
  private sealOld(hub: Hub): void {
    if (this.sealed) return;
    this.sealed = true;
    for (const s of oldShares(homedir(), this.me, this.etc)) {
      try {
        if (s.source.endsWith(".jsonl")) {
          this.takeInAll(s);
          share(hub, { name: s.name, file: s.source }, s.people, s.writers);
        }
        unshare(s);
      } catch (e) { this.log.append(`older share left as it is: ${(e as Error).message}\n`); }
    }
  }

  // What the others said in it, kept in this person's record.
  private takeInAll(s: Share): void {
    const open = this.tabs.find((x) => x.conversation && realPlace(x.conversation.file) === s.source), o = open ? undefined : this.store.read(s.source);
    if (open) open.catchUp(s); else if (o) takeIn(s, o.conversation, o.turn, this.etc);
  }

  // A colleague's chat, in a tab of its own: read, and followed as it goes on.
  private readingTimer: ReturnType<typeof setInterval> | undefined;
  private openChat(s: Share): void {
    this.restore();
    const open = this.tabs.find((x) => sameShare(x.reading?.file || x.shared, s.file));
    if (open) return this.show(open);
    const mine = mayWrite(s, this.me.username) ? this.store.joined(s.file) : undefined;
    const o = mine ? this.store.read(mine) : this.readShared(s);
    if (!o) return;
    const tab = this.active.empty && !this.active.busy ? this.active : this.addTab();
    if (mine && !o.shared) o.conversation.append([{ t: "shared", file: o.shared = s.file }]);
    if (mine) tab.take(o); else tab.look(o, s, this.stampOf(s), mayWrite(s, this.me.username));
    this.show(tab);
  }

  // The chat as it is now: the owner's record and the turns it has not taken in.
  private readShared(s: Share): Opened | undefined {
    return this.store.read(s.file, since(s, 0, this.etc, true).filter((x) => x.n > (this.store.read(s.file)?.turn ?? 0)).flatMap(({ n, by, lines }) => [{ t: "turn" as const, n, by }, ...lines]));
  }

  private stampOf(s: Share): string { return JSON.stringify([statSync(s.file).mtimeMs, mayWrite(s, this.me.username), turnsOf(s, this.etc).map((x) => [x.n, x.ended, JSON.stringify(x.lines).length])]); }

  // Looked at every few seconds while a shared chat is open.
  private pulses = "";
  private looked = 0;
  private watch(): void {
    this.readingTimer ??= setInterval(() => {
      const now = this.sharedNow().shares.filter((s) => this.tabs.some((x) => (x.reading ? sameShare(x.reading.file, s.file) : this.together(x) === s))).map(pulse).join();
      if (now === this.pulses && Date.now() - this.looked < FOLLOW_MS) return;
      this.pulses = now;
      this.looked = Date.now();
      this.follow();
    }, LOOK_MS);
    this.readingTimer.unref?.();
  }

  follow(): void {
    const reading = this.tabs.filter((x) => x.reading), several = this.tabs.filter((x) => !x.reading && (x.wasTogether || this.together(x)));
    if (reading.length + several.length) this.watch(); else { clearInterval(this.readingTimer); this.readingTimer = undefined; return; }
    const { shares } = this.sharedNow(true);
    for (const tab of reading) {
      const r = tab.reading!, s = shares.find((x) => sameShare(x.file, r.file));
      try {
        const stamp = s ? this.stampOf(s) : "";
        if (s) tab.catchUpPage(s);
        if (s ? stamp === r.stamp && !r.ended : r.ended) continue;
        const o = s && this.readShared(s);
        if (s && o) tab.look(o, s, stamp, mayWrite(s, this.me.username)); else r.ended = true;
        if (tab === this.active) void this.render();
      } catch (e) { this.log.append(`shared chat not read: ${(e as Error).message}\n`); }
    }
    several.forEach((tab) => this.followTogether(tab));
  }

  // A chat several write in: the others' turns are taken in, who is asking is
  // shown, and once this person may no longer write there, it is said.
  private followTogether(tab: Tab): void {
    try {
      const s = this.together(tab);
      let changed = s ? tab.catchUp(s) : false;
      if (s && tab.catchUpPage(s)) changed = true;
      if (!s && tab.wasTogether) {
        tab.leaveShared();
        changed = true;
      }
      const now = s && !tab.busy ? askingNow(s, this.etc) : undefined;
      // This person's own too: it may be asked from another window.
      const asked = now ? { by: now.by, entries: entriesOf(now) } : undefined;
      const waiting = s ? waitingIn(s, this.me, this.etc) : [];
      if (JSON.stringify(waiting) !== JSON.stringify(tab.theirWaiting)) changed = true;
      tab.theirWaiting = waiting;
      tab.tellWaiting();
      if (JSON.stringify(asked) !== JSON.stringify(tab.asked)) changed = true;
      tab.asked = asked;
      tab.wasTogether = Boolean(s);
      if (changed && tab === this.active) void this.render();
      // The colleague is answered: this person's waiting message has its turn.
      if (tab.waiting.length && !tab.held && !tab.busy && !asked) void this.sendWaiting(tab);
    } catch (e) { this.log.append(`shared chat not followed: ${(e as Error).message}\n`); }
  }

  together(tab: Tab): Share | undefined {
    const file = tab.conversation && !tab.reading ? tab.conversation.file : "";
    if (!file) return undefined;
    return togetherIn(this.sharedNow().shares, file, tab.shared, this.me);
  }

  // A colleague's folder, only if it is theirs or the team's: one of this
  // person's own, named in the colleague's chat, would show it to them.
  sharedFolder(file: string): string | undefined {
    const s = this.sharedNow().shares.find((x) => sameShare(x.file, file)), named = s && this.store.read(s.file)?.header.cwd;
    if (!s || !named || !canWorkIn(named)) return undefined;
    const real = realPlace(named), home = realPlace(homedir()), team = realPlace(join(homedir(), "shared"));
    // Never a home, anyone's, nor all that a team shares.
    if (inside(real, home) || inside(home, real) || dirname(real) === dirname(home) || real === team || dirname(real) === team) return undefined;
    const owner = accounts(this.etc).find((a) => a.name === s.owner)?.uid;
    return inside(real, team) || (owner !== undefined && statSync(real).uid === owner) ? real : undefined;
  }

  // Writing in someone's chat: said first, since everybody in it reads it.
  // The assistant works in the owner's folder if this person can, else in theirs.
  private async joinShared(tab: Tab): Promise<void> {
    const s = tab.reading && this.sharedNow(true).shares.find((x) => sameShare(x.file, tab.reading!.file));
    if (!s || !mayWrite(s, this.me.username)) return;
    const theirs = this.sharedFolder(s.file), open = theirs !== undefined, cwd = theirs ?? this.store.pagesDir(s.file);
    const yes = t(this.lang, "join");
    if (await vscode.window.showWarningMessage(t(this.lang, "joinSure", { owner: s.owner }), { modal: true,
      detail: t(this.lang, open ? "joinDetail" : "joinDetailApart", { owner: s.owner, folder: cwd }) }, yes) !== yes) return;
    const o = this.store.continued(s.file, s.name, { cwd, school: this.schoolId }, { owner: s.owner, more: [], joined: true });
    if (!o) return;
    tab.take(o);
    this.recentCache = undefined;
    this.show(tab);
  }

  // Theirs stays as it is: this person's own copy goes on, in this folder.
  private async continueShared(tab: Tab): Promise<void> {
    if (!tab.reading) return;
    const { file, owner } = tab.reading, s = this.sharedNow(true).shares.find((x) => sameShare(x.file, file));
    const held = s && this.store.read(s.file)?.turn;
    const more = s ? since(s, held ?? 0, this.etc).flatMap(({ n, by, lines }) => [{ t: "turn" as const, n, by }, ...lines]) : [];
    const o = this.store.continued(s?.file ?? file, tab.title, { cwd: this.workingFolder() ?? homedir(), school: this.schoolId }, { owner, more });
    if (!o) return;
    tab.take(o);
    this.recentCache = undefined;
    this.show(tab);
  }

  // Who the shown chat is shared with, said on its button all along: what is
  // written later goes to them too.
  private chatSharedWith(tab: Tab): PageState["people"] {
    const file = tab.conversation && realPlace(tab.conversation.file), theirs = this.theirsIn(tab);
    return this.peopleIn(theirs, file || "");
  }

  // In a colleague's share: its owner, then the others. In one's own: who it went to.
  private peopleIn(theirs: Share | undefined, file: string): PageState["people"] {
    const others = (s: Share) => [...new Set([...s.people, ...s.writers])].filter((who) => who !== this.me.username).map((who) => {
      const writes = s.writers.includes(who);
      return { name: who, label: t(this.lang, writes ? "canWrite" : "canRead", { who }), writes, avatar: this.pictureOf(who) };
    });
    if (theirs) return [{ name: theirs.owner, label: t(this.lang, "isOwner", { who: theirs.owner }), writes: true, avatar: this.pictureOf(theirs.owner) }, ...others(theirs)];
    return this.sharedNow().shares.filter((s) => file && s.mine && s.source === file).flatMap(others);
  }

  // On a chat's dashboard: the chat's own + and people, since it goes with the chat.
  private readonly sharing: PageSharing;
  private tabOf(page: string): Tab | undefined { return this.tabs.find((x) => { const dir = x.pageDir(this.theirsIn(x)); return dir && realPlace(join(dir, DASHBOARD)) === realPlace(page); }); }
  // "ds-" and the chat's name now (owner, 2026-12-23), not its folder's, which
  // keeps the words the chat began with.
  private pageTitle(file: string): string | undefined {
    const tab = this.tabOf(file), name = tab && (tab.title || tab.name).trim();
    return name ? `ds-${name.length > 30 ? `${name.slice(0, 29).trimEnd()}…` : name}` : undefined;
  }
  private pageState(file: string): PageState {
    const tab = this.tabOf(file);
    if (!tab) return { people: [], add: "", hint: "", fixed: true };
    const theirs = this.theirsIn(tab);
    return { people: this.chatSharedWith(tab), add: tab.conversation && !tab.reading && !tab.shared && this.sharedNow().groups.length ? t(this.lang, "shareChat") : "",
      hint: t(this.lang, theirs ? "joinedInHint" : "shareWithHint"), fixed: Boolean(theirs) };
  }

  // The colleague's shared chat this tab shows, to read or to write in.
  private theirsIn(tab: Tab): Share | undefined {
    const file = tab.reading?.file || tab.shared;
    return file ? this.sharedNow().shares.find((s) => !s.mine && sameShare(s.file, file)) : undefined;
  }

  private namesOf(people: string[], writers: string[] = []): string {
    return [...new Set([...people, ...writers])].map((who) => (writers.includes(who) ? t(this.lang, "canWrite", { who }) : who)).join(", ");
  }

  // Who among those picked may also edit; undefined: nothing is shared.
  private async pickWriters(people: string[], known: Share | undefined): Promise<string[] | undefined> {
    const got = await vscode.window.showQuickPick(people.map((who) => ({ who, label: who, picked: Boolean(known?.writers.includes(who)) })),
      { title: t(this.lang, "shareWriters"), placeHolder: t(this.lang, "shareWritersHint"), canPickMany: true, ignoreFocusOut: true });
    return got?.map((x) => x.who);
  }

  // Share: who, by name or a whole team as it is now; nobody ticked ends it.
  private async share(tab: Tab): Promise<void> {
    if (!tab.conversation || tab.shared) return;
    const item: Item = { name: tab.title || tab.name, file: realPlace(tab.conversation.file) };
    const { hub, groups, shares } = this.sharedNow(true), known = shares.find((s) => s.mine && s.source === item.file);
    if (!hub) return;
    const everyone = [...new Set([...groups.flatMap((g) => g.people), ...(known?.people ?? [])])].sort();
    const picks = await vscode.window.showQuickPick([
      ...everyone.map((who) => ({ label: who, who: [who], description: groups.filter((g) => g.people.includes(who)).map((g) => g.name).join(", "), picked: Boolean(known?.people.includes(who)) })),
      ...groups.map((g) => ({ label: t(this.lang, "shareEveryone", { group: g.name }), who: g.people, description: String(g.people.length), picked: false })),
    ], { title: t(this.lang, "shareChat"), placeHolder: t(this.lang, "sharePeople"), canPickMany: true, matchOnDescription: true });
    if (!picks) return;
    const people = [...new Set(picks.flatMap((x) => x.who))].sort();
    const writers = people.length ? await this.pickWriters(people, known) : [];
    if (!writers || (people.length && !(await this.sureToShare(item, people, writers)))) return;
    // What the others said is kept before the rights change or the sharing ends.
    if (known) this.takeInAll(known);
    if (people.length) share(hub, item, people, writers); else if (known) unshare(known);
    this.sharedCache = undefined;
    this.tabs.filter((x) => x.wasTogether && !this.together(x)).forEach((x) => { x.wasTogether = false; x.asked = undefined; });
    this.follow();
    await this.render();
    const later = people.filter((who) => !keyOf(hub, who));
    if (later.length) void vscode.window.showInformationMessage(t(this.lang, "shareLater", { who: later.join(", ") }));
  }

  // Said before anything leaves: all of what goes, and to whom.
  private async sureToShare(item: Item, people: string[], writers: string[]): Promise<boolean> {
    const all = this.store.read(item.file)?.transcript ?? [], yes = t(this.lang, "shareAll"), look = t(this.lang, "shareLook");
    const said = { name: item.name, people: this.namesOf(people), questions: all.filter((e) => e.kind === "user").length, steps: all.filter((e) => e.kind === "tool").length };
    const answer = await vscode.window.showWarningMessage(t(this.lang, "shareChatSure", said), { modal: true,
      detail: (writers.length ? `${t(this.lang, "shareWritersSay", { who: this.namesOf(writers) })}\n\n` : "") + t(this.lang, "shareChatDetail", said) }, yes, look);
    if (answer === look) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "markdown", content: withoutKeys(plain(all)) }), { preview: true });
    return answer === yes;
  }

  // Read at most every two seconds, as the pages (rendersOf).
  private dashboardsCache: { folder: string; at: number; list: Dashboard[] } | undefined;
  private dashboardsOf(tab: Tab, fresh = false): Dashboard[] {
    const folder = tab.folder;
    // A home is no working folder: what lies in it is no conversation's own.
    if (!folder || tooWide(folder, homedir())) return [];
    const c = this.dashboardsCache;
    if (!fresh && c?.folder === folder && Date.now() - c.at < 2000) return c.list;
    let list: Dashboard[] = [];
    try { list = dashboardsIn(folder); } catch (e) { this.log.append(`dashboards not read: ${(e as Error).message}\n`); }
    this.dashboardsCache = { folder, at: Date.now(), list };
    return list;
  }

  // The Permissions button: this conversation's own choices.
  private async setPermissions(tab: Tab, m: Extract<FromPanel, { type: "permissions" }>): Promise<void> {
    const p = tab.permissions;
    if (m.inside === "free" || m.inside === "ask" || m.inside === "read") { p.inside = m.inside; delete p.rest; }
    if (m.inside === "free" || m.inside === "ask") await this.ctx.globalState.update(ASKS_FIRST, m.inside === "ask");
    if (m.outside === "ask" || m.outside === "refuse") p.outside = m.outside;
    if (m.drop !== undefined) p.grants.splice(m.drop, 1);
    if (m.add) {
      const [uri] = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false })) ?? [];
      if (uri && tooWide(uri.fsPath, homedir())) void vscode.window.showWarningMessage(t(this.lang, "folderTooWide"));
      else if (uri) p.grants.push({ kind: "folder", of: realPlace(uri.fsPath) });
    }
    tab.tellRules();
    await this.render();
  }

  // Folder by folder, from the chat's own (or the open one): a folder is
  // entered, and the first line takes the one being looked at.
  private async askFolder(): Promise<string | undefined> {
    const home = homedir(), own = this.active.folder, open = openedFolder();
    let at = own && !tooWide(own, home) ? own : open ?? home;
    const near = folderOfOpenFile();
    for (let first = true; ; first = false) {
      const items: (vscode.QuickPickItem & { path: string; take?: boolean })[] = [
        ...(tooWide(at, home) ? [] : [{ label: `$(check) ${t(this.lang, "folderUse", { name: basename(at) })}`, description: at, path: at, take: true }]),
        ...(first && near && near !== at && !tooWide(near, home) ? [{ label: `$(file) ${t(this.lang, "folderUse", { name: basename(near) })}`, description: t(this.lang, "folderOfFile"), path: near, take: true }] : []),
        ...(dirname(at) === at ? [] : [{ label: "$(arrow-up) ..", description: dirname(at), path: dirname(at) }]),
        ...projectsIn(at).map((path) => ({ label: `$(folder) ${basename(path)}`, path })),
        { label: `$(folder-opened) ${t(this.lang, "folderOther")}`, path: "" },
      ];
      const pick = await vscode.window.showQuickPick(items, { title: at, placeHolder: t(this.lang, "folderPlaceholder") });
      if (!pick) return undefined;
      if (pick.take) return pick.path;
      if (pick.path) { at = pick.path; continue; }
      const [uri] = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, defaultUri: vscode.Uri.file(at) })) ?? [];
      return uri?.fsPath;
    }
  }

  // From the history: its tab if it is open, else a tab of its own.
  // `at`: the message to show, one found by search.
  async open(file: string, at?: { said: Said; typed: string }): Promise<void> {
    this.restore();     // the list can be used before the panel was: the others stay
    const open = this.tabs.find((t) => t.conversation?.file === file);
    if (open) { this.show(open); return this.showSaid(open, at); }
    const o = this.store.read(file);
    if (!o) return;
    const tab = this.active.empty && !this.active.busy ? this.active : this.addTab();
    tab.take(o);
    this.show(tab);
    this.rejoin(tab);
    await this.showSaid(tab, at);
  }

  // An open chat holds notices its record has not: the message is known by
  // its text, the nearest to its place in the record.
  private async showSaid(tab: Tab, at?: { said: Said; typed: string }): Promise<void> {
    if (!at) return;
    const same = tab.transcript.flatMap((e, i) => (e.kind === at.said.kind && e.text.normalize("NFC") === at.said.text ? [i] : []));
    const i = same.sort((a, b) => Math.abs(a - at.said.at) - Math.abs(b - at.said.at))[0];
    await this.render();
    if (i !== undefined && tab === this.active) await this.view?.webview.postMessage({ type: "find", tab: tab.id, at: i, words: wordsOf(at.typed) });
  }

  async rename(title: string, tab = this.active): Promise<void> {
    tab.rename(title);
    this.note(tab);
    if (tab === this.active) this.showTitle(tab.title);
    await this.render();
  }

  get title(): string { return this.active.title; }

  // From the editor: a file or a selection, into the chat box (not sent).
  addReference(text: string): void {
    void this.view?.webview.postMessage({ type: "insert", text });
    this.view?.show?.(true);
  }

  // The conversation's name, beside the panel's own (as Claude Code shows it).
  private showTitle(title: string): void {
    if (this.view) this.view.description = title;
  }

  // The key lives in memory only, so after a window reload the menu would
  // know no school model until the first message. Fetch it as the panel
  // opens; a failure (the key server or its proxy briefly down) is tried
  // again every 30 s for 10 minutes, so the school models come back alone.
  private async warmKey(attempt = 0): Promise<void> {
    if (this.creds.known() || !(await this.creds.signedIn())) return;
    try {
      await this.creds.currentKey();
    } catch {
      if (attempt >= KEY_RETRIES) return;
      clearTimeout(this.keyTimer);
      this.keyTimer = setTimeout(() => void this.warmKey(attempt + 1), KEY_RETRY_MS);
      this.keyTimer.unref?.();
      return;
    }
    await this.render();
  }

  // A person's picture (the variant's address). Never fails the panel: none,
  // their initials.
  private async fetchPicture(who: string): Promise<string | undefined> {
    if (!this.school.avatar) return undefined;
    try {
      const r = await fetch(this.school.avatar.replace(/\$\{user\}/g, encodeURIComponent(loginOf(who, this.etc))));
      return r.status === 200 ? avatarData(r.headers.get("content-type") ?? "", Buffer.from(await r.arrayBuffer())) : undefined;
    } catch { return undefined; }   // offline: no avatar
  }

  // A colleague's picture, asked once per window; "" until it is there: the panel draws initials.
  private readonly pictures = new Map<string, string>();
  private facesIn(tab: Tab): Record<string, string> {
    const who = new Set([this.me.username, tab.reading?.owner, tab.asked?.by, ...tab.theirWaiting.map((w) => w.by), ...tab.transcript.map((e) => (e.kind === "user" ? e.by : ""))]);
    return Object.fromEntries([...who].filter((w): w is string => Boolean(w)).map((w) => [w, this.pictureOf(w)]));
  }
  private pictureOf(who: string): string {
    const known = this.pictures.get(who);
    if (known !== undefined) return known;
    this.pictures.set(who, "");
    void this.fetchPicture(who).then((p) => { if (p) { this.pictures.set(who, p); void this.render(); } });
    return "";
  }

  // The budget meter, read from the key server. Never fails the panel.
  async refreshCredits(): Promise<void> {
    this.credits = await this.creds.credits();
    this.meter(this.credits);
    await this.render();
  }

  private async onPanel(m: FromPanel): Promise<void> {
    const tab = this.active;
    if (tab.reading && !WHILE_READING.has(m.type)) return;
    if (tab.lock && NOT_LOCKED.has(m.type)) return;   // the panel does not offer them either
    switch (m.type) {
      case "send": return this.send(tab, m.text, m.images ?? []);
      case "tab": case "closeTab": case "rename": return this.onStrip(m);
      case "openFile": return openFile(m, this.active.folder);
      case "folder": return this.pickFolder();
      case "permissions": return this.setPermissions(tab, m);
      case "share": return this.share(tab);
      case "openShared": return this.openShared(m.file);
      case "continueShared": return this.continueShared(tab);
      case "joinShared": return this.joinShared(tab);
      case "ownDashboard": return this.ownDashboard(tab);
      case "dashboard": {
        // Only one that runs: the panel never names a file of its own.
        const d = this.running(tab).find((x) => x.file === m.file);
        return d && (m.stop ? this.dashboards.stop(d.file) : this.dashboard(tab, d));
      }
      case "undo": return tab.undo();
      case "diff": return this.diff(tab, m.i);
      case "preview": return this.preview(tab, m.id, m.i);
      case "runPending":
        if (!tab.busy && this.tabs.filter((x) => x.busy).length >= MAX_RUNNING) {
          tab.failed(t(this.lang, "tooManyRunning", { n: MAX_RUNNING }));
          return this.render();
        }
        return tab.runPending();
      case "pickShared": return this.pickShared(tab);
      case "bringJupyter": return this.bringJupyter();
      case "openConversation":
        // Only one the list offered: the page never names a file of its own.
        if (this.conversations().some((c) => c.file === m.file)) await this.open(m.file);
        return;
      case "ready": this.restore(); await this.render(); await this.warmKey(); return this.refreshCredits();
      case "compact": return this.compact(tab);
      case "clear": return this.clear(tab);
      case "pickAgent": await vscode.commands.executeCommand(`${this.school.prefix}.pickAgent`); return;
      case "choose": return this.choose(m.agent, m.model);
      case "signIn": return this.creds.signIn();
      case "signInCode": return this.creds.signInWithCode?.();
      case "newChat": return this.newChat();
      case "cancel": return tab.stop();
      case "sendWaiting": return m.id === undefined ? this.sendWaiting(tab) : tab.hurry(m.id);
      case "dropWaiting": tab.dropWaiting(m.id); return this.render();
      case "model": return this.choose("", m.model);
      case "permission":
        this.tabs.some((t) => t.answer(m.id, m.optionId));
        return this.render();
    }
  }

  // Compact: the agent's own /compact when it has one, else the tab's.
  private async compact(tab: Tab): Promise<void> {
    if (!(await this.stopFirst(tab, "compactStops", "stopAndCompact"))) return;
    if (tab.commands.includes("compact")) return tab.send("/compact");
    tab.compact();
    return this.render();
  }

  // Clear: a new conversation in the same tab.
  private async clear(tab: Tab): Promise<void> {
    if (!(await this.stopFirst(tab, "clearStops", "stopAndClear"))) return;
    tab.clear();
    this.show(tab);
  }

  private async sendWaiting(tab: Tab): Promise<void> {
    if (this.tabs.filter((x) => x.busy).length >= MAX_RUNNING) return;   // tried again later
    try { await tab.next(); } catch (e) { tab.failed((e as Error).message); await this.render(); }
  }

  private async send(tab: Tab, text: string, images: Pasted[]): Promise<void> {
    this.recentCache = undefined;
    if (!tab.busy && this.tabs.filter((x) => x.busy).length >= MAX_RUNNING) {
      tab.failed(t(this.lang, "tooManyRunning", { n: MAX_RUNNING }));
      return this.render();
    }
    const fresh = !tab.conversation;
    const had = this.hasDashboard(tab);
    await tab.send(text, images);
    if (fresh && tab.conversation) this.saveTabs();
    // Drawn by this answer: shown at once.
    if (!had && tab === this.active && this.hasDashboard(tab)) await this.ownDashboard(tab);
  }

  // The tab strip: show a tab, close it, rename it.
  private async onStrip(m: Extract<FromPanel, { type: "tab" | "closeTab" | "rename" }>): Promise<void> {
    const tab = this.tabs.find((x) => x.id === m.id);
    if (!tab) return;
    if (m.type === "tab") return this.show(tab);
    if (m.type === "closeTab") return this.closeTab(tab);
    return this.rename(m.title, tab);
  }

  // One menu: a school model (the school's agent on the school's credits)
  // or one of the student's own agents, such as Claude Code on their own
  // subscription. It changes the shown tab, whose next message starts the
  // agent chosen, handed the conversation so far; new tabs start with it.
  private async choose(agent: string, model?: string): Promise<void> {
    await vscode.workspace.getConfiguration(this.school.prefix).update("agent", agent, true);
    if (model) await this.ctx.globalState.update("bulkhours.model", model);
    this.active.choice = { agent, model: model ?? this.active.choice?.model };
    await this.render();
  }

  private agentChoices(key: Key | undefined): { id: string; label: string }[] {
    const extra = parseAgents(vscode.workspace.getConfiguration(this.school.prefix).get<unknown[]>("extraAgents") ?? []);
    return [...(key ? [{ id: "", label: key.agent.label }] : []), ...extra.map((a) => ({ id: a.id, label: a.label }))];
  }

  // The models that read images: the school's list, unless the student set
  // their own (bulkhours.imageModels), restricted to the models offered.
  vision(key: Key): string[] {
    const own = vscode.workspace.getConfiguration(this.school.prefix).get<unknown>("imageModels");
    const list = Array.isArray(own) && own.length ? own.filter((m): m is string => typeof m === "string") : key.modelVision;
    return key.models.filter((m) => list.includes(m));
  }

  model(key: Key | undefined, wanted = this.ctx.globalState.get<string>("bulkhours.model")): string {
    return chooseModel(wanted, key);
  }

  // The school's agent comes with the key; a student may pick one of their
  // own `bulkhours.extraAgents` instead.
  agent(key: Key | undefined, wanted?: string): AgentSpec {
    const cfg = vscode.workspace.getConfiguration(this.school.prefix);
    return chooseAgent(key, parseAgents(cfg.get<unknown[]>("extraAgents") ?? []), wanted ?? cfg.get<string>("agent") ?? "");
  }

  async mayStop(): Promise<boolean> {
    const yes = t(this.lang, "stopAndGoOn");
    return (await vscode.window.showWarningMessage(t(this.lang, "jobStops"), { modal: true }, yes)) === yes;
  }

  spent(): number | null { return this.credits?.spent ?? null; }

  askId(): number { return this.nextAsk++; }
  asksFirst(): boolean { return this.ctx.globalState.get<boolean>(ASKS_FIRST) === true; }

  // JupyterLab's notebook tools (lab/main.ts), and what they ask of a chat.
  notebooks?: Notebooks;
  async cell(chat: string, act: CellAct, dropped: Promise<unknown>): Promise<CellAnswer> {
    return this.tabs.find((t) => t.toolsId === chat)?.cell(act, dropped) ?? { ok: false, why: "this chat is not open in JupyterLab" };
  }

  // On Linux only: a hub's window comes and goes, its server stays. The secret
  // is the editor's: no command of the assistant's can read it.
  private kept: Promise<Keep | undefined> | undefined;
  keep(): Promise<Keep | undefined> {
    return this.kept ??= (async () => {
      const program = join(this.ctx.extensionPath, "dist", "keeper.cjs"), { secrets } = this.ctx;
      if (process.platform !== "linux" || !secrets || !existsSync(program)) return undefined;
      let token = await secrets.get(KEEPER);
      if (!token) await secrets.store(KEEPER, token = randomBytes(32).toString("hex"));
      return { command: process.execPath, args: [program], dir: join(this.stateDir, "kept"), token };
    })().catch((e) => { this.log.append(`the assistant stops with this window: ${(e as Error).message}\n`); return undefined; });
  }

  // Each session's status for monitoring pages, in its run directory: written
  // when a turn starts or ends (state, title, questions change) and each
  // minute while it works - not at every tool. Never fails the panel, never
  // holds a key (ADR-0223 point 8).
  private readonly said = new Map<number, string>();
  private note(tab: Tab, force = false): void {
    try {
      const st = tab.status(this.creds.known());
      if (!st) return;
      const sig = JSON.stringify([st.name, st.title, st.state, st.questions, st.agent, st.model]);
      if (!force && this.said.get(tab.id) === sig) return;
      this.said.set(tab.id, sig);
      this.store.writeStatus(st.name, st);
    } catch (e) {
      this.log.append(`session status not written: ${(e as Error).message}\n`);
    }
  }

  boardMoved(from: string, to: string): void {
    this.dashboardsCache = this.boardCache = undefined;
    movePage(from, to, this.lang, this.sharing);
  }
  // Its dashboard's versions: by the chat's name, which it keeps when renamed.
  private versionsOf(tab: Tab): Versions | undefined {
    const dir = tab.name && !tab.reading ? tab.pageDir(this.theirsIn(tab)) : "";
    return dir ? new Versions(join(this.stateDir, "versions", `${tab.name}.git`), dir) : undefined;
  }
  boardChanged(tab: Tab, by: string, why: string): void {
    const file = join(tab.pageDir(this.theirsIn(tab)), DASHBOARD);
    this.versionsOf(tab)?.keep(by, why).then(() => versionKept(file), (e: Error) => this.log.append(`dashboard version not kept: ${e.message}\n`));
  }
  private pageHistory(file: string): PageHistory | undefined {
    const tab = this.tabOf(file), versions = tab && this.versionsOf(tab), me = this.me.username;
    if (!tab || !versions) return undefined;
    const when = (at: number) => new Date(at).toLocaleString(this.lang, { dateStyle: "medium", timeStyle: "short" });
    return {
      // One changed outside a chat's answer counts too.
      list: async () => { if (!tab.busy) await versions.keep(me, ""); return versions.list(); },
      page: (id) => versions.page(id),
      said: (v) => [when(v.at), v.by, v.why].filter(Boolean).join(" · "),
      // A colleague's is theirs to take back; not under an assistant at work.
      ...(tab.shared || tab.busy ? {} : { use: async (v) => { await versions.use(v.id, me, t(this.lang, "pageBack", { when: when(v.at) })); this.follow(); } }),
    };
  }
  changed(tab: Tab): void {
    this.note(tab);
    if (tab === this.active) { if (tab.title !== this.title || this.view?.description !== tab.title) this.showTitle(tab.title); void this.render(); }
    else if (this.stripOf() !== this.strip) void this.render();
  }

  turnTick(): void {
    this.tabs.filter((x) => x.busy).forEach((x) => this.note(x, true));
    void this.refreshCredits();
  }

  turnEnded(): void {
    this.sharedCache = undefined;        // a shared chat gave an answer: its readers get it
    this.follow();
    void this.refreshCredits();
    clearTimeout(this.spendTimer);
    this.spendTimer = setTimeout(() => void this.refreshCredits(), SPEND_LANDS_MS);
    this.spendTimer.unref?.();
  }

  // During a turn, Compact, Clear and closing the tab would end it: the
  // student says so first, then the turn is stopped and has ended before
  // they act.
  private async stopFirst(tab: Tab, question: MessageKey, yes: MessageKey): Promise<boolean> {
    if (!tab.busy) return !tab.computing || this.mayStop();
    const answer = await vscode.window.showWarningMessage(t(this.lang, question), { modal: true }, t(this.lang, yes));
    if (answer !== t(this.lang, yes)) return false;
    await tab.stop();
    for (let i = 0; i < 300 && tab.busy; i++) await new Promise((r) => setTimeout(r, 100));
    return !tab.busy;
  }

  // « Redémarrer l'assistant »: new agent processes (each conversation is
  // resumed, or handed over, at its next message) and a fresh panel page.
  // Only this extension restarts: VS Code's restartExtensionHost would restart
  // every extension of the window (owner, 2026-11-10).
  async restart(): Promise<void> {
    if (this.tabs.some((t) => t.computing) && !(await this.mayStop())) return;
    this.tabs.forEach((t) => t.restart());
    if (this.view) {
      const media = vscode.Uri.joinPath(this.ctx.extensionUri, "media");
      this.view.webview.html = panelHtml(this.view.webview, media, this.school, this.lang);
    }
    void this.render();
  }

  private fail(e: unknown): void {
    this.active.failed(sayError(this.lang, e));
    void this.render();
  }

  private stripOf(): string {
    return JSON.stringify(this.tabs.map((x) => ({ id: x.id, title: x.title, name: x.name, busy: x.busy, asking: x.asking.length > 0,
      named: !x.reading })));
  }

  // An empty tab presents the recent conversations (owner, 2026-11-12: "how
  // come you dont present my chats?"), as Claude Code's panel does. Reading
  // every record is not free: done for an empty tab only, at most every 30 s.
  private recentCache: { at: number; list: Summary[] } | undefined;
  private recent(): { file: string; title: string; updated: number; questions: number; folder: string }[] {
    if (!this.recentCache || Date.now() - this.recentCache.at > 30_000) this.recentCache = { at: Date.now(), list: this.conversations() };
    return this.recentCache.list.slice(0, RECENT).map(({ file, title, updated, questions, cwd }) => ({ file, title, updated, questions, folder: folderShown(cwd)?.name ?? "" }));
  }

  // The shown session's pages (its renders folder), read at most every two
  // seconds: the panel is redrawn at every chunk of an answer.
  private rendersCache: { tab: number; at: number; list: Page[] } | undefined;
  private rendersOf(tab: Tab, fresh = false): Page[] {
    if (!tab.name) return [];
    const c = this.rendersCache;
    if (!fresh && c && c.tab === tab.id && Date.now() - c.at < 2000) return c.list;
    const list = this.store.renders(tab.name);
    this.rendersCache = { tab: tab.id, at: Date.now(), list };
    return list;
  }

  private async render(): Promise<void> {
    const key = this.creds.known();
    const tab = this.active;
    this.strip = this.stripOf();
    tellPages(this.sharing);
    await this.view?.webview.postMessage({
      type: "state", transcript: withoutAsked(tab), busy: tab.busy, starting: tab.starting,
      signedIn: await this.creds.signedIn(), interactive: this.creds.interactive, canPasteCode: Boolean(this.creds.signInWithCode), model: tab.model(key), models: key?.models ?? [],
      agent: key ? safeLabel(() => tab.agentSpec(key).label) : "",
      modelLabels: key?.modelLabels ?? {}, modelPrices: key?.modelPrices ?? {}, modelVision: key ? this.vision(key) : [],
      currency: key?.currency ?? "USD",
      agents: safeList(() => this.agentChoices(key)), agentId: key ? safeLabel(() => (tab.agentSpec(key) === key.agent ? "" : tab.agentSpec(key).id)) : "",
      credits: this.credits ?? null, usage: tab.usage, commands: tab.commands,
      activity: tab.busy ? tab.activity : null, asks: tab.asking,
      tabs: JSON.parse(this.strip), tab: tab.id,
      folder: tab.lock ? { name: tab.lock.folder === tab.lock.page ? "" : basename(tab.lock.folder), path: tab.lock.folder, fixed: true } : folderShown(tab.folder), python: this.pythons.get(tab.folder ?? "") ?? "",
      changes: { files: tab.changes.changed.map((c) => ({ name: basename(c.path), path: c.path })), undone: tab.changes.undone, commands: tab.changes.commands },
      permissions: { ...tab.permissions, grants: tab.permissions.grants.map((g) => ({ of: g.of,
        name: g.kind === "command" ? g.of : basename(g.of) + (g.kind === "folder" ? "/" : "") })) },
      running: this.running(tab).map(({ name, file }) => ({ name, file, state: this.dashboards.state(file) })),
      recent: tab.empty ? this.recent() : [],
      jupyter: tab.empty ? this.jupyterLeft() : 0,
      canShareChat: this.sharedNow().groups.length > 0 && Boolean(tab.conversation) && !tab.shared,
      sharedWith: this.chatSharedWith(tab), reading: tab.reading ? { owner: tab.reading.owner, ended: tab.reading.ended, mayWrite: tab.reading.mayWrite, several: tab.reading.several } : null,
      me: this.me.username, faces: this.facesIn(tab), asked: tab.asked ?? (tab.elsewhere ? { by: this.me.username, entries: [] } : null), theirs: Boolean(this.theirsIn(tab)),
      shared: this.sharedNow().shares.filter((s) => !s.mine && s !== this.theirsIn(tab)).map(({ name, owner, file }) => ({ name, owner, file, avatar: this.pictureOf(owner) })),
      hasDashboard: this.boardShown(tab),
      pending: Boolean(tab.pending) && !tab.busy,
      waiting: tab.waiting.map((w) => ({ id: w.id, text: w.text, at: w.at, images: w.images.length })), theirWaiting: tab.theirWaiting, held: tab.held && !tab.busy,
    });
  }
}

// A question under way in another window is told by its turn, with its answer.
function withoutAsked(tab: Tab): Tab["transcript"] {
  const last = tab.transcript.at(-1), first = tab.asked?.entries[0];
  return last?.kind === "user" && first?.kind === "user" && last.at && last.at === first.at ? tab.transcript.slice(0, -1) : tab.transcript;
}

// From the chat: a path the agent wrote, opened in the editor at its lines.
// Relative paths are the working folder's; a file that does not exist opens nothing.
async function openFile(ref: FileRef, folder = homedir()): Promise<void> {
  const full = isAbsolute(ref.path) ? ref.path : join(folder, ref.path);
  if (!existsSync(full)) {
    void vscode.window.showInformationMessage(`${ref.path}: not found in ${folder}`);
    return;
  }
  const uri = vscode.Uri.file(full);
  if (!ref.line || full.endsWith(".ipynb")) {
    await vscode.commands.executeCommand("vscode.open", uri);
    return;
  }
  const start = new vscode.Position(ref.line - 1, 0);
  const end = new vscode.Position((ref.endLine ?? ref.line) - 1, 0);
  await vscode.window.showTextDocument(uri, { selection: new vscode.Range(start, end), preview: false });
}


function canWorkIn(path: string): boolean {
  try { accessSync(path, constants.R_OK | constants.W_OK | constants.X_OK); return isFolder(path); } catch { return false; }
}

// The folder of the file in front, a notebook too.
function folderOfOpenFile(): string | undefined {
  const uri = (vscode.window.tabGroups?.activeTabGroup.activeTab?.input as { uri?: vscode.Uri } | undefined)?.uri;
  return uri?.scheme === "file" ? dirname(uri.fsPath) : undefined;
}

function openedFolder(): string | undefined { return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath; }

function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

// What the panel shows; a home is said as no folder chosen.
function folderShown(path: string | undefined): { name: string; path: string } | null {
  return path ? { name: tooWide(path, homedir()) ? "" : basename(path), path } : null;
}

function safeList<T>(f: () => T[]): T[] {
  try { return f(); } catch { return []; }
}

function safeLabel(f: () => string): string {
  try { return f(); } catch (e) { return `(${(e as Error).message})`; }
}

// The panel's own words, sent once in the page as data (never as script).
const PANEL_WORDS: MessageKey[] = ["signIn", "emptyChat", "placeholder", "send", "stop", "model", "thinking", "output", "noChange", "startingAgent",
  "compact", "compactHint", "clear", "clearHint", "thinkingVerb", "servedInstead", "budgetTitle", "contextTitle", "removeImage",
  "suggestGraphs", "suggestExplain", "suggestBuild", "suggestFaster", "schoolModels", "yourAgents", "mic", "micWindows", "micMac", "seesImages", "lastActivity", "thisTurn",
  "newTab", "closeTab", "renameHint", "renameTab", "openInEditor", "recentTitle", "bringJupyter", "questionsCount", "pasteCode", "readOnly", "folderMove", "permShortAsk", "permShortRead", "runPending", "pendingHint",
  "folderTitle", "folderChoose", "folderFixed", "folderNone", "folderNoneHint", "dashboardOpen", "dashboardStop", "dashboardOwn", "dashboardOwnHint", "dashboardTheirHint", "shareChat", "sharedTitle", "shareWithHint", "sharedChat", "readingOf", "readingEnded", "readingCopy", "readingHint", "readingMayWrite", "join", "joinedInHint", "isAsking", "waitTurn", "sendLater", "waitingSend", "waitingDrop", "waitingHurry", "waitingImages",
  "permInside", "permFree", "permAsk", "permRead", "permOutside", "permOthers", "toBottom", "permAskOut", "permRefuse", "permAlways", "permNone", "permDrop", "permAdd", "permFixed",
  "python", "changedTitle", "changedOpen", "undo", "redo", "undoHint", "redoHint", "undoCommands", "needsAccess", "newFile", "seeInEditor", "moreRows"];

function panelHtml(webview: vscode.Webview, media: vscode.Uri, school: School, lang: Lang): string {
  const css = webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.css"));
  const js = webview.asWebviewUri(vscode.Uri.joinPath(media, "chat.js"));
  const peopleCss = webview.asWebviewUri(vscode.Uri.joinPath(media, "people.css"));
  const peopleJs = webview.asWebviewUri(vscode.Uri.joinPath(media, "people.js"));
  const md = webview.asWebviewUri(vscode.Uri.joinPath(media, "markdown.js"));
  const nonce = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  // Raw: the panel fills in its own placeholders ({ago}, {cost}).
  const words: Record<string, string> = Object.fromEntries(PANEL_WORDS.map((k) => [k, MESSAGES[lang][k]]));
  words.signInPrompt = t(lang, "signInPrompt", { school: school.name });
  words.platformOnly = t(lang, "platformOnly");
  words.accent = school.accent;
  words.title = school.title;
  const data = JSON.stringify(words).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src data:; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${css}"><link rel="stylesheet" href="${peopleCss}"></head>
<body>
<nav id="tabs" role="tablist" aria-label="${words.sharedChat}" hidden></nav>
<div id="folder" role="toolbar" aria-label="${words.folderTitle.replace(/"/g, "&quot;")}" hidden></div>
<div id="permissions" hidden></div>
<div id="log" role="log" aria-live="polite"></div>
<button type="button" id="down" hidden title="${words.toBottom.replace(/"/g, "&quot;")}" aria-label="${words.toBottom.replace(/"/g, "&quot;")}"></button>
<div id="changes" hidden></div>
<script type="application/json" id="words">${data}</script>
<form id="ask" hidden><div id="budgetline" hidden><span class="fill"></span></div>
<div id="thumbs" hidden></div><textarea id="input" rows="1"></textarea>
<div class="tools"><select id="model" class="pill"></select>
<span class="spacer"></span><button type="button" id="mic" class="icon" hidden></button><button type="submit" id="later" class="icon" hidden></button><button type="submit" id="go"></button></div></form>
<div id="meters" class="meters" hidden><span id="budget" class="m" hidden><svg class="ring" viewBox="0 0 16 16" aria-hidden="true"><circle class="track" cx="8" cy="8" r="6"/><circle class="used" cx="8" cy="8" r="6"/></svg><span class="txt"></span></span>
<span id="context" class="m"><svg class="ring" viewBox="0 0 16 16" aria-hidden="true" hidden><circle class="track" cx="8" cy="8" r="6"/><circle class="used" cx="8" cy="8" r="6"/></svg><span class="txt"></span></span>
<span class="spacer"></span><button type="button" id="compact" class="link"></button><button type="button" id="clear" class="link"></button></div>
<script nonce="${nonce}" src="${md}"></script><script nonce="${nonce}" src="${peopleJs}"></script><script nonce="${nonce}" src="${js}"></script></body></html>`;
}
