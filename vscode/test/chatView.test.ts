// The chat panel, driven the way a student drives it: messages from the
// panel in, state and permission prompts out. `vscode` is a stand-in; the
// agent is the real fake ACP agent from fixtures/, so the round trip is real.
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { judge } from "../src/core/workingFolder.ts";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const written = new Map<string, string>();
let folder: string | undefined = mkdtempSync(join(tmpdir(), "bh-"));
const settings: Record<string, unknown> = {};
let editor: unknown = undefined;
const executed: string[] = [];
let confirmAnswer: "yes" | "no" = "yes";
const warned: string[] = [];
const informed: string[] = [];
let offered: any[] = [];
let pickFrom: (items: any[], o?: any) => any = () => undefined;
let dialog: string | undefined;
let unsavedFile = "";
let pythonExtension: unknown;
let beforeSide: { provideTextDocumentContent(u: unknown): string };
const diffs: any[][] = [];

mock.module("vscode", {
  namedExports: {
    Uri: {
      parse: (u: string) => ({ authority: new URL(u).host, toString: () => u }),
      file: (p: string) => ({ fsPath: p, scheme: "file", toString: () => `file://${p}` }),
      from: (u: object) => u,
      joinPath: (u: { fsPath: string }, ...p: string[]) => ({ fsPath: [u.fsPath, ...p].join("/") }),
    },
    workspace: {
      get workspaceFolders() { return folder ? [{ uri: { fsPath: folder } }] : undefined; },
      getConfiguration: () => ({ get: (k: string) => settings[k], update: async (k: string, v: unknown) => { settings[k] = v; } }),
      get textDocuments() { return unsavedFile ? [{ isDirty: true, uri: { fsPath: unsavedFile } }] : []; },
      notebookDocuments: [],
      registerTextDocumentContentProvider: (_s: string, p: any) => { beforeSide = p; return { dispose() {} }; },
      openTextDocument: async (u: { fsPath: string }) => ({ getText: () => `contents of ${u.fsPath}` }),
      // The disk too, where the folder is a test's own.
      fs: { writeFile: async (u: { fsPath: string }, b: Uint8Array) => { written.set(u.fsPath, new TextDecoder().decode(b)); if (existsSync(join(u.fsPath, "..")) && u.fsPath.startsWith(tmpdir())) writeFileSync(u.fsPath, b); },
        delete: async (u: { fsPath: string }) => { rmSync(u.fsPath); } },
      asRelativePath: (u: { fsPath: string }) => u.fsPath,
    },
    window: {
      get activeTextEditor() { return editor; },
      showQuickPick: async (items: any[], o: any) => { offered = items; return pickFrom(items, o); },
      showOpenDialog: async () => (dialog ? [{ fsPath: dialog }] : undefined),
      showInformationMessage: async (m: string) => { informed.push(m); },
      showWarningMessage: async (m: string, _o: unknown, ...choices: string[]) => { warned.push(m); return confirmAnswer === "yes" ? choices[0] : undefined; },
    },
    extensions: { getExtension: () => pythonExtension },
    env: { asExternalUri: async (u: unknown) => u },
    commands: { executeCommand: async (id: string, url?: string, ...more: unknown[]) => { executed.push(id); if (id === "vscode.diff") diffs.push([url, ...more]); if (id === "simpleBrowser.show") links.push(url!); } },
  },
});

// The page viewer is VS Code's (a webview panel): here, what it was asked to show.
const pages: string[] = [];
let sharing: any;          // what a page asks: who it is shared with, and to change it
const links: string[] = [];
mock.module("../src/vscode/renderEditor.ts", { namedExports: { versionKept: () => {}, movePage: (from: string, to: string) => { if (pages.at(-1) === from) pages.push(to); }, showPage: (file: string, _lang: string, s: any) => { pages.push(file); sharing = s; }, tellPages: () => {},
  showLink: async (url: string) => { links.push(url); } } });

const { ChatView } = await import("../src/vscode/chatView.ts");
const { Notebooks } = await import("../src/core/notebooks.ts");
const { hubOf, openIn, putIn, sharesIn } = await import("../src/core/sharing.ts");

process.env.BH_TEST_SECRET = "of the editor";
const FAKE = fileURLToPath(new URL("./fixtures/fake-agent.ts", import.meta.url));
// The extension's own files, but the kernel's lock stood in for: it says what
// it was asked to open, then runs the agent. The real one: test/confine.test.ts.
const EXT = mkdtempSync(join(tmpdir(), "bh-ext-")), LOCKED = join(EXT, "locked.jsonl");
mkdirSync(join(EXT, "media/platform"), { recursive: true });
symlinkSync(fileURLToPath(new URL("../media/dashboard", import.meta.url)), join(EXT, "media/dashboard"));
writeFileSync(join(EXT, "media/platform/maqi-confine.py"), `import json, os, sys
at = sys.argv.index("--")
open(${JSON.stringify(LOCKED)}, "a").write(json.dumps({"asked": sys.argv[1:at], "env": dict(os.environ)}) + "\\n")
os.execvp(sys.argv[at + 1], sys.argv[at + 1:])
`);
// The program an assistant outlives its window with, from its source.
mkdirSync(join(EXT, "dist"));
writeFileSync(join(EXT, "dist/keeper.cjs"), `import(${JSON.stringify(new URL("../src/core/keeperMain.ts", import.meta.url).href)});\n`);

const key = {
  apiKey: "sk", baseUrl: "https://x/v1", expiresAt: Date.now() + 3600e3, models: ["fast", "code"], defaultModel: "fast",
  agent: { id: "fake", label: "Fake agent", command: process.execPath, args: ["--experimental-strip-types", "--no-warnings", FAKE],
    env: { FAKE_MODEL: "${model}" } },
  modelLabels: { fast: "DeepSeek V4.1 Flash" },
  modelPrices: { fast: { in: 0.3, out: 1.2 } },
  modelVision: ["fast"],
  currency: "USD",
};

// Every panel's agent is stopped at the end, even after a failed test.
const views: { dispose(): void }[] = [];
after(() => views.forEach((v) => v.dispose()));

function panel(signedIn = true, lang: "fr" | "en" = "en", schoolName = "IPSA",
               opts: { images?: boolean; fresh?: boolean; store?: string; idleMs?: number; commands?: boolean; state?: string;
                      workspace?: Map<string, unknown>; home?: string; platform?: boolean; secrets?: Map<string, string> } = {}) {
  // Each panel keeps its conversations in its own state folder (never the
  // real ~/.local/state/gateka), unless a test shares one on purpose.
  process.env.GATEKA_STATE_HOME = opts.state ?? mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const env = { ...key.agent.env, ...(opts.images ? { FAKE_IMAGES: "1" } : {}), ...(opts.store ? { FAKE_STORE: opts.store } : {}),
    ...(opts.commands ? { FAKE_COMMANDS: "1" } : {}), ...(opts.home ? { DSH_HOME: opts.home } : {}) };
  const k = { ...key, agent: { ...key.agent, env } };
  const meters: unknown[] = [];
  let fetched = false;
  const state = new Map<string, unknown>();
  const workspace = opts.workspace ?? new Map<string, unknown>();
  const posted: any[] = [];
  let send: (m: unknown) => Promise<void> = async () => {};
  let changed: () => void = () => {};
  const ctx: any = {
    extensionUri: { fsPath: "/ext" }, extensionPath: EXT,
    extension: { packageJSON: { version: "0.1.0" } },
    ...(opts.secrets ? { secrets: { get: async (k: string) => opts.secrets!.get(k), store: async (k: string, v: string) => void opts.secrets!.set(k, v) } } : {}),
    globalState: { get: (k: string) => state.get(k), update: async (k: string, v: unknown) => { state.set(k, v); } },
    workspaceState: { get: (k: string) => workspace.get(k), update: async (k: string, v: unknown) => { workspace.set(k, v); } },
  };
  const creds: any = {
    onDidChange: (f: () => void) => { changed = f; return { dispose() {} }; },
    interactive: opts.platform ? false : true,
    signedIn: async () => signedIn,
    // fresh: a window just reloaded, the key is not fetched yet
    known: () => (signedIn && (!opts.fresh || fetched) ? k : undefined),
    currentKey: async () => { fetched = true; return { key: k, renewed: false }; },
    credits: async () => (signedIn ? { spent: 0.25, budget: 10, currency: "USD" } : undefined),
    signIn: async () => { posted.push({ type: "signIn-opened" }); },
  };
  const view = new ChatView(ctx, { id: "ipsa", name: schoolName, accent: "#c8102e", signInUrl: "https://a", keyUrl: "https://b", creditsUrl: "https://c", language: "en" as const, title: `BulkHours ${schoolName}`, prefix: "bulkhours", links: [] },
    creds, { append() {} } as any, lang, (c: unknown) => meters.push(c), opts.idleMs);
  views.push(view);
  changed();   // a sign-in change can arrive before VS Code shows the panel
  const webview: any = {
      options: {}, cspSource: "csp", html: "",
      asWebviewUri: (u: { fsPath: string }) => u.fsPath,
      onDidReceiveMessage: (f: any) => { send = (m) => f(m); },
      postMessage: async (m: unknown) => { posted.push(m); return true; },
  };
  const viewObj: any = { webview };
  view.resolveWebviewView(viewObj);
  const settle = () => new Promise((r) => setTimeout(r, 30));
  const last = () => [...posted].reverse().find((m) => m.type === "state");
  return { view, posted, state, webview, meters, description: () => viewObj.description, send: async (m: unknown) => { await send(m); await settle(); }, last };
}

const texts = (s: any) => s.transcript.map((e: any) => e.text ?? e.kind);

test("a signed-out student is offered sign-in, nothing else", async () => {
  const p = panel(false);
  await p.send({ type: "ready" });
  assert.deepEqual({ signedIn: p.last().signedIn, models: p.last().models, agent: p.last().agent },
    { signedIn: false, models: [], agent: "" });
  await p.send({ type: "signIn" });
  assert.ok(p.posted.some((m) => m.type === "signIn-opened"));
});

test("a question gets the agent's answer, with the school's models shown", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  const s = p.last();
  assert.deepEqual(texts(s), ["hello", "you said: hello"]);
  assert.deepEqual({ busy: s.busy, model: s.model, models: s.models, agent: s.agent },
    { busy: false, model: "fast", models: ["fast", "code"], agent: "Fake agent" });
  p.view.newChat();
});

test("while the agent starts the panel says so, and stops saying it once the agent is up", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  const states = p.posted.filter((m) => m.type === "state");
  assert.ok(states.some((m) => m.starting === true), "a state says the agent is starting");
  assert.equal(p.last().starting, false);
  p.view.newChat();
});

test("the chosen model reaches the agent, and a new choice restarts it", async () => {
  const p = panel();
  await p.send({ type: "model", model: "code" });
  await p.send({ type: "send", text: "model" });
  assert.deepEqual(texts(p.last()), ["model", "model=code"]);
  p.view.newChat();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(texts(p.last()), []);
});

test("a write waits for the student's answer in the panel", async () => {
  const p = panel();
  const turn = p.send({ type: "send", text: `write ${folder}/out.txt` });
  let ask: any;
  for (let i = 0; i < 100 && !ask; i++) { await new Promise((r) => setTimeout(r, 20)); ask = p.posted.find((m) => m.type === "state" && m.asks?.length)?.asks[0]; }
  assert.equal(ask.title, `Write ${folder}/out.txt`);
  assert.deepEqual(ask.options.map((o: any) => o.kind), ["allow_once", "reject_once"]);
  assert.equal(written.has(`${folder}/out.txt`), false, "nothing is written before the answer");
  await p.send({ type: "permission", id: ask.id, optionId: "yes" });
  await turn;
  assert.equal(written.get(`${folder}/out.txt`), "written");
  assert.deepEqual(texts(p.last()), [`write ${folder}/out.txt`, "wrote it"]);
  p.view.newChat();
});

