// The chat for JupyterLab: the same panel and the same assistant as in VS
// Code, run by the person's own Jupyter server (maqi_lab/chat.py), which is
// the only one that talks to it, over this program's input and output, one
// JSON message a line. No address is opened: signing in to Jupyter is the way in.
// It lives as long as that server, so an answer goes on with no page open.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, normalize, resolve } from "node:path";
import { createInterface } from "node:readline";
import type * as VS from "vscode";
import { MESSAGES, pickLang, setBrand, t } from "../core/i18n.ts";
import { Notebooks, type CellAct } from "../core/notebooks.ts";
import { parseSchool } from "../core/school.ts";
import { stateRoot } from "../core/conversationStore.ts";
import { ChatView } from "../vscode/chatView.ts";
import { chats, openLink, pickAgent, rename } from "../vscode/extension.ts";
import { PlatformKeys } from "../vscode/platformKeys.ts";
import { commands, env, fromPage, host, memento, pageClosed, typed, Uri } from "./vscode.ts";

declare const __SCHOOL__: unknown;
type In = { from: string; msg?: any } | { opened: string } | { closed: string } | { get: number; path: string }
  | { notebooks: string; secret: string } | { permit: number; chat: string; what: CellAct } | { dropped: number };

const out = (m: object): void => { process.stdout.write(`${JSON.stringify(m)}\n`); };
const extension = resolve(dirname(process.argv[1]), "..");
const TYPES: Record<string, string> = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };

// The pages open on the panel: questions go to the one the person used last.
const pages = new Set<string>();
let front = "", nextAsk = 1;
const asked = new Map<number, { to: string; answer: (v: unknown) => void }>();
const drop = (to: string): void => { for (const [id, a] of asked) if (a.to === to) { asked.delete(id); a.answer(undefined); } };
host.page = {
  tell: (m) => { if (front) out({ to: front, msg: m }); },
  ask: (m) => new Promise((answer) => {
    if (!front) return answer(undefined);
    const id = nextAsk++;
    asked.set(id, { to: front, answer });
    out({ to: front, msg: { ...m, ask: id } });
  }),
};

const school = parseSchool(__SCHOOL__);
// JupyterLab is in English here, unless the machine itself is French.
const lang = pickLang(process.env.LANG?.startsWith("fr") ? "fr" : "en", school.language);
env.language = lang;
setBrand(school.title);
if (!school.connection) throw new Error(`${school.name} has no connection of its own: not made for JupyterLab`);
host.root = process.argv[2] || homedir();
host.python = process.argv[3] || undefined;
const state = stateRoot(process.env, homedir(), { name: school.stateName });
host.settings = join(state, "lab-settings.json");
host.log = join(state, "lab.log");
const manifest = JSON.parse(readFileSync(join(extension, "package.json"), "utf8"));
const kept = memento(join(state, "lab-state.json"));

const log = { append: (text: string) => { try { appendFileSync(host.log, text, { mode: 0o600 }); } catch { /* never stops the chat */ } } };
const ctx = { extensionPath: extension, extensionUri: Uri.file(extension), workspaceState: kept, globalState: kept,
  extension: { id: `gateka.${manifest.name}`, packageJSON: manifest }, subscriptions: [] } as unknown as VS.ExtensionContext;
const creds = new PlatformKeys(school.connection, lang);
const chat = new ChatView(ctx, school, creds, log as unknown as VS.OutputChannel, lang);

let page = "", named = "", toChat: (m: any) => unknown = () => {};
const view = {
  webview: {
    options: {}, cspSource: "'self'",
    asWebviewUri: (u: Uri) => `media/${basename(u.path)}`,
    get html() { return page; },
    set html(h: string) { const again = Boolean(page); page = forLab(h); if (again) out({ msg: { lab: "reload" } }); },
    postMessage: async (m: unknown) => { out({ msg: m }); return true; },
    onDidReceiveMessage: (f: (m: any) => unknown) => { toChat = f; return { dispose() {} }; },
  },
  show: () => host.page.tell({ lab: "show" }),
  get description() { return named; },
  set description(title: string) { named = title; out({ msg: { lab: "title", title } }); },
};

