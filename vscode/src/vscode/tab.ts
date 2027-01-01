// One conversation of the panel: its agent session, its messages, its record
// (ADR-0223). Each tab runs on its own, so a long job keeps going in one tab
// while the student asks something in another (owner, 2026-11-12).
import { servedBy } from "../core/servedBy.ts";
import * as vscode from "vscode";
import type { ContentBlock, RequestPermissionOutcome, RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk";
import { AgentSession, type Host } from "../core/acpSession.ts";
import { Calls } from "../core/calls.ts";
import type { Going } from "../core/keeper.ts";
import type { CellAct, CellAnswer, Notebooks } from "../core/notebooks.ts";
import { KeptSession, type Keep } from "../core/keptSession.ts";
import { agentHome, launchFor, locked, type Lock, type AgentSpec } from "../core/agents.ts";
import { defaults, filesOf, inside, judge, judgeNotebook, openTo, realPlace, type Action, type Grant, type Permissions, type Rules, tooWide, type Verdict } from "../core/workingFolder.ts";
import { Changes } from "../core/changes.ts";
import { hunksOf, proposed, textNow, type Proposed } from "../core/proposal.ts";
import { hasOwn, pageOf, renamedBoard } from "../core/dashboards.ts";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { MESSAGES, Said, t, type Lang, type MessageKey } from "../core/i18n.ts";
import type { Key } from "../core/keys.ts";
import { addNotice, addUserPrompt, answered, applyUpdate, runningTool, type Transcript } from "../core/transcript.ts";
import { condensed, slug, type Conversation, type ConversationStore, type Line, type Opened, type Status } from "../core/conversationStore.ts";
import { claim, finish, givePage, LIVE_MS, PROPOSED, sayWaiting, soFar, takeIn, takePage, unheard, type Waiting } from "../core/together.ts";
import { DRAWING, type Me, type Share } from "../core/sharing.ts";
import type { KeySource } from "./credentials.ts";
import { putFile, readTextFile, unsaved, writeTextFile } from "./editorHost.ts";

export type Pasted = { mimeType: string; data: string };
// `changes`: what an edit would do, file by file, read before it is allowed.
export type Ask = { id: number; title: string; code?: string; changes?: ({ path: string; isNew: boolean; whole: boolean } & ReturnType<typeof hunksOf>)[]; why: string; options: { id: string; name: string; kind: string }[] };

// What a tab takes from the panel that holds it: the student's choices and
// credentials are the panel's, shared by every tab.
type Waited = { id: number; text: string; images: Pasted[]; at: number };

export interface TabHost {
  readonly ctx: vscode.ExtensionContext;
  readonly creds: KeySource;
  readonly log: vscode.OutputChannel;
  readonly lang: Lang;
  readonly store: ConversationStore;
  readonly schoolId: string;
  readonly stateDir: string;
  // The variant's title (BulkHours IPSA, MaQI), for the agent's persona.
  readonly brand: string;
  readonly idleMs: number;
  // The working folder chosen for this window (core/workingFolder.ts).
  workingFolder(): string | undefined;
  // The Python a folder's code runs with (python.ts).
  python(folder: string): Promise<string>;
  // The agent and model a tab asks for, or the panel's choice for a tab
  // that has asked for none yet.
  agent(key: Key | undefined, wanted?: string): AgentSpec;
  model(key: Key | undefined, wanted?: string): string;
  vision(key: Key): string[];
  spent(): number | null;
  // The shared chat this conversation is one side of, while it may write there.
  together(tab: Tab): Share | undefined;
  readonly me: Me;
  readonly etc: string;
  // The folder a colleague's shared chat works in, when it is open to this person.
  sharedFolder(file: string): string | undefined;
  // Asked before a running computation is stopped with its agent.
  mayStop(): Promise<boolean>;
  askId(): number;
  // Whether the person last chose to see each edit before it is made.
  asksFirst(): boolean;
  // How an assistant outlives this window, where it can (core/keeper.ts).
  keep(): Promise<Keep | undefined>;
  // JupyterLab's notebook tools, where the chat runs in it.
  readonly notebooks?: Notebooks;
  // Something the panel shows changed in this tab.
  changed(tab: Tab): void;
  boardMoved(from: string, to: string): void;
  // Its dashboard may have changed: by whom, for which question.
  boardChanged(tab: Tab, by: string, why: string): void;
  // A turn is running (each minute) or has ended: the budget is read again.
  turnTick(): void;
  turnEnded(): void;
}

// The dashboard every conversation begins from.
export const starterOf = (ctx: vscode.ExtensionContext): string => join(ctx.extensionPath, "media", "dashboard");

// What may go into a prompt from a paste: pictures, nothing else.
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
// How much of an earlier conversation a new agent is handed.
const PRIME_CHARS = 12_000;

// The panel's own "Always allow", added to the agent's choices.
const ALWAYS = "gateka-always";

let tabs = 0;

export class Tab {
  readonly id = ++tabs;
  title = "";
  // A request written in the record and never run (a conversation another
  // tool prepared): Start runs it as it is.
  pending = "";
  // Asked while an answer was being written, here or by a colleague: each goes
  // when its turn comes. `held`: the last answer was stopped or failed, so
  // they wait for the person to say.
  waiting: Waited[] = [];
  theirWaiting: Waiting[] = [];   // the same, of the others in this chat
  held = false;
  private hurried = false;   // stopped to let a waiting message go
  // Someone else's conversation, only read here: whose, and its shared file.
  reading: { owner: string; file: string; stamp: string; ended: boolean; mayWrite: boolean; several: boolean } | undefined;
  // A chat several write in: its last turn here and who asked, the shared
  // file it follows when it is someone else's, and who is asking now.
  turn = 0;
  lastBy = "";
  shared = "";
  asked: { by: string; entries: Transcript } | undefined;
  // It was one side of a shared chat at the last look.
  wasTogether = false;
  // The session's name (conversationStore): the key of its run directory
  // and of its status for monitoring pages. Empty until its first question.
  name = "";
  transcript: Transcript = [];
  busy = false;
  starting = false;
  usage: { used: number; size: number } | null = null;
  // Slash commands the agent announced (ACP available_commands_update).
  // "/compact" is sent only to an agent that offers it: dsh does not, and
  // took it for a question (owner, 2026-11-10).
  commands: string[] = [];
  // The turn in progress: when it began, the agent's last sign of life, the
  // tool it is running, and the spend when it began (owner, 2026-11-10: an
  // hour of sub-agents showed only "is thinking", and cost $26).
  activity: { since: number; last: number; tool: string; spentAtStart: number | null } | null = null;
  // The record of this conversation (ADR-0223).
  conversation: Conversation | undefined;
  // This conversation's agent and model, fixed when its agent starts or its
  // record is reopened: choosing in the menu changes the shown tab only.
  choice: { agent: string; model?: string } | undefined;
  // The folder this conversation works in: its own, whatever the others use
  // (owner, 2026-12-23).
  private ownFolder: string | undefined;
  // What each tool call of the session does: a permission request names only
  // the call's id (dsh, measured 2026-12-23).
  private readonly calls = new Calls();
  // What the person allows in this conversation, until it is closed.
  permissions: Permissions;
  // What its edits changed, to see and to take back.
  changes = new Changes();
  // Which files an allowed call is writing.
  private readonly writing = new Map<string, string[]>();
  // What the person took back, told to the agent with the next request.
  private tookBack = "";
  // The platform's own agent: its word on a command's sandbox is taken.
  private trusted = false;
  private session: AgentSession | KeptSession | undefined;
  private launchKey = "";
  // Stop pressed while the agent was still starting: honoured once it is up.
  private stopAsked = false;
  // Whether the next prompt must hand the conversation so far to an agent
  // that was not part of it.
  private prime = false;
  // A conversation whose agent was paused: resumed at the next message if the
  // same agent and model are still chosen.
  private launchEnv: Record<string, string> = {};
  private paused: { sessionId: string; launchKey: string } | undefined;
  private readonly asks = new Map<number, { ask: Ask; grant?: Grant; allow?: string; edits?: Proposed[]; resolve: (o: RequestPermissionOutcome) => void }>();
  private activityTimer: ReturnType<typeof setInterval> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly host: TabHost;

  constructor(host: TabHost) { this.host = host; this.ownFolder = host.workingFolder(); this.permissions = this.startingRules(); }

  // Nothing said in it yet: a new chat may reuse it.
  get empty(): boolean { return !this.transcript.length && !this.conversation && !this.title; }

  // A computation the agent left running: it dies with the agent.
  get computing(): boolean { return this.session?.working ?? false; }

  get asking(): Ask[] { return [...this.asks.values()].map((a) => a.ask); }

  get folder(): string | undefined { return this.lock?.folder ?? this.ownFolder ?? this.host.workingFolder(); }

  // In a colleague's chat, the assistant opens that chat's folder and dashboard
  // and nothing else, and the person cannot choose otherwise (owner, 2026-12-23).
  private lockOf: { file: string; lock: Lock } | undefined;
  get lock(): Lock | undefined {
    if (!this.shared || this.reading) return undefined;
    if (this.lockOf?.file !== this.shared) {
      const page = this.host.store.pagesDir(this.shared);
      this.lockOf = { file: this.shared, lock: { page, folder: this.host.sharedFolder(this.shared) ?? page, own: this.host.store.lockedDir(this.shared) } };
    }
    return this.lockOf.lock;
  }

  // Becomes the conversation the record holds: its messages, and its agent
  // session resumed at the next message (or handed over).
  take(o: Opened): void {
    this.forget();
    this.reading = undefined;
    this.transcript = o.transcript;
    this.conversation = o.conversation;
    this.follows(o);
    this.asked = undefined;
    this.wasTogether = o.shared !== "";
    this.paused = { sessionId: o.header.session, launchKey: `${o.header.agent}|${o.header.model}` };
    this.prime = o.transcript.length > 0;
    this.ownFolder = o.header.cwd || undefined;
    this.permissions = this.startingRules();
    this.grantBoard();
    this.changes = new Changes();
    this.tookBack = "";
    this.title = o.title;
    this.name = o.name || this.host.store.name(o.conversation.file);
    const last = o.transcript[o.transcript.length - 1];
    this.pending = o.pending && !o.started && last?.kind === "user" ? last.text : "";
    this.choice = { agent: o.header.agent, model: o.header.model };
    this.waiting = this.waitingLeft(o.conversation.file);
  }

  // Shows a conversation a colleague shares: nothing is sent from it.
  look(o: Opened, s: Share, stamp: string, mayWrite: boolean): void {
    this.transcript = o.transcript;
    this.title = s.name;
    this.reading = { owner: s.owner, file: s.file, stamp, ended: false, mayWrite, several: s.writers.length > 0 };
  }

  private follows(o: Opened): void { this.turn = o.turn; this.lastBy = o.by; this.shared = o.shared; this.board = o.board; this.titles = o.titles; }

  // No longer one side of a shared chat: said, and this record goes on alone.
  leaveShared(): void {
    if (this.shared) this.conversation?.append([{ t: "shared", file: this.shared = "" }]);
    this.transcript = addNotice(this.transcript, t(this.host.lang, "togetherEnded"));
  }

  // What the others said meanwhile, written in this record and shown.
  catchUp(s: Share): boolean {
    if (this.busy || !this.conversation || !takeIn(s, this.conversation, this.turn, this.host.etc)) return false;
    const o = this.host.store.read(this.conversation.file)!;
    this.follows(o);
    this.transcript = o.transcript;
    return true;
  }

  // Where this side keeps the chat's one dashboard: where it was when the chat
  // moved or the person said, else in its folder, or apart for who only reads it.
  private board = "";
  pageDir(s?: Share): string {
    if (this.lock) return this.lock.page;
    if (this.board && !this.reading) return this.board;
    if (this.folder && this.name && !tooWide(this.folder, homedir()) && !this.reading) return dirname(pageOf(this.folder, this.name));
    return s && !s.mine ? this.host.store.pagesDir(s.file) : "";
  }

  // Its folder goes by the chat's name, once nobody works in it.
  private titles: string[] = [];
  private nameBoard(): void {
    const title = this.titles.at(-1), dir = this.lock || this.reading || !title ? "" : this.pageDir();
    const to = dir && this.folder && inside(dir, this.folder) && renamedBoard(dir, [this.name, ...this.titles.map(slug)], slug(title!));
    if (!to) return;
    this.useDashboard(to);
    this.host.boardMoved(join(dir, "dashboard.html"), join(to, "dashboard.html"));
  }

  // The others' last version of it; said when it changed under this person.
  catchUpPage(s: Share): boolean {
    const dir = this.busy ? "" : this.pageDir(s), by = dir && takePage(s, dir, this.host.etc);
    if (by && !this.reading) this.transcript = addNotice(this.transcript, t(this.host.lang, "dashboardChanged", { who: by }));
    if (by) this.host.boardChanged(this, by, "");
    return Boolean(by);
  }

  // Another working folder. An agent session cannot move: the next message
  // starts one there, handed the conversation.
  hasDashboard(): boolean {
    const dir = this.reading ? "" : this.pageDir();
    return dir !== "" && hasOwn(dir, starterOf(this.host.ctx));
  }

  // One the person has already becomes this chat's: its assistant may edit it.
  useDashboard(dir: string): void {
    if (this.lock) return;
    this.board = dir;
    this.conversation?.dashboardAt(dir);
    this.grantBoard();
  }
  private grantBoard(): void {
    if (this.lock) return;
    if (this.board && !tooWide(this.board, homedir()) && !(this.folder && inside(this.board, this.folder))) this.permissions.grants.push({ kind: "folder", of: realPlace(this.board) });
  }

  move(folder: string): void {
    if (this.lock || folder === this.folder) return;
    if (!this.board && this.hasDashboard()) this.useDashboard(this.pageDir());
    this.forget();
    this.ownFolder = folder;
    if (!this.conversation) return;
    this.conversation.moved(folder);
    this.prime = this.transcript.length > 0;
    this.usage = null;
    this.transcript = addNotice(this.transcript, t(this.host.lang, "folderChanged", { path: folder }));
  }

  agentSpec(key: Key | undefined): AgentSpec { return this.lock && key ? key.agent : this.host.agent(key, this.choice?.agent); }

  // Who answers, as it is written with the question: the school's model, or
  // the person's own agent by its name.
  private answering(): string {
    const key = this.host.creds.known();
    try { const a = this.agentSpec(key); return key && a !== key.agent ? a.label : this.model(key); } catch { return ""; }
  }

  model(key: Key | undefined): string { return this.host.model(key, this.choice?.model); }

  // Clear: a new conversation in this tab (the old one stays in the history).
  clear(): void {
    this.waiting = [];
    this.tellWaiting();
    this.forget();
    this.reading = undefined;
    this.asked = undefined;
    this.turn = 0;
    this.lastBy = this.shared = this.board = "";
    this.titles = [];
    this.wasTogether = false;
    this.conversation = undefined;
    this.prime = false;
    this.title = "";
    this.name = "";
    this.pending = "";
    this.waiting = this.theirWaiting = [];
    this.held = false;
    this.transcript = [];
    this.usage = null;
    this.choice = undefined;
    this.permissions = this.startingRules();
    this.changes = new Changes();
    this.tookBack = "";
  }

  // Asked to see each edit first, the person is asked in their next chats too.
  private startingRules(): Permissions { return { ...defaults(), inside: this.host.asksFirst() ? "ask" : "free" }; }

  // Its name, claimed now if it has not spoken yet.
  claimName(): string { return (this.name ||= this.host.store.reserve(basename(this.folder ?? "chat"))); }

  rename(title: string): void {
    if (this.reading || !title.trim()) return;
    // Nothing said yet, no record: it takes the name when it starts.
    if (this.conversation) this.name = this.host.store.rename(this.conversation.file, title);
    this.title = title.trim();
    this.titles.push(this.title);
    if (!this.busy && !this.elsewhere && this.conversation) this.nameBoard();
  }

  // What a monitoring page reads of this session (its run directory's
  // session.json), or nothing before its first question.
  status(key: Key | undefined): Status | undefined {
    if (!this.name || !this.conversation) return undefined;
    const a = this.activity;
    return { name: this.name, title: this.title, cwd: this.folder ?? "",
      agent: this.choice?.agent ?? "", model: this.choice?.model ?? this.model(key),
      state: this.asks.size ? "waiting" : this.busy ? "working" : "idle",
      since: a?.since ?? null, last: a?.last ?? null, tool: a?.tool ?? "",
      questions: this.transcript.filter((e) => e.kind === "user").length, updated: Date.now(), record: this.conversation.file };
  }

  async stop(): Promise<void> {
    if (!this.busy) return;
    this.stopAsked = true;
    this.host.notebooks?.stop(this.toolsId);
    await this.session?.cancel();
  }

  // Start: the request the record already holds is run, not asked again.
  async runPending(): Promise<void> {
    if (this.pending) await this.send(this.pending, [], true);
  }

  // The first message waiting, if nobody is being answered.
  async next(): Promise<void> {
    if (this.busy || this.elsewhere || this.reading || this.asked || !this.waiting.length) return;
    const [w] = this.waiting.splice(0, 1);
    this.tellWaiting();
    await this.send(w.text, w.images, false, w.id);
  }

  // This one now: the answer under way is stopped for it.
  async hurry(id: number): Promise<void> {
    const w = this.waiting.find((x) => x.id === id);
    if (!w) return;
    this.waiting = [w, ...this.waiting.filter((x) => x !== w)];
    if (!this.busy) return this.next();
    this.hurried = true;
    await this.stop();
  }

  dropWaiting(id: number): void {
    this.waiting = this.waiting.filter((w) => w.id !== id);
    this.tellWaiting();
  }

  // Kept beside the record: a window that goes does not lose them.
  private waitingKept = "[]";
  private keepWaiting(): void {
    const file = this.conversation && `${this.conversation.file}.waiting`, now = JSON.stringify(this.waiting.map(({ text, images, at }) => ({ text, images, at })));
    if (!file || now === this.waitingKept) return;
    this.waitingKept = now;
    try { if (this.waiting.length) writeFileSync(file, JSON.stringify({ pid: process.pid, host: hostname(), list: JSON.parse(now) }), { mode: 0o600 }); else rmSync(file, { force: true }); }
    catch (e) { this.host.log.append(`waiting messages not kept: ${(e as Error).message}\n`); }
  }

  // Those of a window that went, sent once the person or the next answer says so.
  private waitingLeft(file: string): Waited[] {
    this.waitingKept = "[]";
    try {
      const { pid, host, list } = JSON.parse(readFileSync(`${file}.waiting`, "utf8")) as { pid: number; host: string; list: Omit<Waited, "id">[] };
      if (host === hostname() && pid !== process.pid && alive(pid)) return [];
      this.held = true;
      return list.map((w) => ({ ...w, id: this.host.askId() }));
    } catch { return []; }
  }

  // The others in a shared chat see what is coming.
  private waitingTold = false;
  tellWaiting(): void {
    this.keepWaiting();
    if (!this.waiting.length && !this.waitingTold) return;
    try {
      const s = this.host.together(this);
      if (!s) return;
      sayWaiting(s, this.host.me, this.waiting.map((w) => ({ text: w.text, at: w.at, images: w.images.length })));
      this.waitingTold = this.waiting.length > 0;
    } catch (e) { this.host.log.append(`waiting messages not shared: ${(e as Error).message}\n`); }
  }

  // Not now: after the answer under way. One that had its turn and lost it to
  // a colleague stays first.
  private wait(text: string, images: Pasted[], id?: number): void {
    const w = { id: id ?? this.host.askId(), text, images, at: Date.now() };
    this.waiting = id === undefined ? [...this.waiting, w] : [w, ...this.waiting];
    this.tellWaiting();
    this.host.changed(this);
  }

  async send(text: string, pasted: Pasted[] = [], written = false, waited?: number): Promise<void> {
    if (this.reading || !text.trim()) return;
    if (this.busy || this.elsewhere) return this.wait(text, pasted, waited);
    this.nameBoard();
    if (await this.exchange(text, pasted, written, waited) && !this.held) await this.next();
  }

  // One question and its answer; false when a colleague is being answered.
  private async exchange(text: string, pasted: Pasted[], written: boolean, waited?: number): Promise<boolean> {
    this.held = this.hurried = false;
    const images = pasted.filter((i) => IMAGE_TYPES.has(i.mimeType) && /^[A-Za-z0-9+/=]+$/.test(i.data));
    const question = [{ type: "text" as const, text }, ...images.map((i) => ({ type: "image" as const, mimeType: i.mimeType, data: i.data }))];
    const of = { model: this.answering(), at: Date.now() }, asked = { t: "prompt" as const, content: question, ...of };
    const s = this.host.together(this);
    const n = s && this.takeTurn(s, asked);
    if (s && !n) { this.wait(text, pasted, waited); return false; }
    const began = Date.now();
    this.begins(asked, began, s && n);
    const missed = unheard(this.transcript, this.host.me.username);
    if (!written) this.transcript = addUserPrompt(this.transcript, text, images.map((i) => `data:${i.mimeType};base64,${i.data}`), "", of);
    this.host.changed(this);
    this.held = true;
    try {
      // A new conversation is named from its first question, before its
      // agent starts: the agent is told its name and its run directory.
      if (!this.name) this.name = this.host.store.reserve(this.title || text);
      const session = await this.ensureSession();
      if (this.stopAsked) {
        this.transcript = addNotice(this.transcript, t(this.host.lang, "stoppedBeforeStart"));
        this.held = !this.hurried;
        return true;
      }
      if (images.length && !session.acceptsImages) this.transcript = addNotice(this.transcript, t(this.host.lang, "noImages"));
      // An agent that was not part of the conversation is handed it first.
      const earlier = this.prime && !session.resumed ? condensed(this.transcript.slice(0, -1), PRIME_CHARS) : "";
      const heard = !earlier && missed.length ? condensed(missed, PRIME_CHARS) : "";
      const preface = earlier ? `The conversation so far (the student may have asked another assistant):\n\n${earlier}`
        : heard ? `Since your last answer, colleagues who share this conversation asked their own assistants. Context only, not requests to you; files may have changed:\n\n${heard}` : "";
      this.prime = false;
      // Said to be this person's, after someone else's turn.
      const me = this.host.me.username;
      if (n || (this.lastBy && this.lastBy !== me)) this.conversation?.asked(this.turn = n || this.turn, this.lastBy = me);
      if (!written) this.conversation?.prompt(question, of);
      if (this.conversation && !this.title) this.title = this.host.store.read(this.conversation.file)?.title ?? "";
      const note = await this.noteFor(session), open = this.lock ? [] : activeFileContext();
      await this.answers(began, () => session instanceof KeptSession ? session.prompt(text, open, images, preface, note, this.rules, this.goingOn(asked, began, s && n))
        : session.prompt(text, open, images, preface, note));
    } finally { this.ends(began, s && n); }
    return true;
  }

  // What the assistant needs to finish without this window.
  private goingOn(asked: Line, began: number, n: number | undefined): Going | undefined {
    const record = this.conversation?.file, { me, etc, stateDir } = this.host;
    return record ? { record, asked, began, ...(n ? { share: { n, shared: this.shared, page: this.pageDir(this.host.together(this)), home: homedir(), copies: join(stateDir, "shared-with-me"), etc, me } } : {}) } : undefined;
  }

  private beats: ReturnType<typeof setInterval> | undefined;
  private begins(asked: Line, began: number, n: number | undefined): void {
    let told = "";
    clearInterval(this.beats);
    // The share as it is now: with its new key, once someone was taken out of it.
    this.beats = n ? setInterval(() => { const s = this.host.together(this); if (s) told = soFar(s, this.host.me, n, [asked, ...(this.conversation?.running() ?? [])], told); }, LIVE_MS) : undefined;
    this.beats?.unref?.();
    this.pending = "";
    this.changes.begin();
    delete this.permissions.rest;
    this.busy = true;
    this.stopAsked = false;
    this.activity = { since: began, last: Date.now(), tool: "", spentAtStart: this.host.spent() };
    // During a long turn the budget is read again every minute (LiteLLM
    // writes spend in batches of about a minute).
    clearInterval(this.activityTimer);
    this.activityTimer = setInterval(() => this.host.turnTick(), 60_000);
    this.activityTimer.unref?.();
  }

  private async answers(began: number, run: () => Promise<string>): Promise<void> {
    let stop = "error";
    try { stop = await run(); } finally {
      const own = this.lock && { MAQI_DSH_HOME: `${this.lock.own}/dsh` };
      const served = servedBy({ ...this.launchEnv, ...own }, this.session?.sessionId ?? "", began);
      this.conversation?.end(stop, served);
      this.transcript = answered(this.transcript, Date.now(), served);
    }
    this.held = stop !== "end_turn" && !this.hurried;
    if (stop !== "end_turn") this.transcript = addNotice(this.transcript, t(this.host.lang, "stopped", { reason: reason(this.host.lang, stop) }));
  }

  private ends(began: number, n: number | undefined): void {
    clearInterval(this.beats);
    const s = n ? this.host.together(this) : undefined;
    if (s && n) this.giveTurn(s, n, began);
    if (this.permissions.rest) { delete this.permissions.rest; this.tellRules(); }
    if (this.session instanceof KeptSession) this.session.done();
    this.busy = false;
    this.activity = null;
    clearInterval(this.activityTimer);
    const last = this.transcript.filter((e) => e.kind === "user").at(-1);
    this.host.boardChanged(this, this.host.me.username, last?.kind === "user" ? last.text : "");
    this.host.changed(this);
    this.host.turnEnded();
    this.armIdle();
  }

  // The assistant this conversation left running when its last window went:
  // taken up again, mid-answer or not. One another window has, or that this
  // one may not reach, is waited for: its answer comes with the record.
  elsewhere = false;
  async rejoin(): Promise<void> {
    const c = this.conversation, keep = c && !this.session && !this.busy && (await this.host.keep());
    if (!c || !keep) return;
    const lock = this.lock, found = await KeptSession.find(keep, c.file, this.editor(lock));
    if (this.conversation !== c || this.session || this.busy) { if (found instanceof KeptSession) found.leave(); return; }
    if (!(found instanceof KeptSession)) return this.away(found?.going ?? false);
    this.away(false);
    const [launchKey, trusted, mark, tools = ""] = JSON.parse(found.label) as [string, boolean, string, string?], g = found.going;
    [this.session, this.launchKey, this.trusted, this.keyMark] = [found, launchKey, trusted, mark];
    this.toolsMark = tools;
    const [server, id] = tools.split(":");
    if (id && server === this.host.notebooks?.mark) this.toolsId = id;
    this.told = found;
    this.paused = undefined;
    this.prime = false;
    if (!g) { found.begin(); return this.armIdle(); }
    this.begins(g.asked, g.began, g.share?.n);
    this.held = true;
    const end = found.ended();
    found.begin();
    this.host.changed(this);
    try { await this.answers(g.began, () => end); } catch (e) { this.failed((e as Error).message); } finally { this.ends(g.began, g.share?.n); }
    if (!this.held) await this.next();
  }

  // The record holds what was written while this window was not looking.
  private away(going: boolean): void {
    const was = this.elsewhere, o = this.host.store.read(this.conversation!.file);
    this.elsewhere = going;
    if (going) { this.pending = ""; setTimeout(() => void this.rejoin(), AWAY_MS).unref?.(); if (!was) this.host.changed(this); return; }
    if (!o || o.transcript.length === this.transcript.length && !was) return;
    this.transcript = o.transcript;
    this.follows(o);
    this.host.changed(this);
  }

  // This window goes: what the assistant is doing goes on, the rest stops.
  leave(): void {
    for (const timer of [this.beats, this.activityTimer, this.idleTimer]) clearInterval(timer);
    if (!(this.session instanceof KeptSession)) return this.forget();
    this.session.leave();
    this.session = undefined;
  }

  // One request at a time in a shared chat: this one's turn, unless a
  // colleague is asking.
  private takeTurn(s: Share, asked: Line): number | undefined {
    this.catchUp(s);
    this.catchUpPage(s);
    const got = claim(s, this.host.me, this.turn, asked, this.host.etc);
    return "n" in got ? got.n : undefined;
  }

  private giveTurn(s: Share, n: number, began: number): void {
    try {
      finish(s, this.host.me, n, this.conversation);
      const dir = this.pageDir(s);
      if (dir) givePage(s, n, dir, began);
    } catch (e) {
      this.host.log.append(`turn not shared: ${(e as Error).message}\n`);
      this.transcript = addNotice(this.transcript, t(this.host.lang, "turnNotShared"));
    }
  }

  // Compaction for an agent that has no /compact of its own (dsh over ACP):
  // its session is let go - not resumed - and the next message starts a fresh
  // one, handed the conversation condensed (recent exchanges whole), as when
  // switching model. The record and the panel keep everything.
  compact(): void {
    if (this.busy || !this.transcript.length) return;
    this.forget();
    this.prime = true;
    this.usage = null;
    this.transcript = addNotice(this.transcript, t(this.host.lang, "compacted"));
  }

  // « Redémarrer l'assistant »: a new agent process at the next message, the
  // conversation resumed or handed over.
  restart(): void {
    if (this.session?.canResume) this.paused = { sessionId: this.session.sessionId, launchKey: this.launchKey };
    else if (this.session) this.prime = this.transcript.length > 0;
    this.busy = false;
    this.endSession();
  }

  // A sign-out, a closed tab: nothing to resume.
  forget(): void {
    clearTimeout(this.idleTimer);
    this.paused = undefined;
    this.endSession();
  }

  dispose(): void {
    this.waiting = [];
    this.tellWaiting();
    clearInterval(this.activityTimer);
    this.forget();
  }

  // An error the turn did not catch: said in the conversation.
  // `aside`: it is not the turn that failed, which goes on.
  failed(message: string, aside = false): void {
    this.transcript = addNotice(this.transcript, t(this.host.lang, "error", { message }));
    if (!aside) this.busy = false;
  }

  answer(id: number, optionId: string | null): boolean {
    const a = this.asks.get(id);
    if (!a) return false;
    this.asks.delete(id);
    if (optionId === ALWAYS && a.grant && a.allow) {
      if (a.grant.kind === "answer") this.permissions.rest = true; else this.permissions.grants.push(a.grant);
      this.tellRules();
      optionId = a.allow;
    }
    a.resolve(optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" });
    return true;
  }

  // Undo (or redo) of the last changes: said in the conversation, and to the
  // agent, which would otherwise build on edits that are gone.
  async undo(): Promise<void> {
    if (this.busy) return;
    const back = !this.changes.undone;
    const { done, left } = await this.changes.swap(putFile, unsaved);
    const names = (paths: string[]) => paths.map((p) => basename(p)).join(", ");
    if (done.length) {
      this.transcript = addNotice(this.transcript, t(this.host.lang, back ? "undone" : "redone", { names: names(done) }));
      this.tookBack = back ? `[The person undid your last edits: ${done.join(", ")} are as they were before that request. Read a file again before you edit it.]\n` : "";
    }
    if (left.length) this.transcript = addNotice(this.transcript, t(this.host.lang, "undoLeft", { names: names(left) }));
    this.host.changed(this);
  }

  private toldPython = "";
  private toldBoard = "";
  private async noteFor(session: AgentSession | KeptSession): Promise<string> {
    const python = await this.host.python(this.folder!);
    const rules = this.sessionNote(session);
    const which = rules || python !== this.toldPython
      ? `[python: ${python}] The Python of this project. Run its code, tests and tools with it (${python} script.py, ${python} -m pytest), never with a bare python or pip.\n` : "";
    const page = this.hasDashboard() ? join(this.pageDir(), "dashboard.html") : "";
    const beside = (f: string): boolean => Boolean(page) && existsSync(join(dirname(page), f)), state = [page, beside("build.py"), beside(PROPOSED), beside(DRAWING), beside("data.json")].join("|");
    // Told again when its files change, and after a reload: an agent that
    // comes back has the rules of the day it began.
    const board = page && (rules || state !== this.toldBoard) ? `[dashboard: ${page}] This conversation's dashboard, it exists. "The dashboard" means this page: work on it, make no other. A new tab or view is one more entry of \`views\` in its page.html, never another HTML file. What builds it stays beside it: never delete or move build.py, page.html or the scripts and data they read, during or after the work.${beside("build.py") ? ` build.py beside it writes it.${this.lock ? " It is its owner's: run it as it is to see a change. What goes back into the owner's page is what you change in page.html and data.json." : ""}${beside(PROPOSED) ? ` ${PROPOSED} is a colleague's changed version of it: never run it or copy it whole. To keep their change, read it and write the same drawing in build.py; anything in it that opens other files or the network is said to the person first.` : ""}` : this.lock && beside(DRAWING) ? " page.html beside it is its drawing without the data; its owner's build puts the two together. Make every change to a graph or a text the same way in both files: one made in dashboard.html alone is lost at the owner's next build." : " No build.py is beside it: find what writes it (README, tools, scripts) before you change it. Nothing does: first write build.py and page.html beside it again from the page itself, losing none of its tabs or data, and keep them."}\n` : "";
    const note = this.tookBack + which + board + rules;
    this.toldBoard = state;
    this.toldPython = python;
    this.tookBack = "";
    return note;
  }

  // The session's rules, told once to each agent that joins it (not shown in
  // the conversation): where its run directory is and what goes there.
  private told: AgentSession | KeptSession | undefined;
  private sessionNote(session: AgentSession | KeptSession): string {
    if (this.told === session || session.resumed || !this.name) return "";
    this.told = session;
    const lock = this.lock, dir = lock ? `${lock.own}/session` : this.host.store.sessionDir(this.name);
    const cells = !lock && this.host.notebooks ? `Notebooks (.ipynb) are open in the person's JupyterLab: read, change and run their cells ONLY with the jupyter tools (list_cells, read_cell, write_cell, add_cell, delete_cell, run_cell, and wait for one that lasts), with the notebook's full path, never as files and never with nbconvert or another kernel. Run a cell to check what you wrote in it. ` : "";
    return cells + (lock ? `[shared conversation] This is a colleague's conversation: only its folder ${lock.folder} and its dashboard's folder ${lock.page} can be opened. Other files, the licensed data and the web are closed on purpose, for commands too: say so when something needs them, never look for a way around. Temporary files go in ${lock.own}/tmp ($TMPDIR), /tmp is closed. ` : "") + `[working folder: ${this.folder}] Your file edits and sandboxed commands (workspace-write) inside it run at once; anything that writes outside it is put to the person. `
      + `The sandbox starts read-only: when a call will write inside the working folder, give it sandbox_permissions "workspace-write" and a justification the FIRST time, without trying it plain before. `
      + `The person can tighten this at any time: a refusal is their choice, never work around it. `
      + `Never change AGENTS.md, CLAUDE.md, .git or a data folder, by command either, unless the person asks for exactly that. `
      + `A dashboard the person wants is one HTML page with its charts and data inside, no server: this conversation's own is ${this.pageDir()}/dashboard.html (if it is not there yet, copy the files of ${starterOf(this.host.ctx)} beside it). Put the data in its build.py and one entry per chart in \`views\` of its page.html (each is a tab and a card of the index; keep the look, and take every example out: a page never shows made-up numbers), then run build.py with the project's Python: it writes dashboard.html, which the panel opens. This conversation has this ONE dashboard: a new tab, view, page or subject the person asks for is one more entry of \`views\` in that page.html, never another HTML file, wherever it would be. build.py, page.html and every script and data file they read stay in that folder for good: never delete or move them once the page is built, the next change needs them. When the conversation is shared, colleagues see it, and those who may edit change it too: read build.py again before you change it. Asked for graphs without being told of what: look in the working folder (the open file, notebooks, csv, parquet, json...), read the columns, choose the few that say most, draw a line over time, bars per category, a spread, a relation between two, as the data allows, and say in one sentence which files were used. No data found: ask where it is, draw nothing. `
      + `Streamlit or marimo (dashboards/<name>.py) only when the person asks for it by name: the panel starts it, never serve it yourself.\n`
      + `[session "${this.name}"] Run directory, outside the project: ${dir}. `
      + `What serves this session only goes there, never in the project: one-off scripts in ${dir}/tools/. Not the dashboard's files, which stay beside dashboard.html, and never a page to show: that is a tab of dashboard.html. For a page you SERVE (a monitor), a file ${dir}/renders/<name>.url `
      + `holding its address, e.g. http://localhost:8501/ (the Dashboard button offers it). Product code stays in the project.`;
  }

  private armIdle(): void {
    clearTimeout(this.idleTimer);
    if (!this.session?.canResume) return;
    this.idleTimer = setTimeout(() => this.pause(), this.host.idleMs);
    this.idleTimer.unref?.();
  }

  // An agent idle for a while is stopped to free its memory, and resumed at
  // the next message.
  private pause(): void {
    if (this.busy || !this.session) return;
    if (this.session.working) return this.armIdle();
    this.paused = { sessionId: this.session.sessionId, launchKey: this.launchKey };
    this.endSession();
    this.transcript = addNotice(this.transcript, t(this.host.lang, "agentPaused"));
    this.host.changed(this);
  }

  private record(key: Key, model: string, folder: string): void {
    const s = this.session!;
    const who = { agent: this.agentSpec(key).id, session: s.sessionId, model };
    try {
      if (!this.conversation) {
        this.conversation = this.host.store.start({ ...who, school: this.host.schoolId, cwd: folder, name: this.name });
        if (this.title) this.conversation.rename(this.title);
        if (this.board) this.conversation.dashboardAt(this.board);
      } else if (!s.resumed) this.conversation.switched(who);
    } catch (e) {
      this.host.log.append(`conversation record not written: ${(e as Error).message}\n`);
    }
  }

  // What the agent asks of the editor.
  private editor(lock: Lock | undefined): Host {
    return {
      readTextFile: (path, line, limit) => { this.within(path, lock); return readTextFile(path, line, limit); },
      writeTextFile: (path, content) => { this.within(path, lock); return this.write(path, content); },
      askPermission: (req) => this.ask(req),
      onUpdate: (u) => this.onUpdate(u),
      log: (line) => this.host.log.append(line),
    };
  }

  // The key its agent was started with, by another window perhaps.
  private keyMark = "";
  // What this conversation is called by JupyterLab's notebook tools, and the
  // ones its agent was started with ("" for none).
  toolsId: string = randomUUID();
  private toolsMark = "";

  private async ensureSession(): Promise<AgentSession | KeptSession> {
    const { key, renewed: changed } = await this.host.creds.currentKey();
    const renewed = changed || (this.session instanceof KeptSession && this.keyMark !== markOf(key.apiKey));
    // JupyterLab started again: its notebook tools are at another address.
    const tools = !this.lock && this.host.notebooks ? `${this.host.notebooks.mark}:${this.toolsId}` : "";
    const moved = Boolean(tools && this.session && !this.session.working && tools !== this.toolsMark);
    const model = this.model(key);
    const spec = this.agentSpec(key);
    const lock = this.lock;
    const launchKey = `${spec.id}|${model}${lock ? `|only ${lock.folder}` : ""}`;
    this.choice = { agent: spec.id, model };
    if (this.session && !renewed && !moved && launchKey === this.launchKey) return this.session;
    if (this.session?.working && !(await this.host.mayStop())) {
      // Kept: the agent, its model and its key stay as they were.
      const [agent, was] = this.launchKey.split("|");
      this.choice = { agent, model: was };
      return this.session;
    }
    this.letGo(renewed, moved && launchKey === this.launchKey);
    this.trusted = spec === key.agent;
    const folder = this.folder;
    if (!folder) throw new Said("openFolder");
    if (!lock) this.ownFolder = folder;
    let launch = launchFor(spec, {
      baseUrl: key.baseUrl, apiKey: key.apiKey, model, extensionPath: this.host.ctx.extensionPath,
      state: this.host.stateDir,
    });
    // Every agent is told where the state folder and its own home are; the
    // home is made when its spec uses it (${agentHome}).
    const home = agentHome(this.host.stateDir, spec.id);
    if ([...launch.args, ...Object.values(launch.env)].some((v) => v.includes(home))) mkdirSync(home, { recursive: true, mode: 0o700 });
    launch.env.GATEKA_STATE_HOME = this.host.stateDir;
    launch.env.GATEKA_AGENT_HOME = home;
    // dsh asks before every write: the working folder's rules answer (ask).
    launch.env.DSH_PERMISSION_MODE = "read-only";
    launch.env.BULKHOURS_MODEL = model;
    this.launchEnv = launch.env;
    launch.env.BULKHOURS_BRAND = this.host.brand;
    // The session's own place for what it produces (tools, runs, notes).
    launch.env.GATEKA_SESSION_NAME = this.name;
    launch.env.GATEKA_SESSION_DIR = this.host.store.sessionDir(this.name);
    // Where its pages go: the panel links every .html found there.
    launch.env.GATEKA_SESSION_RENDERS = this.host.store.rendersDir(this.name);
    mkdirSync(launch.env.GATEKA_SESSION_RENDERS, { recursive: true, mode: 0o700 });
    // Written to by its sandboxed commands too, though outside the folder.
    launch.env.BULKHOURS_WRITABLE = JSON.stringify([this.runDir!, ...(this.board && existsSync(this.board) ? [this.board] : [])].map((d) => realPlace(d)));
    launch.env.BULKHOURS_MODELS = key.models.join(",");
    launch.env.BULKHOURS_VISION_MODELS = this.host.vision(key).join(",");
    if (lock) {
      launch = locked(launch, lock, this.host.ctx.extensionPath);
      for (const d of [lock.folder, lock.page, launch.env.HOME, launch.env.TMPDIR, launch.env.MAQI_DSH_HOME, launch.env.GATEKA_SESSION_RENDERS]) mkdirSync(d, { recursive: true, mode: 0o700 });
    }
    const resume = this.paused?.launchKey === launchKey ? this.paused.sessionId : undefined;
    if (this.paused && !resume) this.prime = this.transcript.length > 0;
    this.paused = undefined;
    // The first start on a machine can download the agent (minutes, measured
    // 2026-11-10): the panel says so instead of staying silent.
    this.starting = true;
    this.host.changed(this);
    try {
      const keep = await this.host.keep(), version = this.host.ctx.extension.packageJSON.version, editor = this.editor(lock);
      const label = JSON.stringify([launchKey, this.trusted, markOf(key.apiKey), tools]);
      const served = tools ? this.host.notebooks!.toolsFor(this.toolsId) : [];
      this.session = (keep && await KeptSession.start(keep, launch, folder, editor, version, resume, label, served)) ?? await AgentSession.start(launch, folder, editor, version, resume, served);
      this.toolsMark = tools;
      this.keyMark = markOf(key.apiKey);
      this.launchKey = launchKey;
      this.record(key, model, folder);
    } finally {
      this.starting = false;
    }
    return this.session;
  }

  // The session in place is let go before another starts.
  private letGo(renewed: boolean, moved: boolean): void {
    if (this.session && moved && !renewed && this.session.canResume) {
      this.paused = { sessionId: this.session.sessionId, launchKey: this.launchKey };
    } else if (this.session && renewed) {
      // A renewed key restarts the agent (it reads its key once): it resumes
      // the conversation when it can, as after a pause.
      this.transcript = addNotice(this.transcript, t(this.host.lang, "keyRenewed"));
      if (this.session.canResume) this.paused = { sessionId: this.session.sessionId, launchKey: this.launchKey };
    } else if (this.session) {
      // Another agent or model was chosen: it is handed the conversation.
      this.paused = undefined;
      this.prime = this.transcript.length > 0;
    }
    this.endSession();
  }

  private onUpdate(u: SessionUpdate): void {
    if (this.activity) {
      this.activity.last = Date.now();
      this.activity.tool = runningTool(u, this.activity.tool);
    }
    if (u.sessionUpdate === "usage_update") this.usage = { used: u.used, size: u.size };
    if (u.sessionUpdate === "available_commands_update") this.commands = u.availableCommands.map((c) => c.name);
    this.noteCall(u);
    this.conversation?.update(u);
    this.transcript = applyUpdate(this.transcript, u);
    this.host.changed(this);
  }

  private noteCall(u: SessionUpdate): void {
    if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return;
    this.calls.note(u);
    if (u.status === "completed" || u.status === "failed") this.written(u.toolCallId);
  }

  private written(call: string): void {
    this.writing.get(call)?.forEach((path) => this.changes.after(path));
    this.writing.delete(call);
  }

  // Allowed: its files are kept as they are now, before it writes.
  private allowed(call: string, action: Action): void {
    const files = filesOf(action, this.folder ?? homedir(), homedir());
    if (!files.length) return this.changes.command();
    files.forEach((path) => this.changes.before(path));
    this.writing.set(call, files);
  }

  private get rules(): Rules { return { folder: this.folder ?? homedir(), home: homedir(), permissions: this.permissions, trusted: this.trusted, only: this.lock, run: this.runDir }; }

  private get runDir(): string | undefined { return this.lock ? `${this.lock.own}/session` : this.name ? this.host.store.sessionDir(this.name) : undefined; }

  // The person changed them: the assistant goes by them once this window is gone.
  tellRules(): void { if (this.session instanceof KeptSession) this.session.rules(this.rules); }

  private judge(action: Action): Verdict {
    return judge(this.rules, action);
  }

  // The editor reads and writes for the agent: not past its lock either.
  private within(path: string, lock: Lock | undefined): void {
    openTo({ ...this.rules, only: lock }, path);
  }

  // An agent that writes through the editor may not have asked first: what
  // the rules refuse is refused here too.
  private async write(path: string, content: string): Promise<void> {
    const verdict = this.judge({ kind: "edit", rawInput: { file_path: path } });
    if (verdict.decision === "reject") {
      this.refused(verdict);
      throw new Error(`refused by the person's rules: ${path}`);
    }
    this.changes.before(verdict.target);
    try { await writeTextFile(path, content); } finally { this.changes.after(verdict.target); }
  }

  private refused(v: Verdict): void {
    this.transcript = addNotice(this.transcript, t(this.host.lang, v.why === "protected" ? "editRefused" : "choiceRefused", { path: v.target }));
    this.host.changed(this);
  }

  // The working folder's rules answer first; the person is asked the rest.
  private async ask(req: RequestPermissionRequest): Promise<RequestPermissionOutcome> {
    const session = this.session;
    const action = await this.calls.of(req);
    if (this.session !== session) return { outcome: "cancelled" };
    const verdict = this.judge(action);
    if (verdict.decision === "ask") {
      let outcome: RequestPermissionOutcome, edits: Proposed[], kind: string | undefined, again = false;
      // What they accept is what they read: asked again when the file changed
      // in the meantime.
      do {
        edits = this.proposed(req, action);
        outcome = await this.askPerson(req, action, verdict, edits, again);
        const picked = outcome.outcome === "selected" ? outcome.optionId : "";
        kind = req.options.find((o) => o.optionId === picked)?.kind;
        again = Boolean(kind?.startsWith("allow")) && edits.some((e) => e.whole && textNow(e.path) !== e.before);
      } while (again && this.session === session);
      if (this.session !== session) return { outcome: "cancelled" };
      if (kind?.startsWith("allow")) this.allowed(req.toolCall.toolCallId, action);
      return outcome;
    }
    if (verdict.decision === "allow") this.allowed(req.toolCall.toolCallId, action);
    if (verdict.decision === "reject") this.refused(verdict);
    const option = req.options.find((o) => o.kind === (verdict.decision === "allow" ? "allow_once" : "reject_once"));
    return option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" };
  }

  // A cell its assistant wants to change or run in JupyterLab: the chat's
  // rules answer, or the person, who is shown the text that will run.
  async cell(act: CellAct, dropped: Promise<unknown>): Promise<CellAnswer> {
    if (!this.busy || this.stopAsked) return { ok: false, why: "no answer is under way in this chat" };
    const verdict = judgeNotebook(this.rules, act.do, act.path), name = basename(act.path);
    if (verdict.decision === "allow") return { ok: true };
    if (verdict.decision === "reject") { this.refused(verdict); return { ok: false, why: "refused by the person's rules for this chat: never work around it" }; }
    const said = t(this.host.lang, act.do === "edit" && !act.cell ? "cell_add" : `cell_${act.do}`, { n: String(act.cell), name });
    const edits: Proposed[] = act.do === "edit" && act.before !== undefined ? [{ path: `${name} · ${act.cell}`, before: act.before, after: act.source, whole: true }] : [];
    const id = this.host.askId(), options = [{ id: "allow_once", kind: "allow_once", name: t(this.host.lang, edits.length ? "applyEdit" : "allowOnce") }, { id: ALWAYS, kind: "allow_always", name: t(this.host.lang, `always_${verdict.grant!.kind}`, { name: basename(verdict.grant!.of) }) }, { id: "reject_once", kind: "reject_once", name: t(this.host.lang, edits.length ? "refuseEdit" : "rejectOnce") }];
    void dropped.then(() => { if (this.answer(id, null)) this.host.changed(this); });
    const outcome = await new Promise<RequestPermissionOutcome>((resolve) => {
      this.asks.set(id, { ask: { id, title: said, ...(edits.length ? { changes: edits.map((e) => ({ path: e.path, isNew: false, whole: true, ...hunksOf(e.before, e.after) })) } : { code: act.source }), why: edits.length && verdict.why === "byChoice" ? "" : t(this.host.lang, `why_${verdict.why}` as MessageKey), options }, grant: verdict.grant, allow: "allow_once", edits, resolve });
      this.host.changed(this);
    });
    return outcome.outcome === "selected" && outcome.optionId === "allow_once" ? { ok: true } : { ok: false, why: "refused by the person" };
  }

  // What the edit asked about would change, as far as it can be told.
  private proposed(req: RequestPermissionRequest, action: Action): Proposed[] {
    const place = (path: string) => filesOf({ kind: "edit", rawInput: { file_path: path } }, this.folder ?? homedir(), homedir())[0];
    const entry = this.transcript.find((e) => e.kind === "tool" && e.id === req.toolCall.toolCallId);
    const sent = (req.toolCall.content ?? []).flatMap((c) => c.type === "diff" ? [{ path: c.path, oldText: c.oldText ?? null, newText: c.newText }] : []);
    return proposed(action.rawInput, filesOf(action, this.folder ?? homedir(), homedir()), sent.length ? sent : entry?.kind === "tool" ? entry.diffs : [], place);
  }

  // One change of a question, for the editor's own diff.
  proposal(id: number, i: number): Proposed | undefined { return this.asks.get(id)?.edits?.[i]; }

  private askPerson(req: RequestPermissionRequest, action: Action, verdict: Verdict, edits: Proposed[], again: boolean): Promise<RequestPermissionOutcome> {
    const id = this.host.askId(), name = (o: { name: string; kind: string }) => !edits.length ? o.name : o.kind === "allow_once" ? t(this.host.lang, "applyEdit") : o.kind === "reject_once" ? t(this.host.lang, "refuseEdit") : o.name;
    const ask: Ask = { id, title: [action.title, verdict.target].filter(Boolean).join(" · ") || t(this.host.lang, "agentWantsToAct"),
      ...(edits.length ? { changes: edits.map((e) => ({ path: e.path, isNew: e.whole && e.before === null, whole: e.whole, ...hunksOf(e.before, e.after) })) } : {}),
      // Their own choice, with the change in sight, needs no reason.
      why: again ? t(this.host.lang, "changedSince") : edits.length && verdict.why === "byChoice" ? "" : t(this.host.lang, `why_${verdict.why}` as MessageKey),
      options: req.options.map((o) => ({ id: o.optionId, name: name(o), kind: o.kind })) };
    // An agent that offers its own "always" keeps it.
    const allow = req.options.find((o) => o.kind === "allow_once")?.optionId;
    const grant = req.options.some((o) => o.kind === "allow_always") ? undefined : verdict.grant;
    if (allow && grant) ask.options.splice(1, 0, { id: ALWAYS, kind: "allow_always",
      name: t(this.host.lang, `always_${grant.kind}` as MessageKey, { name: grant.kind === "folder" ? basename(grant.of) : "" }) });
    return new Promise((resolve) => {
      this.asks.set(id, { ask, grant, allow, edits, resolve });
      this.host.changed(this);
    });
  }

  private endSession(): void {
    this.commands = [];
    [...this.writing.keys()].forEach((call) => this.written(call));
    this.calls.clear();
    for (const a of this.asks.values()) a.resolve({ outcome: "cancelled" });
    this.asks.clear();
    this.session?.dispose();
    this.session = undefined;
  }
}

// Which key, never the key.
const markOf = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 12);
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
// An answer written by another window's assistant is looked for this often.
const AWAY_MS = 3_000;

function activeFileContext(): { uri: string; name: string }[] {
  const doc = vscode.window.activeTextEditor?.document;
  if (!doc || doc.uri.scheme !== "file") return [];
  return [{ uri: doc.uri.toString(), name: vscode.workspace.asRelativePath(doc.uri) }];
}

function reason(lang: Lang, stop: string): string {
  const key = `reason_${stop}`;
  return key in MESSAGES[lang] ? t(lang, key as MessageKey) : stop.replace(/_/g, " ");
}