test("without an open folder the student is told what to do", async () => {
  const saved = folder;
  folder = undefined;
  try {
    const p = panel();
    await p.send({ type: "send", text: "hello" });
    assert.deepEqual(texts(p.last()), ["hello", "error: open a folder first: the assistant works inside your project"]);
    assert.equal(p.last().busy, false);
  } finally { folder = saved; }
});

test("an empty message or a second one mid-turn is ignored", async () => {
  const p = panel();
  await p.send({ type: "send", text: "   " });
  assert.equal(p.last(), undefined);
  p.view.newChat();
});

test("the file open in the editor goes along as context", async () => {
  const p = panel();
  editor = { document: { uri: { scheme: "file", fsPath: "src/main.c", toString: () => "file:///w/src/main.c" } } };
  try {
    await p.send({ type: "send", text: "context" });
    assert.deepEqual(texts(p.last()), ["context", "context=src/main.c"]);
    editor = { document: { uri: { scheme: "untitled", fsPath: "Untitled-1", toString: () => "untitled:1" } } };
    await p.send({ type: "send", text: "context" });
    assert.deepEqual(texts(p.last()).slice(-1), ["context=none"]);
  } finally { editor = undefined; p.view.newChat(); }
});

test("notebook cells: the assistant gets the tools, each run is asked with its text, and Always is for that notebook", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-nb-")) }), stopped: string[] = [];
  const first = p.view.notebooks = new Notebooks("http://127.0.0.1:1/mcp", "ab".repeat(32), (id: string) => stopped.push(id));
  const tab = (p.view as any).active, never = new Promise(() => {});
  await p.send({ type: "send", text: "remember oil" });
  await p.send({ type: "send", text: "tools" });
  assert.equal(p.last().transcript.at(-1).text, `tools=jupyter ${first.toolsFor(tab.toolsId)[0].headers[0].value}`);
  const nb = join(tab.folder, "a.ipynb"), run = (act: object = {}, dropped = never) => p.view.cell(tab.toolsId, { do: "run", path: nb, cell: 2, source: "1 + 1", ...act } as any, dropped);
  assert.deepEqual([(await run()).ok, (await p.view.cell("another", {} as any, never)).ok], [false, false], "no answer under way, no such chat");
  const turn = p.send({ type: "send", text: "count 30" });
  while (!tab.busy) await new Promise((r) => setTimeout(r, 5));
  // One at a time: refused, dropped, allowed once, then always.
  const choose = async (optionId: string, act = {}) => { const got = run(act); await new Promise((r) => setTimeout(r, 30)); const ask = p.last().asks[0]; await p.send({ type: "permission", id: ask.id, optionId }); return { ask, ok: (await got).ok }; };
  const no = await choose("reject_once");
  assert.deepEqual([no.ok, no.ask.title, no.ask.code, no.ask.options.map((o: any) => o.name)], [false, "Run cell 2 of a.ipynb", "1 + 1", ["Allow once", "Always run cells of a.ipynb in this chat", "Reject"]]);
  let drop = () => {}; const left = run({}, new Promise<void>((r) => { drop = r; })); drop();
  assert.equal((await left).ok, false);
  assert.equal((await choose("allow_once")).ok, true);
  assert.equal((await choose("gateka-always")).ok, true);
  assert.equal((await run({ source: "2 + 2" })).ok, true, "not asked again");
  assert.deepEqual([(await run({ do: "edit" })).ok, (await run({ do: "edit", path: join(tab.folder, ".git/a.ipynb") })).ok], [true, false]);
  await p.send({ type: "permissions", inside: "ask" });
  const cell = await choose("reject_once", { do: "edit", before: "1 + 1", source: "1 + 2" });
  assert.deepEqual([cell.ok, cell.ask.why, cell.ask.changes[0].path, cell.ask.changes[0].hunks[0].rows.map((r: any) => r.sign + r.text), cell.ask.options.map((o: any) => o.name)],
    [false, "", "a.ipynb · 2", ["-1 + 1", "+1 + 2"], ["Apply", "Apply all in this answer", "Refuse"]]);
  await p.send({ type: "permissions", inside: "free" });
  await p.send({ type: "cancel" });
  assert.deepEqual([stopped, (await run()).ok], [[tab.toolsId], false], "Stop reaches what runs, and nothing starts after it");
  await turn;
  // JupyterLab started again: another address, the assistant is given it.
  const second = p.view.notebooks = new Notebooks("http://127.0.0.1:2/mcp", "cd".repeat(32), () => {});
  await p.send({ type: "send", text: "tools" });
  assert.match(p.last().transcript.at(-1).text, new RegExp(second.toolsFor(tab.toolsId)[0].headers[0].value.slice(-20)));
  await p.send({ type: "send", text: "recall" });
  assert.match(p.last().transcript.at(-1).text, /I remember oil/, "with its memory");
  p.view.newChat();
});

test("Stop pressed while the agent starts is kept, not lost", async () => {
  const p = panel();
  const turn = p.send({ type: "send", text: "wait" });
  await p.send({ type: "cancel" });
  await turn;
  assert.deepEqual(texts(p.last()), ["wait", "stopped before the agent began"]);
  assert.equal(p.last().busy, false);
  p.view.newChat();
});

test("Stop reaches a working agent, and the panel says how the turn ended", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });   // the agent is up
  const turn = p.send({ type: "send", text: "wait" });
  await new Promise((r) => setTimeout(r, 100));
  await p.send({ type: "cancel" });
  await turn;
  assert.deepEqual(texts(p.last()).slice(2), ["wait", "stopping", "stopped: cancelled"]);
  p.view.newChat();
});

test("messages sent during an answer wait, can be removed, and go in order; after Stop they stay until sent", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  const asked = () => p.last().transcript.filter((e: any) => e.kind === "user").map((e: any) => e.text);
  const turn = p.send({ type: "send", text: "wait" });
  await new Promise((r) => setTimeout(r, 60));
  for (const text of ["one", "never", "two"]) await p.send({ type: "send", text });
  await p.send({ type: "dropWaiting", id: p.last().waiting[1].id });
  assert.deepEqual([p.last().busy, p.last().waiting.map((w: any) => w.text)], [true, ["one", "two"]]);
  await turn;
  assert.deepEqual([asked(), p.last().waiting, p.last().busy], [["hello", "wait", "one", "two"], [], false]);

  const stopped = p.send({ type: "send", text: "wait" });
  await new Promise((r) => setTimeout(r, 60));
  await p.send({ type: "send", text: "three" });
  await p.send({ type: "cancel" });
  await stopped;
  assert.deepEqual([asked().at(-1), p.last().held, p.last().waiting.length], ["wait", true, 1]);
  await p.send({ type: "sendWaiting" });
  assert.deepEqual([asked().at(-1), p.last().held, p.last().waiting.length], ["three", false, 0]);

  const long = p.send({ type: "send", text: "wait" });
  await new Promise((r) => setTimeout(r, 60));
  for (const text of ["later", "urgent"]) await p.send({ type: "send", text });
  await p.send({ type: "sendWaiting", id: p.last().waiting[1].id });
  await long;
  assert.deepEqual([asked().slice(-3), p.last().waiting.length], [["wait", "urgent", "later"], 0]);
  assert.ok(texts(p.last()).includes("stopped: cancelled"), "the current answer was stopped for it");
  p.view.newChat();
});

test("closing a permission prompt without choosing refuses the action", async () => {
  const p = panel();
  const turn = p.send({ type: "send", text: `write ${folder}/never.txt` });
  let ask: any;
  for (let i = 0; i < 100 && !ask; i++) { await new Promise((r) => setTimeout(r, 20)); ask = p.posted.find((m) => m.type === "state" && m.asks?.length)?.asks[0]; }
  await p.send({ type: "permission", id: ask.id, optionId: null });
  await turn;
  assert.equal(written.has(`${folder}/never.txt`), false);
  assert.deepEqual(texts(p.last()).slice(-1), ["did not write"]);
  p.view.newChat();
});

test("closing VS Code stops the agent process", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  const child = (p.view as any).active.session.child;
  assert.equal(child.exitCode, null);
  p.view.dispose();
  await new Promise((r) => child.once("exit", r));
  assert.ok(child.killed);
});

test("the panel runs its own script only, under a fresh nonce each time", () => {
  const a = panel(), b = panel();
  assert.equal(a.webview.options.enableScripts, true);
  const nonce = (html: string) => /script-src 'nonce-([a-z0-9]+)'/.exec(html)![1];
  assert.ok(nonce(a.webview.html).length >= 16);
  assert.notEqual(nonce(a.webview.html), nonce(b.webview.html));
  assert.ok(a.webview.html.includes(`<script nonce="${nonce(a.webview.html)}"`));
});

test("an answer to a prompt that no longer exists is ignored", async () => {
  const p = panel();
  await p.send({ type: "ready" });
  await p.send({ type: "permission", id: 999, optionId: "yes" });
  assert.deepEqual(p.last().asks, []);
  assert.deepEqual(texts(p.last()), [], "no error shows up in the chat");
});

test("a French panel speaks French, words and messages alike", async () => {
  const saved = folder;
  folder = undefined;
  const p = panel(true, "fr");
  const words = JSON.parse(/<script type="application\/json" id="words">(.*?)<\/script>/.exec(p.webview.html)![1]);
  assert.equal(words.send, "Envoyer");
  assert.equal(words.signInPrompt, "Connectez-vous avec votre compte IPSA pour utiliser l'assistant sur les crédits de votre école.");
  assert.ok(p.webview.html.includes('<html lang="fr">'));
  try {
    await p.send({ type: "send", text: "bonjour" });
    assert.deepEqual(texts(p.last()).slice(-1), ["erreur : ouvrez d'abord un dossier : l'assistant travaille dans votre projet"]);
  } finally { folder = saved; }
  const turn = p.send({ type: "send", text: "wait" });
  await p.send({ type: "cancel" });
  await turn;
  assert.match(texts(p.last()).at(-1), /^arrêté/);
});

test("a school name cannot break out of the panel's data", () => {
  const p = panel(true, "en", "</script><script>alert(1)</script>");
  assert.equal(p.webview.html.match(/<\/script>/g)!.length, 4, "only the data block and the three panel scripts close");
});


test("the budget is shown as MaQI's meter, in the panel and the status bar", async () => {
  const p = panel();
  await p.send({ type: "ready" });
  assert.deepEqual(p.last().credits, { spent: 0.25, budget: 10, currency: "USD" });
  assert.deepEqual(p.meters.at(-1), { spent: 0.25, budget: 10, currency: "USD" });
});

test("the model list says which LLM answers", async () => {
  const p = panel();
  await p.send({ type: "ready" });
  assert.deepEqual(p.last().modelLabels, { fast: "DeepSeek V4.1 Flash" });
});

test("the context the agent reports is shown, and forgotten with a new chat", async () => {
  const p = panel();
  await p.send({ type: "send", text: "usage" });
  assert.deepEqual(p.last().usage, { used: 40_600, size: 64_000 });
  p.view.newChat();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(p.last().usage, null);
});

test("Compact is offered only by an agent that announces it, and then reaches it", async () => {
  const p = panel(true, "en", "IPSA", { commands: true });
  await p.send({ type: "send", text: "hello" });
  assert.deepEqual(p.last().commands, ["compact"]);
  await p.send({ type: "compact" });
  assert.deepEqual(texts(p.last()).slice(-2), ["/compact", "you said: /compact"]);
  await p.send({ type: "clear" });
  assert.deepEqual([texts(p.last()), p.last().commands], [[], []]);
});

test("an agent without a compact command is compacted by the extension, never sent /compact as a question", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")) });
  await p.send({ type: "send", text: "hello" });
  assert.deepEqual(p.last().commands, []);
  await p.send({ type: "compact" });
  const after = texts(p.last());
  assert.deepEqual(after.slice(0, 2), ["hello", "you said: hello"]);
  assert.equal(after.at(-1), "conversation compacted: the next message starts a fresh agent session with the conversation condensed");
  await p.send({ type: "send", text: "next" });
  // a fresh session (not the resumed one), handed the condensed conversation
  assert.match(texts(p.last()).at(-1), /^you said: The conversation so far .*Student: hello/s);
  p.view.newChat();
});

