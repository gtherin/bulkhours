// Activation and the agent picker, against a stand-in `vscode`.
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const registered = { commands: [] as string[], views: [] as string[], editors: [] as string[], uri: 0 };
const contexts: unknown[][] = [];
const info: string[] = [];
const settings: Record<string, unknown> = {};
const updates: [string, unknown, boolean][] = [];
let quickPick: (items: any[]) => any = () => undefined;
const offered: any[][] = [];
let typing = "";
class EventEmitter { event = () => ({ dispose() {} }); fire() {} }
class ThemeColor { id: string; constructor(id: string) { this.id = id; } }
const bars: any[] = [];
const disposable = { dispose() {} };
let viewOptions: any;
mock.module("vscode", {
  namedExports: {
    EventEmitter, ThemeColor, QuickPickItemKind: { Separator: -1 }, StatusBarAlignment: { Right: 2 },
    window: {
      createOutputChannel: () => ({ append() {}, dispose() {} }),
      createStatusBarItem: () => { const b: any = { shown: false, show() { b.shown = true; }, hide() { b.shown = false; }, dispose() {} }; bars.push(b); return b; },
      registerUriHandler: () => { registered.uri++; return disposable; },
      registerWebviewViewProvider: (id: string, _p: unknown, o: any) => { registered.views.push(id); viewOptions = o; return disposable; },
      registerCustomEditorProvider: (id: string) => { registered.editors.push(id); return disposable; },
      showInformationMessage: async (m: string) => { info.push(m); },
      showQuickPick: async (items: any[]) => { offered.push(items); return quickPick(items); },
      createQuickPick: () => {
        let change = (_: string) => {}, accept = () => {}, hide = () => {};
        const box: any = { items: [], selectedItems: [], onDidChangeValue: (f: any) => { change = f; }, onDidAccept: (f: any) => { accept = f; }, onDidHide: (f: any) => { hide = f; }, hide: () => hide(), dispose() {},
          show: async () => { if (typing) { change(typing); await new Promise((r) => setTimeout(r, 200)); } offered.push(box.items); const got = await quickPick(box.items); if (got) { box.selectedItems = [got]; accept(); } else hide(); } };
        return box;
      },
    },
    env: { language: "en" },
    commands: { registerCommand: (id: string) => { registered.commands.push(id); return disposable; },
      executeCommand: async (...args: unknown[]) => { contexts.push(args); } },
    workspace: {
      registerTextDocumentContentProvider: () => ({ dispose() {} }),
      getConfiguration: () => ({ get: (k: string) => settings[k], update: async (k: string, v: unknown, global: boolean) => { updates.push([k, v, global]); } }),
    },
  },
});
(globalThis as any).__SCHOOL__ = { id: "ipsa", name: "IPSA", accent: "#c8102e", signInUrl: "https://a", keyUrl: "https://b", creditsUrl: "https://c" };
const { activate, chats, pickAgent, deactivate, showMeter } = await import("../src/vscode/extension.ts");

test("activation registers the panel, the sign-in link and its commands", () => {
  const ctx: any = { subscriptions: [], secrets: {}, extensionPath: "/ext", extension: { id: "bulkhours.bulkhours-ipsa", packageJSON: { version: "0.1.9" } },
    globalState: { get: () => Date.now(), update: async () => {} } };      // checked today: no update look
  activate(ctx);
  deactivate();
  assert.deepEqual(registered, {
    commands: ["bulkhours.newChat", "bulkhours.signIn", "bulkhours.signInWithCode", "bulkhours.signOut", "bulkhours.pickAgent",
      "bulkhours.history", "bulkhours.rename", "bulkhours.restart", "bulkhours.update", "bulkhours.version", "bulkhours.dashboard",
      "bulkhours.links", "bulkhours.workingFolder", "bulkhours.askAbout"],
    views: ["bulkhours.chat"], editors: ["bulkhours.render"], uri: 1,
  });
  assert.equal(ctx.subscriptions.length, 20);
  assert.deepEqual(contexts[0], ["setContext", "bulkhours.hasLinks", false], "no links listed: no links button");
  assert.equal(bars[0].command, "bulkhours.chat.focus", "the budget opens the panel");
  assert.equal(viewOptions.webviewOptions.retainContextWhenHidden, true, "a hidden panel keeps its conversation");
});

const school = { id: "gateka", label: "Gateka", command: "dsh", args: [], env: {} };
let cleared = 0;
const chat = { newChat: () => { cleared++; } };

test("the picker offers the school's agent and the student's own", async () => {
  settings.extraAgents = [{ id: "opencode", label: "OpenCode", command: "opencode" }];
  quickPick = (items) => items[1];
  await pickAgent({ known: () => ({ agent: school }) as any }, chat);
  assert.deepEqual(offered.at(-1)!.map((i: any) => [i.label, i.id]), [["Gateka", ""], ["OpenCode", "opencode"]]);
  assert.deepEqual(updates.at(-1), ["agent", "opencode", true]);
  assert.equal(cleared, 1);
});