// The panel's page, with JupyterLab's colours, its way back and a header.
function forLab(html: string): string {
  const nonce = html.match(/'nonce-([^']+)'/)?.[1] ?? "";
  const words = { newTab: t(lang, "newTab"), nothing: lang === "fr" ? "Rien de tel" : "Nothing found", expand: lang === "fr" ? "Ouvrir en grand" : "Open in the main area", dock: lang === "fr" ? "Remettre dans le panneau" : "Back to the side panel", ok: "OK", cancel: lang === "fr" ? "Annuler" : "Cancel", noChange: MESSAGES[lang].noChange,
    menu: [["history", lang === "fr" ? "Tous les chats" : "All chats"], ["rename", lang === "fr" ? "Renommer le chat" : "Rename chat"],
      ["links", lang === "fr" ? `Liens ${school.title}` : `${school.title} links`], ["restart", lang === "fr" ? "Redémarrer l'assistant" : "Restart the assistant"]],
    version: `${school.title} ${manifest.version}`, lost: lang === "fr" ? "Connexion perdue, nouvel essai…" : "Connection lost, trying again…" };
  // The Jupyter server records what is asked (maqi_lab/chat.py): said where one starts.
  const inJson = (s: string) => JSON.stringify(s).slice(1, -1).replace(/</g, "\\u003c");
  const empty = MESSAGES[lang].emptyChat, recorded = lang === "fr" ? "Vos questions ici sont enregistrées pour que l'équipe puisse aider." : "Your questions here are recorded so the team can help.";
  return html.replace(inJson(empty), () => inJson(`${empty} ${recorded}`)).replace("img-src data:;", "img-src data:; connect-src 'self';")
    .replace("</head>", `<link rel="stylesheet" href="media/lab.css"></head>`)
    .replace(`<script nonce="${nonce}" src=`, `<script type="application/json" id="labwords">${JSON.stringify(words).replace(/</g, "\\u003c")}</script><script nonce="${nonce}" src="media/lab.js"></script><script nonce="${nonce}" src=`);
}

const command = (id: string, f: (...a: any[]) => unknown) => commands.registerCommand(`${school.prefix}.${id}`, f);
command("newChat", () => chats(chat, lang));
command("history", () => chats(chat, lang));
command("rename", () => rename(chat, lang));
command("links", () => openLink(school.links, lang));
command("restart", () => chat.restart());
command("pickAgent", () => pickAgent(creds, chat, lang, school.prefix));
const FROM_HEADER = new Set(["newChat", "history", "rename", "links", "restart"]);

function answer(id: number, path: string): void {
  const reply = (status: number, type: string, body: Buffer | string) => out({ got: id, status, type, body: Buffer.from(body).toString("base64") });
  if (!path) return reply(200, "text/html; charset=utf-8", page);
  const name = normalize(path), type = TYPES[extname(name)];
  if (!type || isAbsolute(name) || dirname(name) !== "media") return reply(404, "text/plain", "not found");
  try { reply(200, type, readFileSync(join(extension, name))); } catch { reply(404, "text/plain", "not found"); }
}

// What the notebook tools ask of a chat, until they no longer do.
const permits = new Map<number, () => void>();
async function permit(n: number, chatId: string, act: CellAct): Promise<void> {
  const dropped = new Promise<void>((drop) => permits.set(n, drop));
  const answer = await chat.cell(chatId, act, dropped).catch((e) => ({ ok: false, why: (e as Error).message }));
  if (permits.delete(n)) out({ permitted: n, ...answer });
}

function heard(m: In): unknown {
  if ("notebooks" in m) return chat.notebooks = new Notebooks(m.notebooks, m.secret, (stopped) => out({ stopped }));
  if ("permit" in m) return permit(m.permit, m.chat, m.what);
  if ("dropped" in m) { const drop = permits.get(m.dropped); permits.delete(m.dropped); return drop?.(); }
  if ("get" in m) return answer(m.get, m.path);
  if ("opened" in m) return pages.add(front = m.opened);
  if ("closed" in m) { pages.delete(m.closed); drop(m.closed); if (front === m.closed) front = [...pages].at(-1) ?? ""; return; }
  const said = m.msg;
  if (!said || typeof said !== "object" || !pages.has(m.from)) return;
  if (said.lab !== "context" && said.lab !== "pageClosed") front = m.from;
  switch (said.lab) {
    case undefined: if (said.type === "ready") out({ msg: { lab: "title", title: named } }); return toChat(said);
    case "answer": { const a = asked.get(said.ask); if (a?.to === m.from) { asked.delete(said.ask); a.answer(said.value); } return; }
    case "command": return FROM_HEADER.has(said.id) ? commands.executeCommand(`${school.prefix}.${said.id}`) : undefined;
    // What JupyterLab has in front, as paths of the server's folder.
    case "context": {
      const full = (p: unknown) => (typeof p === "string" && p ? resolve(host.root, p) : "");
      host.front = full(said.front); host.address = String(said.address ?? "");
      host.unsaved = Array.isArray(said.unsaved) ? said.unsaved.map(full).filter(Boolean) : [];
      return;
    }
    case "typed": return typeof said.value === "string" ? typed(said.live, said.value.slice(0, 500)) : undefined;
    case "fromPage": return fromPage(said.id, said.message);
    case "pageClosed": return pageClosed(said.id);
  }
}

try { writeFileSync(host.log, "", { mode: 0o600 }); } catch { /* no state folder yet */ }
chat.resolveWebviewView(view as unknown as VS.WebviewView);
createInterface({ input: process.stdin }).on("line", (line) => {
  void (async () => heard(JSON.parse(line)))().catch((e) => log.append(`${(e as Error).stack}\n`));
}).on("close", () => { chat.dispose(); process.exit(0); });
process.on("unhandledRejection", (e) => log.append(`${String((e as Error)?.stack ?? e)}\n`));