test("pasted images reach an agent that reads them, and are shown in the question", async () => {
  const p = panel(true, "en", "IPSA", { images: true });
  await p.send({ type: "send", text: "images", images: [{ mimeType: "image/png", data: "AAA" }] });
  const s = p.last();
  assert.deepEqual(texts(s), ["images", "images=image/png:AAA"]);
  assert.deepEqual(s.transcript[0].images, ["data:image/png;base64,AAA"]);
  p.view.newChat();
});

test("an agent that does not read images: the student is told, the text still goes", async () => {
  const p = panel();
  await p.send({ type: "send", text: "images", images: [{ mimeType: "image/png", data: "AAA" }] });
  assert.deepEqual(texts(p.last()), ["images", "this agent does not read images: they were not sent", "images=none"]);
  p.view.newChat();
});

test("only images are accepted from a paste, nothing else", async () => {
  const p = panel(true, "en", "IPSA", { images: true });
  await p.send({ type: "send", text: "images", images: [{ mimeType: "text/html", data: "PHNjcmlwdD4=" }] });
  assert.deepEqual(texts(p.last()), ["images", "images=none"]);
  p.view.newChat();
});

test("the agent's name in the panel opens the agent picker", async () => {
  const p = panel();
  await p.send({ type: "pickAgent" });
  assert.deepEqual(executed, ["bulkhours.pickAgent"]);
});

test("one menu offers the school's models with their prices and the student's own agents", async () => {
  settings.extraAgents = [{ id: "claude", label: "Claude Code (Max)", command: "npx" }];
  const p = panel();
  await p.send({ type: "ready" });
  const s = p.last();
  assert.deepEqual(s.modelPrices, { fast: { in: 0.3, out: 1.2 } });
  assert.deepEqual(s.agents, [{ id: "", label: "Fake agent" }, { id: "claude", label: "Claude Code (Max)" }]);
  assert.equal(s.agentId, "");
  await p.send({ type: "choose", agent: "claude" });
  assert.equal(settings.agent, "claude");
  assert.equal(p.last().agentId, "claude");
  await p.send({ type: "choose", agent: "", model: "code" });
  assert.deepEqual([settings.agent, p.last().agentId, p.last().model], ["", "", "code"]);
  delete settings.extraAgents; delete settings.agent;
});

test("after a window reload the menu still offers the school's models, not only the student's agents", async () => {
  settings.extraAgents = [{ id: "claude", label: "Claude Code (Max)", command: "npx" }];
  const p = panel(true, "en", "IPSA", { fresh: true });
  await p.send({ type: "ready" });
  assert.deepEqual(p.last().models, ["fast", "code"]);
  assert.deepEqual(p.last().agents.map((a: any) => a.id), ["", "claude"]);
  delete settings.extraAgents;
});

const quiet = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a quiet agent is paused to free memory, and comes back with the conversation", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")), idleMs: 80 });
  await p.send({ type: "send", text: "remember apple" });
  await quiet(250);
  assert.ok(texts(p.last()).includes("the agent was paused to free memory: it comes back, with the conversation, at your next message"));
  await p.send({ type: "send", text: "recall" });
  const t = texts(p.last());
  assert.match(t.at(-1), /^I remember apple \(pid \d+\)$/);
  p.view.newChat();
});

test("an agent that cannot resume is never paused: it would forget", async () => {
  const p = panel(true, "en", "IPSA", { idleMs: 50 });
  await p.send({ type: "send", text: "hello" });
  await quiet(200);
  assert.deepEqual(texts(p.last()), ["hello", "you said: hello"]);
  p.view.newChat();
});

test("a new chat forgets the paused conversation", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")), idleMs: 60 });
  await p.send({ type: "send", text: "remember pear" });
  await quiet(200);
  p.view.newChat();
  await p.send({ type: "send", text: "recall" });
  assert.equal(texts(p.last())[0], "recall");
  assert.match(texts(p.last()).at(-1), /^I remember nothing/);
  p.view.newChat();
});

test("a conversation survives a window reload, and the agent is handed it", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const before = panel(true, "en", "IPSA", { state });
  await before.send({ type: "send", text: "hello" });
  before.view.dispose();                                  // the window reloads
  const after = panel(true, "en", "IPSA", { state });
  await after.send({ type: "ready" });
  assert.deepEqual(texts(after.last()), ["hello", "you said: hello"]);
  await after.send({ type: "send", text: "next" });
  // the fake agent cannot resume: a new session gets the conversation first
  assert.match(texts(after.last()).at(-1), /^you said: The conversation so far .*\n\nStudent: hello\n\nAssistant: you said: hello$/s);
  after.view.newChat();
});

test("another model takes the conversation over; a new chat starts clean", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  await p.send({ type: "choose", agent: "", model: "code" });
  await p.send({ type: "send", text: "go on" });
  assert.match(texts(p.last()).at(-1), /^you said: The conversation so far/);
  p.view.newChat();
  await p.send({ type: "send", text: "fresh" });
  assert.deepEqual(texts(p.last()), ["fresh", "you said: fresh"]);
  p.view.newChat();
});

test("an older conversation reopens from the history, and its title shows beside the panel's name", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const p = panel(true, "en", "IPSA", { state });
  await p.send({ type: "send", text: "first topic" });
  p.view.newChat();
  await p.send({ type: "send", text: "second topic" });
  const list = p.view.conversations();
  assert.deepEqual(list.map((c: any) => c.title), ["second topic", "first topic"]);
  await p.view.open(list[1].file);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(texts(p.last()), ["first topic", "you said: first topic"]);
  assert.equal(p.description(), "first topic");
  await p.view.rename("Le premier sujet");
  assert.equal(p.description(), "Le premier sujet");
  assert.ok(p.view.conversations().some((c: any) => c.title === "Le premier sujet"));
  p.view.newChat();
});

test("the agent is told which models read images, and the menu says so", async () => {
  const p = panel();
  await p.send({ type: "send", text: "vision" });
  assert.equal(texts(p.last()).at(-1), "vision=fast");
  assert.deepEqual(p.last().modelVision, ["fast"]);
  p.view.newChat();
});

test("the student's own image-models setting replaces the school's list", async () => {
  settings.imageModels = ["code"];
  const p = panel();
  await p.send({ type: "send", text: "vision" });
  assert.equal(texts(p.last()).at(-1), "vision=code");
  assert.deepEqual(p.last().modelVision, ["code"]);
  delete settings.imageModels;
  p.view.newChat();
});

test("restarting the assistant stops its agent only, and the conversation goes on", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")) });
  await p.send({ type: "send", text: "remember plum" });
  const first = texts(p.last());
  p.view.restart();
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(texts(p.last()).slice(0, first.length), first, "the conversation stays on screen");
  assert.ok(p.webview.html.includes("<html"), "the panel reloaded its page");
  await p.send({ type: "send", text: "recall" });
  assert.match(texts(p.last()).at(-1), /^I remember plum \(pid \d+\)$/);
  p.view.newChat();
});

test("while the agent works the panel knows since when, its last sign of life, and the spend so far", async () => {
  const p = panel();
  await p.send({ type: "ready" });                         // the budget is known before the turn
  const t0 = Date.now();
  await p.send({ type: "send", text: "wait" });
  const during = p.posted.filter((m) => m.type === "state" && m.busy && m.activity).at(-1);
  assert.ok(during, "a busy state carries the activity");
  assert.ok(during.activity.since >= t0 && during.activity.last >= during.activity.since);
  assert.equal(during.activity.spentAtStart, 0.25);
  assert.equal(p.last().activity, null, "a finished turn has no activity line");
  p.view.newChat();
});

test("Compact during a turn asks first, then stops the turn and compacts; a refusal changes nothing", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")) });
  await p.send({ type: "send", text: "hello" });
  confirmAnswer = "no";
  const busy = p.send({ type: "send", text: "wait" });           // a long turn
  await new Promise((r) => setTimeout(r, 120));
  await p.send({ type: "compact" });
  assert.equal(p.last().busy, true, "refused: the turn goes on");
  await busy;
  confirmAnswer = "yes";
  const busy2 = p.send({ type: "send", text: "wait" });
  await new Promise((r) => setTimeout(r, 120));
  await p.send({ type: "compact" });
  await busy2;
  await new Promise((r) => setTimeout(r, 100));
  const t = texts(p.last());
  assert.equal(p.last().busy, false);
  assert.equal(t.at(-1), "conversation compacted: the next message starts a fresh agent session with the conversation condensed");
  p.view.newChat();
});

// -- tabs: one per conversation, each running on its own (owner, 2026-11-12;
// architect bfd92a) ----------------------------------------------------------

const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); };

test("a conversation keeps working in its tab while the student asks something in another", async () => {
  const p = panel();
  const first = p.send({ type: "send", text: "wait" });           // a long turn
  await until(() => p.last()?.busy);
  const a = p.last().tab;
  p.view.newChat();                                               // + : a new tab
  await p.send({ type: "send", text: "hello" });
  const s = p.last();
  assert.notEqual(s.tab, a);
  assert.deepEqual(texts(s), ["hello", "you said: hello"]);
  assert.equal(s.tabs.find((x: any) => x.id === a).busy, true, "the first tab still works");
  await first;
  await p.send({ type: "tab", id: a });
  assert.deepEqual(texts(p.last()), ["wait", "waited the whole second"]);
  assert.equal(p.last().tabs.length, 2);
  p.view.dispose();
});

test("a tab is named by its first question, renamed in place, and the record keeps the name", async () => {
  const p = panel();
  await p.send({ type: "send", text: "why is my kernel slow?" });
  assert.equal(p.last().tabs[0].title, "why is my kernel slow?");
  await p.send({ type: "rename", id: p.last().tab, title: "Kernel speed" });
  assert.equal(p.last().tabs[0].title, "Kernel speed");
  assert.equal(p.description(), "Kernel speed");
  assert.ok(p.view.conversations().some((c: any) => c.title === "Kernel speed"));
  p.view.dispose();
});

test("a chat is renamed before its first question too, and starts with that name", async () => {
  const p = panel();
  await p.send({ type: "ready" });
  await p.view.rename("Ports study");
  assert.deepEqual([p.last().tabs[0].title, p.last().tabs[0].named], ["Ports study", true]);
  await p.send({ type: "send", text: "hello" });
  assert.equal(p.last().tabs[0].title, "Ports study");
  const c = p.view.conversations().find((x: any) => x.title === "Ports study");
  assert.equal(p.view.store.read(c!.file)!.name.startsWith("ports-study"), true);
  p.view.dispose();
});

test("a renamed chat's dashboard folder takes its name, once nobody works in it, and never another chat's", async () => {
  const home = mkdtempSync(join(tmpdir(), "bh-home-")), was = process.env.HOME, a = join(home, "a");
  mkdirSync(a); process.env.HOME = home;
  try {
    const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", a]]) }), tab = () => (p.view as any).active;
    const at = (n: string) => join(a, "dashboards", n), has = (n: string) => existsSync(join(at(n), "dashboard.html"));
    await p.send({ type: "ready" });
    await p.send({ type: "send", text: "here i do care about ports" });
    const first = tab().name;
    mkdirSync(at(first), { recursive: true }); writeFileSync(join(at(first), "dashboard.html"), "<p>ports</p>");
    await p.send({ type: "ownDashboard" });
    await p.send({ type: "send", text: "again" });
    assert.ok(has(first), "a chat nobody renamed keeps its folder");
    await p.view.rename("Ports");
    assert.deepEqual([has(first), has("ports"), tab().pageDir(), p.view.store.read(tab().conversation.file)!.board], [false, true, at("ports"), at("ports")]);
    assert.equal(pages.at(-1), join(at("ports"), "dashboard.html"), "the open tab goes on at the new place");
    const turn = p.send({ type: "send", text: "wait" });
    await until(() => p.last()?.busy);
    await p.view.rename("Harbours");
    assert.ok(has("ports"), "not under an answer being written");
    await turn;
    await p.send({ type: "send", text: "next" });
    assert.ok(has("harbours") && !has("ports"), "at the next question");
    mkdirSync(at("ships")); writeFileSync(join(at("ships"), "dashboard.html"), "another chat's");
    await p.view.rename("Ships");
    assert.deepEqual([tab().pageDir(), readFileSync(join(at("ships"), "dashboard.html"), "utf8")], [at("harbours"), "another chat's"]);
    p.view.dispose();
  } finally { process.env.HOME = was; }
});