test("closing the picker changes nothing", async () => {
  quickPick = () => undefined;
  const before = updates.length;
  await pickAgent({ known: () => ({ agent: school }) as any }, chat);
  assert.equal(updates.length, before);
  assert.equal(cleared, 1);
});

test("with nothing to offer, the student is told how to get an agent", async () => {
  settings.extraAgents = [];
  await pickAgent({ known: () => undefined }, chat);
  assert.deepEqual(info, ["Sign in first, or add agents in bulkhours.extraAgents."]);
});


test("the status bar shows the budget, amber from 80 %, red when spent, hidden when unknown", () => {
  const b: any = { show() { b.shown = true; }, hide() { b.shown = false; } };
  showMeter(b, { spent: 0.25, budget: 10, currency: "USD" }, "en");
  assert.deepEqual([b.text, b.shown, b.backgroundColor], ["$(credit-card) $0.25 / $10", true, undefined]);
  showMeter(b, { spent: 8, budget: 10, currency: "USD" }, "en");
  assert.equal(b.backgroundColor.id, "statusBarItem.warningBackground");
  showMeter(b, { spent: 10, budget: 10, currency: "USD" }, "en");
  assert.equal(b.backgroundColor.id, "statusBarItem.errorBackground");
  showMeter(b, undefined, "en");
  assert.equal(b.shown, false);
});

test("+ offers a new chat, one's own with who is in them, and those shared with whose they are", async () => {
  const done: string[] = [];
  const view = (mine: any[], theirs: any[], before: any[] = []): any => ({ newChat: () => done.push("new"), open: async (f: string) => { done.push(f); }, openShared: (f: string) => { done.push(f); }, chats: () => ({ mine, theirs }), jupyter: () => before, openJupyter: async (c: any) => { done.push(c.title); } });
  const before = offered.length;
  await chats(view([], []));
  assert.deepEqual([done, offered.length], [["new"], before], "nothing else to open: no list");
  const full = view([{ file: "/m", title: "Ports", cwd: "/home/g/ports", updated: 0, questions: 2, model: "fast", people: "carla (can edit)", open: true }, { file: "/a", title: "Old", cwd: "/home/g/old", updated: 0, questions: 1, model: "fast", people: "", open: false }], [{ file: "/t", name: "hackathon3", owner: "ann", writes: true }], [{ path: "/h/maqi.chat", title: "Ports?", questions: 2, updated: 0, id: "x" }]);
  quickPick = (items) => items[0]; await chats(full);
  assert.deepEqual(offered.at(-1)!.map((i: any) => [i.label, i.description]), [["$(add) New chat", undefined], ["Open", undefined],
    ["$(comment-discussion) Ports", "ports · shared with carla (can edit)"], ["Archived", undefined], ["$(archive) Old", "old"], ["Shared with you", undefined], ["$(account) hackathon3", "ann"], ["From JupyterLab", undefined], ["$(comment-discussion) Ports?", "maqi.chat"]]);
  quickPick = (items) => items[2]; await chats(full);
  quickPick = (items) => items[4]; await chats(full);
  quickPick = (items) => items[6]; await chats(full);
  quickPick = (items) => items[8]; await chats(full);
  quickPick = () => undefined; await chats(full);
  assert.deepEqual(done, ["new", "new", "/m", "/a", "/t", "Ports?"]);
});

test("what is typed in the list is looked for in what was said, and opens its chat there", async () => {
  const opened: any[] = [], asked: string[] = [], hit = { file: "/m", title: "Ports", at: 3, kind: "agent", text: "x", excerpt: "…run $(whoami) in the ports", when: 0 };
  const view: any = { newChat() {}, open: async (...a: any[]) => { opened.push(a); }, openShared() {}, jupyter: () => [], search: (q: string) => { asked.push(q); return { found: [hit, { ...hit, kind: "user", by: "wissal" }, { ...hit, kind: "user" }], more: 4 }; },
    chats: () => ({ mine: [{ file: "/m", title: "Ports", cwd: "/p", updated: 0, questions: 2, model: "fast", people: "", open: false }], theirs: [] }) };
  typing = "ports"; quickPick = (items) => items[4];
  await chats(view);
  typing = "";
  const items = offered.at(-1)!;
  assert.deepEqual(asked, ["ports"]);
  assert.deepEqual([items[3].label, items[3].alwaysShow], ["Said in your chats: the 3 most recent", true]);
  assert.equal(items[4].label, "$(comment-discussion) …run $\u200b(whoami) in the ports", "a message's text draws no icon");
  assert.deepEqual(items.slice(4).map((i: any) => i.detail.split(" · ").slice(0, 2)), [["Ports", "the assistant"], ["Ports", "wissal"], ["Ports", "you"]]);
  assert.deepEqual(opened, [["/m", { said: hit, typed: "ports" }]]);
});