test("a chat keeps its dashboard when its folder changes, one without can take one that exists; its assistant is told", async () => {
  const home = mkdtempSync(join(tmpdir(), "bh-home-")), was = process.env.HOME, make = (d: string) => { mkdirSync(join(home, d), { recursive: true }); return join(home, d); };
  const a = make("a"), code = make("src/hormuz"), kept = make("dashboards/ships");
  writeFileSync(join(kept, "dashboard.html"), "ships");
  process.env.HOME = home;
  try {
    const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", a]]) }), tab = () => (p.view as any).active;
    await p.send({ type: "ready" });
    await p.send({ type: "send", text: "hello" });
    assert.equal(p.last().hasDashboard, false);
    pickFrom = (items) => items.at(-1);
    await p.send({ type: "ownDashboard" });
    assert.match(p.posted.filter((m: any) => m.type === "insert").at(-1).text, /Draw basic graphs/);
    pickFrom = (items) => items.find((i: any) => i.label === "ships");
    await p.send({ type: "ownDashboard" });
    assert.equal(pages.at(-1), join(kept, "dashboard.html"));
    assert.deepEqual([p.last().hasDashboard, tab().permissions.grants.map((g: any) => g.of)], [true, [realpathSync(kept)]]);
    assert.match(await tab().noteFor({}), /dashboards\/ships\/dashboard\.html\] This conversation's dashboard, it exists/);
    const again = async () => /\[dashboard:[^\n]*/.exec(await tab().noteFor({ resumed: true }))?.[0] ?? "";
    assert.equal(await again(), "", "told once");
    for (const f of ["build.py", "page.html"]) writeFileSync(join(kept, f), "");
    assert.match(await again(), /one more entry of `views` in its page\.html, never another HTML file.*never delete or move build\.py.*build\.py beside it writes it/);
    unlinkSync(join(kept, "build.py"));
    assert.match(await again(), /No build\.py is beside it.*write build\.py and page\.html beside it again/, "deleted: said at the next question");
    tab().toldBoard = "";
    assert.match(await again(), /never another HTML file/, "and after a reload, to an agent that comes back");
    tab().move(code);
    assert.equal(tab().pageDir(), kept);
    assert.equal(p.view.store.read(tab().conversation.file)!.board, kept, "and in its record");

    tab().clear(); tab().move(a);
    await p.send({ type: "send", text: "another" });
    const own = tab().pageDir(); mkdirSync(own, { recursive: true }); writeFileSync(join(own, "dashboard.html"), "own");
    tab().move(code);
    assert.deepEqual([tab().pageDir(), tab().hasDashboard()], [own, true]);
    p.view.dispose();
  } finally { process.env.HOME = was; pickFrom = () => undefined; }
});

test("closing a working tab asks first; a refusal keeps it, the last tab closed leaves an empty one", async () => {
  const p = panel();
  confirmAnswer = "no";
  const turn = p.send({ type: "send", text: "wait" });
  await until(() => p.last()?.busy);
  await p.send({ type: "closeTab", id: p.last().tab });
  assert.equal(p.last().tabs.length, 1);
  assert.equal(p.last().busy, true, "refused: the turn goes on");
  await turn;
  confirmAnswer = "yes";
  const id = p.last().tab;
  await p.send({ type: "closeTab", id });
  const s = p.last();
  assert.equal(s.tabs.length, 1);
  assert.notEqual(s.tab, id);
  assert.deepEqual(s.transcript, []);
  assert.equal(p.view.conversations().length, 1, "the closed conversation stays in the history");
  p.view.dispose();
});

test("the open tabs come back after a window reload, each agent started only at its next message", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const workspace = new Map<string, unknown>();
  const before = panel(true, "en", "IPSA", { state, workspace });
  await before.send({ type: "send", text: "first topic" });
  before.view.newChat();
  await before.send({ type: "send", text: "second topic" });
  before.view.newChat();                                          // an empty tab is not kept
  await before.send({ type: "tab", id: before.last().tabs[0].id });
  before.view.dispose();
  const after = panel(true, "en", "IPSA", { state, workspace });
  await after.send({ type: "ready" });
  const s = after.last();
  assert.deepEqual(s.tabs.map((x: any) => x.title), ["first topic", "second topic"]);
  assert.deepEqual(texts(s), ["first topic", "you said: first topic"], "the tab shown before is shown again");
  assert.equal((after.view as any).tabs.some((t: any) => t.session), false, "no agent started by the reload");
  after.view.dispose();
});

test("on a platform the open chats are kept with the account: another browser, two windows, a list used first", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const at = () => { const p = panel(true, "en", "MaQI", { state, workspace: new Map() }); (p.view as any).school.connection = {}; return p; };
  const titles = (p: any) => p.last().tabs.map((x: any) => x.title);
  const a = at(); await a.send({ type: "ready" });
  await a.send({ type: "send", text: "hormuz" });
  a.view.newChat(); await a.send({ type: "send", text: "hackathon" });
  // Another browser, with no memory of its own.
  const b = at(); await b.send({ type: "ready" });
  assert.deepEqual(titles(b), ["hormuz", "hackathon"]);
  assert.equal(b.last().transcript[0].text, "hackathon", "the one shown last");
  // Both open: a chat begun in one is not lost when the other saves.
  b.view.newChat(); await b.send({ type: "send", text: "third" });
  await a.send({ type: "tab", id: a.last().tabs[0].id });
  // The list of chats used before the panel is ready.
  const c = at(), third = c.view.chats().mine.find((x: any) => x.title === "third")!;
  await c.view.open(third.file); await c.send({ type: "ready" });
  assert.deepEqual(titles(c), ["hormuz", "hackathon", "third"]);
  // Closed by the person: gone from the next window, the others stay.
  await c.send({ type: "closeTab", id: c.last().tabs[1].id });
  const d = at(); await d.send({ type: "ready" });
  assert.deepEqual(titles(d), ["hormuz", "third"]);
  assert.equal(statSync(join((d.view as any).stateDir, "open-chats.json")).mode & 0o777, 0o600);
  for (const p of [a, b, c, d]) p.view.dispose();
});

test("choosing another model changes the shown tab only", async () => {
  const p = panel();
  await p.send({ type: "send", text: "hello" });
  const a = p.last().tab;
  p.view.newChat();
  await p.send({ type: "choose", agent: "", model: "code" });
  assert.equal(p.last().model, "code");
  await p.send({ type: "tab", id: a });
  assert.equal(p.last().model, "fast", "the first tab keeps the model it runs");
  p.view.dispose();
});

test("no more than three conversations work at once", async () => {
  const p = panel();
  const turns = [];
  for (let i = 0; i < 3; i++) {
    if (i) p.view.newChat();
    turns.push(p.send({ type: "send", text: "wait" }));
    await until(() => p.last()?.busy);
  }
  p.view.newChat();
  await p.send({ type: "send", text: "hello" });
  assert.match(texts(p.last()).at(-1), /3 conversations are already working/);
  await Promise.all(turns);
  p.view.dispose();
});

test("a conversation picked in the history shows its tab when it is open, else opens one", async () => {
  const p = panel();
  await p.send({ type: "send", text: "first topic" });
  const a = p.last().tab;
  p.view.newChat();
  await p.send({ type: "send", text: "second topic" });
  const [second, first] = p.view.conversations();
  await p.view.open(first.file);
  assert.equal(p.last().tab, a, "already open: its tab is shown");
  assert.equal(p.last().tabs.length, 2);
  await p.send({ type: "closeTab", id: p.last().tabs[1].id });
  await p.view.open(second.file);
  assert.equal(p.last().tabs.length, 2, "closed: it opens in a tab of its own");
  assert.deepEqual(texts(p.last()), ["second topic", "you said: second topic"]);
  p.view.dispose();
});

test("a variant signed in by its machine shows where it works, never a sign-in button", async () => {
  const p = panel(false, "en", "MaQI", { platform: true });
  await p.send({ type: "ready" });
  assert.deepEqual([p.last().signedIn, p.last().interactive], [false, false]);
  assert.match(p.webview.html, /works on its own servers/);
});

test("an empty tab presents the recent conversations, and one click reopens one", async () => {
  const p = panel();
  await p.send({ type: "ready" });                    // the panel is open
  await p.send({ type: "send", text: "first topic" });
  p.view.newChat();
  await p.send({ type: "send", text: "second topic" });
  p.view.newChat();                                   // an empty tab
  await p.send({ type: "model", model: "fast" });     // any redraw
  const recent = p.last().recent;
  assert.deepEqual(recent.map((r: any) => [r.title, r.questions]), [["second topic", 1], ["first topic", 1]]);
  await p.send({ type: "openConversation", file: recent[1].file });
  assert.deepEqual(texts(p.last()), ["first topic", "you said: first topic"]);
  await p.send({ type: "openConversation", file: "/etc/passwd" });
  assert.deepEqual(texts(p.last()), ["first topic", "you said: first topic"], "only a listed conversation opens");
  p.view.dispose();
});

// Session names, run directories, status for monitoring (owner, 2026-11-12).
test("a session is named at its first question; its agent is told its name and run directory; its status is kept for monitoring", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const p = panel(true, "en", "IPSA", { state });
  await p.send({ type: "send", text: "whoami now" });
  const s = p.last();
  assert.equal(s.tabs[0].name, "whoami-now");
  assert.deepEqual(texts(s).at(-1), `whoami-now|${join(state, "sessions", "whoami-now")}`);
  // Its page from before 1.3 and a served one: behind the one Dashboard button.
  const renders = join(state, "sessions", "whoami-now", "renders"), offered: string[][] = [];
  writeFileSync(join(renders, "explorer.html"), "<p>hi</p>");
  await p.send({ type: "ownDashboard" });
  assert.equal(pages.at(-1), join(renders, "explorer.html"));
  writeFileSync(join(renders, "monitor.url"), "http://localhost:8501/\n");
  pickFrom = (items) => { offered.push(items.map((x: any) => x.label).sort()); return items.find((x: any) => x.label === "monitor"); };
  await p.send({ type: "ownDashboard" });
  pickFrom = () => undefined;
  assert.deepEqual([offered, links], [[["explorer.html", "monitor"]], ["http://localhost:8501/"]]);
  const read = () => JSON.parse(readFileSync(join(state, "sessions", "whoami-now", "session.json"), "utf8"));
  assert.deepEqual([read().state, read().questions, read().title, read().name], ["idle", 1, "whoami now", "whoami-now"]);
  const turn = p.send({ type: "send", text: "wait" });
  await until(() => p.last()?.busy);
  assert.equal(read().state, "working");
  await turn;
  assert.equal(read().state, "idle");
  await p.send({ type: "rename", id: p.last().tab, title: "Kernel study" });
  assert.deepEqual([p.last().tabs[0].title, p.last().tabs[0].name, read().title], ["Kernel study", "whoami-now", "Kernel study"],
    "a rename is the title's; the name stays the run directory's key");
  p.view.dispose();
});

test("a tab with no question yet has no name, no run directory, no status", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const p = panel(true, "en", "IPSA", { state });
  await p.send({ type: "ready" });
  assert.equal(p.last().tabs[0].name, "");
  assert.equal(existsSync(join(state, "sessions")), false);
  p.view.dispose();
});

// A conversation another tool prepared (owner, 2026-11-12: "i told you to
// create a new alpha conversation"): a record with its first request written
// and never run. It opens as its own tab when the panel loads, with a Start
// button; the request is run as it is, not asked twice.
test("a conversation prepared with its first request opens as its own tab, and Start runs that request once", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const dir = join(state, "conversations", "seeded"); mkdirSync(dir, { recursive: true });
  const file = join(dir, "1794504546332-0000-821a929e.jsonl");
  writeFileSync(file, JSON.stringify({ t: "header", v: 1, agent: "fake", session: "never-run", model: "fast", school: "ipsa", cwd: folder, created: "2026-11-12T17:29:06.358Z" }) + "\n"
    + JSON.stringify({ t: "title", title: "alpha" }) + "\n"
    + JSON.stringify({ t: "prompt", content: [{ type: "text", text: "hello alpha" }] }) + "\n");
  const p = panel(true, "en", "IPSA", { state });
  await p.send({ type: "ready" });
  const s = p.last();
  assert.deepEqual(s.tabs.map((x: any) => [x.title, x.name]), [["alpha", "alpha"]], "its own tab, named");
  assert.deepEqual([texts(s), s.pending, s.busy], [["hello alpha"], true, false], "its request is shown, waiting for Start");
  await p.send({ type: "runPending" });
  const done = p.last();
  assert.deepEqual(texts(done), ["hello alpha", "you said: hello alpha"], "run as written, not asked twice");
  assert.equal(done.pending, false);
  assert.equal(readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith('{"t":"prompt"')).length, 1, "the record holds the request once");
  await p.send({ type: "runPending" });
  assert.deepEqual(texts(p.last()), ["hello alpha", "you said: hello alpha"], "nothing left to start");
  p.view.dispose();
});

const said = (p: any) => [...p.last().transcript].reverse().find((e: any) => e.kind === "agent")?.text;
async function eventually(done: () => unknown): Promise<void> {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(done(), "waited 5 s in vain");
}

test("an edit in the working folder runs at once; outside it the person is asked, with the reason", async () => {
  const p = panel();
  await p.send({ type: "send", text: `edit ${folder}/src/a.py` });
  await eventually(() => said(p) === "allow-once");
  assert.deepEqual(p.last().asks, []);

  const outside = join(mkdtempSync(join(tmpdir(), "bh-out-")), "b.py");
  const turn = p.send({ type: "send", text: `edit ${outside}` });
  await eventually(() => p.last()?.asks.length);
  const [ask] = p.last().asks;
  assert.match(ask.title, /^write · .*b\.py$/);
  assert.equal(ask.why, "Outside the working folder");
  await p.send({ type: "permission", id: ask.id, optionId: "reject-once" });
  await turn;
  assert.match(said(p), /reject-once$/);
});

test("a protected file is refused without asking, and the conversation says so", async () => {
  const p = panel();
  await p.send({ type: "send", text: `edit ${folder}/AGENTS.md` });
  await eventually(() => said(p) === "reject-once");
  assert.ok(p.last().transcript.some((e: any) => e.kind === "notice" && /AGENTS\.md is protected/.test(e.text)));
  assert.deepEqual(p.last().asks, []);
});

test("a command kept in the folder runs at once; one with full access is asked each time, without an always", async () => {
  const p = panel();
  await p.send({ type: "send", text: "run make all" });
  await eventually(() => said(p) === "allow-once");
  assert.deepEqual(p.last().asks, []);
  await p.send({ type: "newChat" });
  const turn = p.send({ type: "send", text: "full make install" });
  await eventually(() => p.last()?.asks.length);
  const [ask] = p.last().asks;
  assert.equal(ask.title, "bash · make install");
  assert.match(ask.why, /Full access/);
  assert.deepEqual(ask.options.map((o: any) => o.name), ["Allow once", "Reject"]);
  await p.send({ type: "permission", id: ask.id, optionId: "reject-once" });
  await turn;
});

test("a folder always allowed is listed in the chat's permissions, taken back there, and unknown to other chats", async () => {
  const p = panel();
  const out = mkdtempSync(join(tmpdir(), "bh-always-"));
  const asked = async (pick: number) => {
    const turn = p.send({ type: "send", text: `edit ${out}/a.py` });
    await eventually(() => p.last()?.asks.length);
    const [ask] = p.last().asks;
    await p.send({ type: "permission", id: ask.id, optionId: ask.options[pick].id });
    await turn;
  };
  await asked(1);
  assert.deepEqual(p.last().permissions.grants, [{ of: out, name: `${basename(out)}/` }]);
  await p.send({ type: "send", text: `edit ${out}/b.py` });
  assert.match(said(p), /allow-once$/);
  await p.send({ type: "permissions", drop: 0 });
  assert.deepEqual(p.last().permissions.grants, []);
  await asked(2);
  assert.match(said(p), /reject-once$/);
  await p.send({ type: "permissions", inside: "read", outside: "everything" });
  assert.deepEqual([p.last().permissions.inside, p.last().permissions.outside], ["read", "ask"], "an unknown choice changes nothing");
  await p.send({ type: "send", text: `edit ${folder}/a.py` });
  assert.ok(texts(p.last()).some((x: string) => /Refused by this chat's permissions: .*a\.py/.test(x)));
  dialog = out;
  await p.send({ type: "permissions", add: true });
  assert.equal(p.last().permissions.grants[0].of, out);
  await p.send({ type: "newChat" });
  assert.deepEqual(p.last().permissions, { inside: "free", outside: "ask", grants: [] });
});

test("asked to see each edit first: its lines are in the question, nothing is written before the answer, and a new chat asks too", async () => {
  const p = panel(), dir = mkdtempSync(join(realpathSync(folder!), "ask-")), file = join(dir, "a.py");
  const asked = async (text: string) => { const turn = p.send({ type: "send", text }); await eventually(() => p.last()?.asks.length); return { turn, ask: p.last().asks[0] }; };
  const answer = (ask: any, i: number) => p.send({ type: "permission", id: ask.id, optionId: ask.options[i].id });
  writeFileSync(file, "one\ntwo\n");
  await p.send({ type: "permissions", inside: "ask" });
  const no = await asked(`edit ${file}=three`);
  assert.deepEqual(no.ask.changes.map((c: any) => [c.path, c.isNew, c.added, c.removed, c.hunks[0].rows.map((r: any) => r.sign + r.text)]), [[file, false, 1, 2, ["-one", "-two", "+three"]]]);
  assert.deepEqual(no.ask.options.map((o: any) => o.name), ["Apply", "Apply all in this answer", "Refuse"]);
  diffs.length = 0;
  await p.send({ type: "preview", id: no.ask.id, i: 0 });
  assert.deepEqual([diffs.length, diffs[0][2]], [1, "a.py: now ↔ proposed"]);
  await answer(no.ask, 2); await no.turn;
  assert.equal(readFileSync(file, "utf8"), "one\ntwo\n", "refused: not a byte changed");
  // Changed while it was read: asked again, on the file as it is.
  const late = await asked(`edit ${file}=three`);
  writeFileSync(file, "mine\n");
  await answer(late.ask, 0);
  await eventually(() => p.last().asks[0] && p.last().asks[0].id !== late.ask.id);
  const again = p.last().asks[0];
  assert.match(again.why, /changed while you were reading/);
  assert.equal(readFileSync(file, "utf8"), "mine\n");
  await answer(again, 0); await late.turn;
  assert.equal(readFileSync(file, "utf8"), "three");
  // The rest of an answer, and no longer.
  const all = await asked(`edit ${file}=four`);
  await answer(all.ask, 1); await all.turn;
  assert.equal(readFileSync(file, "utf8"), "four");
  assert.deepEqual(p.last().permissions, { inside: "ask", outside: "ask", grants: [] }, "over with the answer");
  const next = await asked(`edit ${file}=five`);
  await answer(next.ask, 2); await next.turn;
  // Another chat, and one opened after a reload, ask as well.
  await p.send({ type: "newChat" });
  assert.equal(p.last().permissions.inside, "ask");
  await p.send({ type: "permissions", inside: "read" });
  await p.send({ type: "send", text: "hello" });
  await p.send({ type: "newChat" });
  assert.equal(p.last().permissions.inside, "ask", "read only is for one chat");
  await p.send({ type: "permissions", inside: "free" });
  await p.send({ type: "send", text: "hello" });
  await p.send({ type: "newChat" });
  assert.equal(p.last().permissions.inside, "free");
  p.view.dispose();
});

test("accepting the rest of an answer covers its edits in the folder, never its commands", () => {
  const rules = { folder: folder!, home: "/home/x", permissions: { inside: "ask" as const, outside: "ask" as const, grants: [], rest: true }, trusted: true };
  assert.deepEqual([{ rawInput: { file_path: `${folder}/a.py` }, title: "edit" }, { rawInput: { file_path: "/elsewhere/a.py" }, title: "edit" }, { rawInput: { file_path: `${folder}/.git/config` }, title: "edit" },
    { rawInput: { command: "make", sandbox_permissions: "workspace-write" }, title: "bash" }].map((a) => judge(rules, a).decision), ["allow", "ask", "reject", "ask"]);
});

test("found again: a message is searched in every chat, and its chat opens there, notices or not", async () => {
  const p = panel(), finds = () => p.posted.filter((m: any) => m.type === "find");
  await p.send({ type: "send", text: "The Ormuz débit" });
  await p.send({ type: "newChat" });
  await p.send({ type: "send", text: "another subject" });
  const hits = (q: string) => p.view.search(q).found;
  assert.deepEqual(hits("debit").map((f: any) => [f.kind, f.title]), [["agent", "The Ormuz débit"], ["user", "The Ormuz débit"]]);
  assert.deepEqual(p.view.search("d"), { found: [], more: 0 });
  // Open in a tab, with a notice its record has not: found by its text.
  const first = (p.view as any).tabs[0], answer = hits("debit")[0];
  first.transcript = [{ kind: "notice", text: "said here only" }, ...first.transcript];
  await p.view.open(answer.file, { said: answer, typed: "débit" });
  assert.deepEqual(finds().at(-1), { type: "find", tab: first.id, at: answer.at + 1, words: ["debit"] });
  // Closed: read back from its record. What was said since is found too.
  await p.send({ type: "send", text: "the harbour" });
  assert.equal(hits("harbour").length, 2);
  await p.send({ type: "closeTab", id: first.id });
  await p.view.open(answer.file, { said: hits("harbour")[1], typed: "harbour" });
  assert.equal(p.last().transcript[finds().at(-1).at].text, "the harbour");
  p.view.dispose();
});

test("a protected file is refused to an agent that writes without asking", async () => {
  const p = panel();
  await p.send({ type: "send", text: `sneak ${folder}/CLAUDE.md` });
  assert.match(said(p), /refused$/);
  assert.equal(written.has(join(folder!, "CLAUDE.md")), false);
  await p.send({ type: "send", text: `sneak ${folder}/sneak.py` });
  assert.match(said(p), /wrote$/);
});

test("a computation left running keeps its agent: no pause, and nothing stops it without a yes", async () => {
  const p = panel(true, "en", "IPSA", { store: mkdtempSync(join(tmpdir(), "bh-store-")), idleMs: 80 });
  await p.send({ type: "send", text: "job 1.2" });
  const pid = said(p).match(/pid \d+/)[0];
  await quiet(300);
  assert.ok(!texts(p.last()).some((x: string) => /paused to free memory/.test(x)));
  warned.length = 0;
  confirmAnswer = "no";
  await p.send({ type: "compact" });
  await p.send({ type: "model", model: p.last().models[1] });
  await p.send({ type: "send", text: "job 0.1" });
  confirmAnswer = "yes";
  assert.equal(warned.length, 2, "asked before Compact and before another model");
  assert.ok(warned.every((w) => /still running/.test(w)));
  assert.ok(said(p).includes(pid), "the same agent goes on");
  await eventually(() => texts(p.last()).some((x: string) => /paused to free memory/.test(x)));
});

test("each chat has its own working folder, changed at any time, with the conversation carried over", async () => {
  const top = folder = mkdtempSync(join(tmpdir(), "bh-top-")), project = join(top, "work/project-a");
  mkdirSync(join(project, "dashboards"), { recursive: true });
  writeFileSync(join(project, "dashboards/mine.py"), "import streamlit as st\n");
  const workspace = new Map<string, unknown>(), state = mkdtempSync(join(tmpdir(), "bh-gstate-"));
  const p = panel(true, "en", "IPSA", { workspace, state });
  await p.send({ type: "ready" });
  await p.send({ type: "send", text: "where" });
  await eventually(() => said(p));
  assert.equal(said(p), `${top}|read-only`, "every write asks, so the rules always answer");
  await p.send({ type: "newChat" });
  const [one, two] = p.last().tabs.map((x: any) => x.id);
  await p.send({ type: "tab", id: one });

  // Into work/, then project-a/, then taken.
  const steps = ["$(folder) work", "$(folder) project-a", "$(check) Work in project-a"];
  pickFrom = (items) => { const step = steps.shift(); return items.find((i) => i.label === step); };
  await p.send({ type: "folder" });
  assert.equal(p.last().tabs.length, 2, "the same chat, no new one");
  assert.deepEqual(p.last().folder, { name: "project-a", path: project });
  assert.equal(p.last().hasDashboard, true, "the folder's own");
  assert.match(texts(p.last()).at(-1), /now works in .*project-a/);
  await p.send({ type: "send", text: "go on" });
  await eventually(() => /The conversation so far/.test(said(p)));
  await p.send({ type: "send", text: "where" });
  await eventually(() => said(p)?.startsWith(project));
  assert.equal(said(p), `${project}|read-only`);

  await p.send({ type: "tab", id: two });
  assert.deepEqual([p.last().folder.path, p.last().hasDashboard], [top, false], "the other chat keeps its folder");

  // After a reload it is still there, and the history of the open folder lists it.
  const again = panel(true, "en", "IPSA", { workspace, state });
  await again.send({ type: "ready" });
  assert.equal(again.last().folder.path, project);
  assert.deepEqual(again.view.conversations().map((c) => c.cwd), [project]);
});

test("a turn is stopped before its chat changes folder, or the folder stays", async () => {
  const top = folder = mkdtempSync(join(tmpdir(), "bh-top-")), other = join(top, "b");
  mkdirSync(other);
  const p = panel();
  await p.send({ type: "ready" });
  void p.send({ type: "send", text: "wait" });
  await eventually(() => p.last().busy);
  confirmAnswer = "no";
  await p.view.pickFolder({ fsPath: other } as any);
  assert.equal(p.last().folder.path, top);
  confirmAnswer = "yes";
  await p.view.pickFolder({ fsPath: other } as any);
  assert.deepEqual([p.last().folder.path, p.last().busy], [other, false]);
});

test("a home is refused as working folder; the folder dialog chooses another", async () => {
  const p = panel();
  const { homedir } = await import("node:os");
  warned.length = 0;
  await p.view.pickFolder({ fsPath: homedir() } as any);
  assert.match(warned[0], /not your whole home/);
  assert.equal(p.view.workingFolder(), folder);
  dialog = mkdtempSync(join(tmpdir(), "bh-dialog-"));
  pickFrom = (items) => items.at(-1);
  await p.view.pickFolder();
  assert.equal(p.view.workingFolder(), dialog);
  pickFrom = () => undefined;
  await p.view.pickFolder();
  assert.equal(p.view.workingFolder(), dialog, "dismissed: unchanged");
});

test("an app of the folder is behind the Dashboard button: it starts and opens, stops, or says why it did not start", async () => {
  const project = mkdtempSync(join(tmpdir(), "bh-dash-"));
  mkdirSync(join(project, "dashboards"));
  writeFileSync(join(project, "dashboards", "news.py"), "import streamlit as st\n");
  const file = join(project, "dashboards", "news.py");
  settings.defaultInterpreterPath = fileURLToPath(new URL("./fixtures/fake-python.sh", import.meta.url));
  const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", project]]) });
  await p.send({ type: "ready" });
  assert.deepEqual([p.last().running, p.last().hasDashboard], [[], true]);
  const before = links.length;
  await p.send({ type: "dashboard", file: "/etc/hosts" });
  assert.equal(links.length, before, "only one that runs is reached by its name");
  await p.send({ type: "ownDashboard" });
  assert.match(links.at(-1)!, /^http:\/\/localhost:\d+\/[0-9a-f]{48}\/$/);
  assert.equal(p.last().running[0].state, "running");
  await p.send({ type: "dashboard", file, stop: true });
  await eventually(() => p.last().running.length === 0);
  settings.defaultInterpreterPath = "/nowhere/python";
  await p.send({ type: "ownDashboard" });
  assert.match(p.last().transcript.at(-1).text, /dashboard news did not open: .*ENOENT/);
  delete settings.defaultInterpreterPath;
});

test("each chat has its own dashboard, drawn from the person's data: until then the button writes the request", async () => {
  const folder = mkdtempSync(join(tmpdir(), "bh-own-"));
  settings.defaultInterpreterPath = "python3";
  const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", folder]]) });
  await p.send({ type: "ready" });
  const written = () => p.posted.filter((m: any) => m.type === "insert").map((m: any) => m.text);
  await p.send({ type: "ownDashboard" });
  assert.deepEqual([written(), existsSync(join(folder, "dashboards"))], [["Draw basic graphs from my data"], false]);
  await p.send({ type: "send", text: "hello" });
  const name = (p.view as any).active.name, dir = join(folder, "dashboards", name), page = join(dir, "dashboard.html");
  // The example as it came is not the person's dashboard.
  cpSync(new URL("../media/dashboard", import.meta.url).pathname, dir, { recursive: true });
  writeFileSync(page, "<p>examples</p>");
  await p.send({ type: "ownDashboard" });
  assert.equal(written().length, 2);
  // Drawn: opened, built first if only its recipe is there.
  rmSync(page);
  writeFileSync(join(dir, "build.py"), "from pathlib import Path\nh = Path(__file__).parent\n(h / f'{h.name}.html').write_text('<p>mine</p>')\n");
  await p.send({ type: "ownDashboard" });
  assert.deepEqual([written().length, readFileSync(page, "utf8")], [2, "<p>mine</p>"]);
  assert.equal(p.last().hasDashboard, true);
  await p.send({ type: "newChat" });
  assert.equal(p.last().hasDashboard, false, "another chat's is opened from that chat");
  delete settings.defaultInterpreterPath;
});

test("a page that is no chat's is not shared; a chat's readable share of before is sealed, with the same people", async () => {
  const home = mkdtempSync(join(tmpdir(), "bh-home-")), project = join(home, "p"), was = process.env.HOME, { uid } = statSync(home);
  mkdirSync(join(project, "dashboards"), { recursive: true });
  mkdirSync(join(home, "shared/pub/chats"), { recursive: true });
  const file = join(project, "dashboards/ports.html");
  writeFileSync(file, "<p>1</p>");
  writeFileSync(join(home, "group"), `research:x:1:ann,carla\n`);
  writeFileSync(join(home, "passwd"), `ann:x:${uid}:1::/:/bin/sh\ncarla:x:${uid}:1::/:/bin/sh\n`);
  process.env.HOME = home;
  try {
    const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", project]]) });
    p.view.etc = home; p.view.me = { username: "ann", uid };
    await p.send({ type: "ready" });
    await p.send({ type: "ownDashboard" });
    assert.equal(pages.at(-1), file);
    assert.deepEqual([sharing.of(file).add, sharing.of(file).people], ["", []]);
    await p.send({ type: "send", text: "hello" });
    const old = (kind: string, name: string, source: string) => {
      const dir = join(home, "shared/research", kind, `ann--${name}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "share.json"), JSON.stringify({ v: 1, name, people: ["carla"], writers: [], source }));
    };
    old("shared-chats", "hello", realpathSync((p.view as any).active.conversation.file)); old("shared-dashboards", "ports", file);
    (p.view as any).sealed = false; (p.view as any).sharedCache = undefined;
    assert.deepEqual(p.view.chats().mine.map((x: any) => x.people), ["carla"]);
    assert.deepEqual(["shared-chats", "shared-dashboards"].map((k) => readdirSync(join(home, "shared/research", k))), [[], []]);
    assert.equal(readdirSync(join(home, "shared/pub/chats/ann")).length, 2, "the key and the chat");
  } finally { process.env.HOME = was; }
});

test("a whole chat is shared: said before and all along; a colleague reads it as it goes on, and continues a copy", async () => {
  const home = mkdtempSync(join(tmpdir(), "bh-home-")), was = process.env.HOME;
  mkdirSync(join(home, "p")); mkdirSync(join(home, "shared/pub/chats"), { recursive: true });
  const me = { username: "ann", uid: statSync(home).uid };
  writeFileSync(join(home, "group"), `research:x:1:ann,carla,simon\n`);
  writeFileSync(join(home, "passwd"), ["ann", "carla"].map((n) => `${n}:x:${me.uid}:1::/:/bin/sh\n`).join(""));
  process.env.HOME = home;
  try {
    const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", join(home, "p")]]) });
    p.view.etc = home; p.view.me = me;
    await p.send({ type: "ready" });
    assert.equal(p.last().canShareChat, false, "nothing said, nothing to share");
    await p.send({ type: "send", text: "hello there" });
    pickFrom = (items, o) => (/also edit/.test(o.title) ? [] : items.filter((i: any) => i.label === "carla"));
    await p.send({ type: "share" });
    assert.match(warned.at(-1)!, /EVERYTHING in this chat with carla/);
    assert.deepEqual(p.last().sharedWith, [{ name: "carla", label: "carla (can read)", writes: false, avatar: "" }]);
    assert.match(informed.at(-1)!, /carla will be able to read it once/);
    const hub = hubOf(home, { ...me, username: "carla" }, join(home, "copies"), home)!;
    await p.send({ type: "send", text: "said later" });
    p.view.follow(); (p.view as any).sharedNow(true);
    const [seen] = sharesIn(hub), file = seen.file, again = () => { (p.view as any).sharedNow(true); sharesIn(hub); };
    assert.match(readFileSync(file, "utf8"), /said later/);

    // Read by carla: what her own panel would list.
    const c = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", join(home, "p")]]) });
    let shares = [seen];
    (c.view as any).sharedNow = () => ({ groups: [], shares });
    await c.send({ type: "ready" });
    await c.send({ type: "openShared", file });
    assert.deepEqual(c.last().reading, { owner: "ann", ended: false, mayWrite: false, several: false });
    const count = c.last().transcript.length;
    await c.send({ type: "send", text: "not mine to write in" });
    await c.send({ type: "clear" });
    assert.equal(c.last().transcript.length, count);
    await p.send({ type: "send", text: "and more" });
    again();
    c.view.follow();
    await eventually(() => c.last().transcript.length > count);
    const before = readFileSync(file, "utf8");
    await c.send({ type: "continueShared" });
    assert.equal(c.last().reading, null);
    await c.send({ type: "send", text: "my own question" });
    assert.equal(readFileSync(file, "utf8"), before, "theirs is untouched");
    assert.match(JSON.stringify(c.last().transcript), /and more.*my own question/s);
    await c.send({ type: "openShared", file });
    shares = [];
    c.view.follow();
    await eventually(() => c.last().reading?.ended === true);
  } finally { process.env.HOME = was; pickFrom = () => undefined; }
});

test("two people write in one chat: one at a time, each named, each agent told what the other's heard; the end is said and nothing is lost", async () => {
  const home = mkdtempSync(join(tmpdir(), "bh-home-")), was = process.env.HOME, uid = statSync(home).uid;
  mkdirSync(join(home, "p")); mkdirSync(join(home, "shared/pub/chats"), { recursive: true });
  writeFileSync(join(home, "group"), `research:x:1:ann,carla,simon\n`);
  writeFileSync(join(home, "passwd"), `ann:x:${uid}:1::/:/bin/sh\ncarla:x:${uid}:1::/:/bin/sh\nsimon:x:${uid}:1::/:/bin/sh\n`);
  process.env.HOME = home;
  try {
    const person = (username: string) => {
      const p = panel(true, "en", "IPSA", { workspace: new Map([["bulkhours.workingFolder", join(home, "p")]]) });
      p.view.etc = home; p.view.me = { username, uid };
      return p;
    };
    const ask = async (p: any, text: string) => { await p.send({ type: "send", text }); };
    const p = person("ann");
    await p.send({ type: "ready" });
    await ask(p, "from ann");
    let writers = ["carla"];
    pickFrom = (items, o) => (/also edit/.test(o.title) ? items.filter((i: any) => writers.includes(i.who)) : items.filter((i: any) => ["carla", "simon"].includes(i.label)));
    for (const who of ["carla", "simon"]) hubOf(home, { username: who, uid }, "", home);
    await p.send({ type: "share" });
    assert.deepEqual(p.last().sharedWith.map((x: any) => [x.name, x.writes]), [["carla", true], ["simon", false]]);

    const c = person("carla");
    await c.send({ type: "ready" });
    assert.deepEqual([p.view.chats().mine[0].people, p.view.chats().theirs], ["carla (can edit), simon", []]);
    assert.deepEqual(c.view.chats().theirs.map((x: any) => [x.owner, x.writes]), [["ann", true]]);
    await c.send({ type: "openShared", file: c.last().shared[0].file });
    assert.deepEqual(c.last().sharedWith.map((x: any) => [x.name, x.writes]), [["ann", true], ["simon", false]], "whose it is, and who else is in it");
    assert.deepEqual([c.last().theirs, c.last().shared], [true, []], "open: no longer listed");
    assert.equal(c.last().reading.mayWrite, true);
    await c.send({ type: "joinShared" });
    assert.match(warned.at(-1)!, /Edit ann's chat\?/);
    assert.deepEqual([c.view.chats().theirs.length, c.view.chats().mine.some((x: any) => x.file === (c.view as any).active.conversation.file)], [1, false], "joined: listed once");
    assert.deepEqual([c.last().reading, c.last().theirs, c.last().canShareChat], [null, true, false]);
    await ask(c, "from carla");
    const who = (q: any) => q.last().transcript.filter((e: any) => e.kind === "user").map((e: any) => [e.by ?? "", e.text]);
    p.view.follow();
    await eventually(() => who(p).length === 2);
    assert.deepEqual(who(p), [["", "from ann"], ["carla", "from carla"]]);
    assert.match(JSON.stringify(p.last().transcript), /you said: The conversation so far/, "her agent was handed the chat");

    await ask(p, "ann again");
    assert.match(p.last().transcript.at(-1).text, /colleagues who share this conversation.*from carla/s);
    c.view.follow();
    await eventually(() => who(c).length === 3);
    assert.deepEqual(who(c), [["ann", "from ann"], ["carla", "from carla"], ["ann", "ann again"]]);

    // Ann's folder is not open to carla: her agent has the dashboard's and
    // nothing else, and no message of the panel changes that.
    c.view.notebooks = new Notebooks("http://127.0.0.1:1/mcp", "ab".repeat(32), () => {});
    assert.equal((await (c.view as any).active.cell({ do: "run", path: join((c.view as any).active.folder, "a.ipynb"), cell: 1, source: "1" }, new Promise(() => {}))).ok, false, "no cell from a colleague's chat");
    const ct = (c.view as any).active, lock = ct.lock, asked = JSON.parse(readFileSync(LOCKED, "utf8").trim().split("\n").at(-1)!);
    assert.equal(lock.folder, lock.page);
    assert.deepEqual(asked.asked, ["--rw", lock.page, "--rw", lock.own, "--ro", EXT]);
    assert.deepEqual([asked.env.HOME, asked.env.MAQI_DSH_HOME, asked.env.TMPDIR], [`${lock.own}/home`, `${lock.own}/dsh`, `${lock.own}/tmp`]);
    assert.equal(asked.env.BH_TEST_SECRET, undefined, "nothing of the editor's environment");
    mkdirSync(join(home, "q")); dialog = join(home, "q");
    await c.send({ type: "folder" }); dialog = undefined; ct.move(join(home, "q")); ct.useDashboard(join(home, "q"));
    await c.send({ type: "permissions", outside: "ask", inside: "ask" });
    assert.deepEqual([ct.folder, ct.pageDir(), c.last().folder], [lock.page, lock.page, { name: "", path: lock.page, fixed: true }]);
    const edit = (path: string) => ct.judge({ kind: "edit", locations: [path], rawInput: {} }).decision;
    assert.deepEqual([edit(join(home, "p/x.py")), edit(join(home, "q/x.py")), edit(join(lock.page, "build.py"))], ["reject", "reject", "allow"]);
    assert.throws(() => ct.within(join(home, "p/x.py"), lock), /not open in this shared conversation/);
    symlinkSync(home, join(lock.page, "way-out"));
    assert.throws(() => ct.within(join(lock.page, "way-out/p/x.py"), lock), /not open/);
    unlinkSync(join(lock.page, "way-out"));
    assert.equal((p.view as any).active.lock, undefined, "ann's own chat is as before");
    const named = (cwd: string) => { const v = c.view as any, read = v.store.read; v.store.read = () => ({ header: { cwd } }); try { return v.sharedFolder(ct.shared); } finally { v.store.read = read; } };
    const others = mkdtempSync(join(tmpdir(), "bh-other-")), project = join(others, "work"), team = join(home, "shared/research");
    for (const d of [project, join(team, "ports")]) mkdirSync(d, { recursive: true });
    assert.deepEqual([others, home, dirname(home), join(home, "p"), team, join(home, "shared"), "/", "/nowhere"].map(named), Array(8).fill(undefined), "no home, whoever's, and no whole team folder");
    assert.equal(named(project), realpathSync(project), "a project of ann's that is open to carla");
    // The chat's one dashboard: ann's reaches carla, carla's change reaches ann.
    const boards = [p, c].map((x) => { const tab = (x.view as any).active; return join(tab.pageDir(), "dashboard.html"); });
    assert.notEqual(boards[0], boards[1]);
    mkdirSync(dirname(boards[0]), { recursive: true });
    writeFileSync(boards[0], "<p>ann's</p>");
    (p.view as any).sharedNow(true); c.view.follow();
    assert.equal(readFileSync(boards[1], "utf8"), "<p>ann's</p>");
    await c.send({ type: "ownDashboard" });
    assert.equal(pages.at(-1), boards[1]);
    assert.deepEqual([sharing.of(boards[1]).fixed, sharing.of(boards[1]).people.map((x: any) => x.name)], [true, ["ann", "simon"]], "the chat's people");
    await p.send({ type: "rename", id: p.last().tab, title: "Harbours" });
    const moved = () => { boards[0] = join((p.view as any).active.pageDir(), "dashboard.html"); };
    moved();
    assert.equal((p.view as any).sharing.title(boards[0]), "ds-Harbours", "the page's tab follows the chat's name");
    await p.send({ type: "rename", id: p.last().tab, title: "a name much longer than any tab should be" });
    moved();
    assert.equal((p.view as any).sharing.title(boards[0]), "ds-a name much longer than any t…");
    (p.view as any).sharedNow(true);
    const asking = ask(c, "change the dashboard");
    writeFileSync(boards[1], "<p>carla's</p>"); utimesSync(boards[1], new Date(), new Date(Date.now() + 1000));
    await asking;
    p.view.follow();
    assert.deepEqual(["dashboard.html", "dashboard.previous.html"].map((f) => readFileSync(join(dirname(boards[0]), f), "utf8")), ["<p>carla's</p>", "<p>ann's</p>"]);
    await eventually(() => JSON.stringify(p.last().transcript).includes("carla changed this chat's dashboard"));

    // Ann is asking: carla's question waits, and goes once ann is answered.
    const s0 = p.view.together((p.view as any).active)!, place = dirname(s0.place), turns = join(s0.place, "turns");
    const say = (n: number, text: string) => putIn(s0, join(turns, `${String(n).padStart(4, "0")}.jsonl`), text);
    say(9, '{"t":"by","by":"ann"}\n{"t":"prompt","content":[{"type":"text","text":"slow one"}]}\n');
    c.view.follow();
    await eventually(() => c.last().asked?.entries[0].text === "slow one");
    say(9, '{"t":"by","by":"ann"}\n{"t":"prompt","content":[{"type":"text","text":"slow one"}]}\n{"t":"update","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"half of it"}}}\n');
    c.view.follow();
    await eventually(() => c.last().asked?.entries[1]?.text === "half of it");
    await c.send({ type: "send", text: "me too" });
    assert.deepEqual([who(c).length, c.last().waiting.map((w: any) => w.text), c.last().held], [4, ["me too"], false]);
    p.view.follow();
    await eventually(() => p.last().theirWaiting.length === 1);
    assert.deepEqual(p.last().theirWaiting.map((w: any) => [w.by, w.text, w.at > 0]), [["carla", "me too", true]], "ann sees what carla will ask");
    assert.doesNotMatch(readdirSync(turns).map((f) => readFileSync(join(turns, f), "utf8")).join(), /me too/, "sealed");
    c.view.follow();
    assert.equal(c.last().waiting.length, 1, "not while ann is asking");
    say(9, '{"t":"by","by":"ann"}\n{"t":"prompt","content":[{"type":"text","text":"slow one"}]}\n{"t":"stop","reason":"end_turn"}\n');
    // Someone who was not invited to write is not read.
    say(10, '{"t":"by","by":"simon"}\n{"t":"prompt","content":[{"type":"text","text":"let me in"}]}\n{"t":"stop","reason":"end_turn"}\n');
    c.view.follow();
    await eventually(() => who(c).some(([, x]: string[]) => x === "me too") && !c.last().busy);
    p.view.follow();
    await eventually(() => p.last().theirWaiting.length === 0);
    assert.deepEqual([p.last().theirWaiting, readdirSync(turns).filter((f) => /waiting/.test(f))], [[], []]);
    await ask(c, "last of carla");
    assert.deepEqual(who(c).slice(4), [["ann", "slow one"], ["", "me too"], ["", "last of carla"]]);

    // Her right is taken back: what she said stays, what she says next is hers.
    writers = [];
    await p.send({ type: "share" });
    assert.ok(who(p).some(([, x]: string[]) => x === "last of carla"));
    assert.ok(p.last().sharedWith.every((x: any) => !x.writes));
    c.view.follow();
    await eventually(() => c.last().transcript.some((e: any) => /no longer write/.test(e.text ?? "")));
    await ask(c, "private now");
    p.view.follow();
    assert.doesNotMatch(JSON.stringify(readdirSync(turns).map((f) => openIn((p.view as any).sharedNow(true).shares[0], join(turns, f))!.toString("utf8"))), /private now/);
    const s = person("simon");
    await s.send({ type: "ready" });
    await s.send({ type: "openShared", file: s.last().shared[0].file });
    assert.match(JSON.stringify(s.last().transcript), /last of carla/);
    assert.equal(s.last().reading.mayWrite, false);
    pickFrom = () => [];
    await p.send({ type: "share" });
    assert.deepEqual(readdirSync(place), ["key"]);
  } finally { process.env.HOME = was; pickFrom = () => undefined; }
});

const project = () => mkdtempSync(join(tmpdir(), "bh-proj-"));
const changed = (p: any) => p.last().changes.files.map((f: any) => f.name);

test("what an edit changed is listed, shown as a diff, undone and redone", async () => {
  const dir = folder = project(), a = join(dir, "a.py"), b = join(dir, "new.py");
  writeFileSync(a, "old");
  const p = panel();
  await p.send({ type: "send", text: `edit ${a}=NEW` });
  assert.deepEqual(changed(p), ["a.py"]);
  await p.send({ type: "diff", i: 0 });
  const [left, right, title] = diffs.at(-1)!;
  assert.deepEqual([beforeSide.provideTextDocumentContent(left), right.fsPath, title], ["old", a, "a.py: before ↔ now"]);
  await p.send({ type: "undo" });
  assert.deepEqual([readFileSync(a, "utf8"), p.last().changes.undone, texts(p.last()).at(-1)], ["old", true, "Undone: a.py"]);
  await p.send({ type: "undo" });
  assert.deepEqual([readFileSync(a, "utf8"), p.last().changes.undone], ["NEW", false]);
  // A request that changes nothing keeps the list; one that does replaces it.
  await p.send({ type: "send", text: "hello" });
  assert.deepEqual(changed(p), ["a.py"]);
  await p.send({ type: "send", text: `edit ${b}=made` });
  assert.deepEqual(changed(p), ["new.py"]);
  await p.send({ type: "undo" });
  assert.equal(existsSync(b), false);
  await p.send({ type: "undo" });
  assert.equal(readFileSync(b, "utf8"), "made");
});

test("undo never overwrites what the person changed since, saved or not", async () => {
  const dir = folder = project(), a = join(dir, "a.py");
  writeFileSync(a, "old");
  const p = panel();
  await p.send({ type: "send", text: `edit ${a}=NEW` });
  unsavedFile = a;
  await p.send({ type: "undo" });
  unsavedFile = "";
  assert.deepEqual([readFileSync(a, "utf8"), texts(p.last()).at(-1)], ["NEW", "Left as is, changed since then: a.py"]);
  writeFileSync(a, "mine");
  await p.send({ type: "undo" });
  assert.deepEqual([readFileSync(a, "utf8"), p.last().changes.undone], ["mine", false]);
});

test("a command that may write is said beside Undo, a refused edit is not listed", async () => {
  const dir = folder = project(), a = join(dir, "a.py");
  const p = panel();
  await p.send({ type: "send", text: `edit ${join(dir, "AGENTS.md")}=x` });
  assert.deepEqual(changed(p), []);
  await p.send({ type: "send", text: `edit ${a}=1` });
  assert.equal(p.last().changes.commands, false);
  await p.send({ type: "send", text: "run make" });
  assert.equal(p.last().changes.commands, false, "another request's command");
});

test("the agent is told the project's Python once, again when it changes, and of an undo", async () => {
  const dir = folder = project(), a = join(dir, "a.py");
  settings.defaultInterpreterPath = "/opt/venvs/x/bin/python";
  const p = panel();
  await p.send({ type: "send", text: "note" });
  assert.match(texts(p.last()).at(-1), /\[python: \/opt\/venvs\/x\/bin\/python\]/);
  assert.match(texts(p.last()).at(-1), /the FIRST time/);
  assert.equal(p.last().python, "/opt/venvs/x/bin/python");
  await p.send({ type: "send", text: `edit ${a}=1` });
  await p.send({ type: "undo" });
  mkdirSync(join(dir, ".venv/bin"), { recursive: true });
  writeFileSync(join(dir, ".venv/bin/python"), "");
  await p.send({ type: "send", text: "note" });
  const said = texts(p.last()).at(-1);
  assert.match(said, /The person undid your last edits: .*a\.py/);
  assert.ok(said.includes(`[python: ${join(dir, ".venv/bin/python")}]`));
  assert.doesNotMatch(said, /the FIRST time/);
  await p.send({ type: "send", text: "note" });
  assert.doesNotMatch(texts(p.last()).at(-1) ?? "", /python:|undid/);
  delete settings.defaultInterpreterPath;
});

test("the environment chosen in VS Code is used when the project has none of its own", async () => {
  folder = project();
  settings.defaultInterpreterPath = "/default/python";
  const environments = { getActiveEnvironmentPath: () => ({ path: "/envs/tp" }), resolveEnvironment: async () => ({ executable: { uri: { fsPath: "/envs/tp/bin/python" } } }) };
  pythonExtension = { isActive: false, activate: async () => ({ environments }) };
  const { pythonFor } = await import("../src/vscode/python.ts");
  assert.equal(await pythonFor(folder), "/envs/tp/bin/python");
  pythonExtension = { isActive: false, activate: async () => { throw new Error("broken"); } };
  assert.equal(await pythonFor(folder), "/default/python");
  pythonExtension = undefined;
  delete settings.defaultInterpreterPath;
  assert.equal(await pythonFor(folder), "python3");
});

// --- An assistant that outlives its window -------------------------------------
const happens = async (what: string, ok: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; !ok();) { assert.ok(Date.now() < end, `never: ${what}`); await new Promise((r) => setTimeout(r, 25)); } };
const answersOf = (p: any) => p.last()?.transcript.filter((e: any) => e.kind === "agent").map((e: any) => e.text).join("|") ?? "";
const keptIn = (state: string, end = ".sock") => { try { return readdirSync(join(state, "kept")).filter((f) => f.endsWith(end)); } catch { return []; } };
const away = () => { const state = mkdtempSync(join(tmpdir(), "bh-kept-")), secrets = new Map<string, string>(), workspace = new Map<string, unknown>(), store = mkdtempSync(join(tmpdir(), "bh-ks-"));
  return { state, secrets, workspace, open: (o = {}) => panel(true, "en", "IPSA", { state, secrets, workspace, store, ...o }) }; };

test("an answer goes on while the window is gone, and the next window takes it up where it is", async () => {
  const w = away(), a = w.open();
  await a.send({ type: "ready" });
  void a.send({ type: "send", text: "count 25" });
  await happens("some words", () => answersOf(a).includes("4 "));
  a.view.dispose();
  const b = w.open();
  await b.send({ type: "ready" });
  await happens("taken up", () => answersOf(b).includes("5 "));
  assert.equal(b.last().busy, true);
  await happens("the end", () => !b.last().busy);
  assert.equal(answersOf(b), Array.from({ length: 25 }, (_, i) => `${i + 1} `).join("").trimEnd() + (answersOf(b).endsWith(" ") ? " " : ""), "nothing lost, nothing twice");
  await b.send({ type: "send", text: "hello" });
  assert.match(answersOf(b), /you said: hello/, "the same assistant answers the next one");
  assert.equal(keptIn(w.state).length, 1);
  b.view.dispose();
  await happens("its process gone", () => !keptIn(w.state).length);
});

test("an answer finished with nobody there is in the chat, once, and its process is gone", async () => {
  const w = away(), a = w.open();
  await a.send({ type: "ready" });
  void a.send({ type: "send", text: "count 8" });
  await happens("some words", () => answersOf(a).includes("2 "));
  void a.send({ type: "send", text: "hello later" });
  await happens("it waits", () => a.last().waiting?.length === 1);
  a.view.dispose();
  await happens("its process gone", () => !keptIn(w.state).length && !keptIn(w.state, ".json").length);
  const b = w.open();
  await b.send({ type: "ready" });
  assert.equal(answersOf(b).trim(), "1 2 3 4 5 6 7 8");
  assert.deepEqual([b.last().busy, b.last().waiting.map((x: any) => x.text)], [false, ["hello later"]], "what waited is still there, not sent by itself");
  await b.send({ type: "sendWaiting", id: b.last().waiting[0].id });
  await happens("sent", () => /you said:/.test(answersOf(b)));
  assert.equal(b.last().waiting.length, 0);
});

test("a backup that answered is named, kept in the record, and only for its own answer", async () => {
  const w = away(), home = mkdtempSync(join(tmpdir(), "bh-dsh-")), a = w.open({ home }), served = (p: any) => p.last().transcript.filter((e: any) => e.kind === "user").map((e: any) => e.served);
  await a.send({ type: "ready" });
  await a.send({ type: "send", text: "backup zai-org/GLM-5.3" });
  await a.send({ type: "send", text: "hello" });
  assert.deepEqual(served(a), ["zai-org/GLM-5.3", undefined]);
  void a.send({ type: "send", text: "backup nvidia/Other" });
  await happens("under way", () => /answering $/.test(answersOf(a)));
  a.view.dispose();                                                      // finished with nobody there
  await happens("its process gone", () => !keptIn(w.state).length);
  const b = w.open({ home });
  await b.send({ type: "ready" });
  assert.deepEqual(served(b), ["zai-org/GLM-5.3", undefined, "nvidia/Other"]);
});

test("with nobody there the chat's rules decide, and what they put to the person waits for them", async () => {
  const w = away(), a = w.open(), folder = realpathSync(mkdtempSync(join(tmpdir(), "bh-kf-"))), outside = join(realpathSync(mkdtempSync(join(tmpdir(), "bh-ko-"))), "x.txt");
  await a.send({ type: "ready" });
  await a.view.pickFolder({ fsPath: folder } as any);
  void a.send({ type: "send", text: `edit ${outside}=yes` });
  await happens("asked", () => a.last().asks.length === 1);
  a.view.dispose();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(existsSync(outside), false, "not decided for them");
  const b = w.open();
  await b.send({ type: "ready" });
  await happens("asked again", () => b.last().asks.length === 1);
  await b.send({ type: "permission", id: b.last().asks[0].id, optionId: "allow-once" });
  await happens("written", () => existsSync(outside));
  await happens("the end", () => !b.last().busy);
});

test("a window without the editor's secret may not take the assistant's place: it waits for the answer", async () => {
  const w = away(), a = w.open();
  await a.send({ type: "ready" });
  void a.send({ type: "send", text: "count 20" });
  await happens("some words", () => answersOf(a).includes("2 "));
  a.view.dispose();
  const b = w.open({ secrets: new Map() });
  await b.send({ type: "ready" });
  await happens("said to be answered", () => b.last().asked);
  assert.deepEqual([b.last().busy, b.last().asks.length, answersOf(b)], [false, 0, ""]);
  await happens("the answer, from the record", () => answersOf(b).includes("20 "), 9000);
  assert.equal(b.last().asked, null);
});

test("closing the tab stops its assistant, as before", async () => {
  const w = away(), a = w.open();
  await a.send({ type: "ready" });
  await a.send({ type: "send", text: "hello" });
  assert.equal(keptIn(w.state).length, 1);
  await (a.view as any).closeTab((a.view as any).active);
  await happens("its process gone", () => !keptIn(w.state).length);
});

test("each answer that changes the dashboard leaves a version, and an earlier one can be taken back", async () => {
  const state = mkdtempSync(join(tmpdir(), "bh-gstate-")), folder = mkdtempSync(join(tmpdir(), "bh-work-"));
  const p = panel(true, "en", "IPSA", { state });
  pickFrom = (items) => items.at(-1); dialog = folder;
  await p.send({ type: "folder", path: folder });
  await p.send({ type: "send", text: "draw it" });
  const tab = (p.view as any).active, dir = join(folder, "dashboards", tab.name), page = join(dir, "dashboard.html");
  tab.ownFolder = folder;
  mkdirSync(dir, { recursive: true }); writeFileSync(page, "one"); writeFileSync(join(dir, "build.py"), "1");
  await p.send({ type: "send", text: "add a tab" });
  await p.send({ type: "ownDashboard" });
  const history = sharing.history(page);
  await history.list();
  writeFileSync(page, "two");
  await p.send({ type: "send", text: "another tab" });
  const all = await history.list();
  assert.deepEqual(all.map((v: any) => v.why), ["add a tab", "another tab"]);
  assert.match(history.said(all[0]), /add a tab$/);
  await history.use(all[0]);
  assert.equal(readFileSync(page, "utf8"), "one");
  assert.match((await history.list()).at(-1).why, /^Back to the version of /);
  assert.deepEqual(readdirSync(join(state, "versions")), [`${tab.name}.git`], "with the chats, not in the project");
  tab.shared = "/a/colleague/s";
  assert.equal(sharing.history(page)?.use, undefined, "a colleague's is looked at only");
  pickFrom = () => undefined; dialog = "";
  p.view.dispose();
});
