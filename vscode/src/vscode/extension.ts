// Entry point. The school is compiled into each build (scripts/build.mjs
// defines __SCHOOL__), so one codebase yields one extension per school.
import * as vscode from "vscode";
import { parseAgents } from "../core/agents.ts";
import { pickLang, setBrand, t, type Lang } from "../core/i18n.ts";
import { budgetText, level } from "../core/meter.ts";
import { packageName, parseSchool, type Link, type School } from "../core/school.ts";
import { DEFAULT_PORT, parsePort } from "../core/dashboard.ts";
import { referenceText } from "../core/fileLinks.ts";
import { userInfo } from "node:os";
import { offeredUpdate } from "../core/update.ts";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ChatView } from "./chatView.ts";
import { Credentials, type KeySource } from "./credentials.ts";
import { PlatformKeys } from "./platformKeys.ts";
import { PlatformStatus } from "./platformStatus.ts";
import { RenderEditor } from "./renderEditor.ts";

declare const __SCHOOL__: unknown;

export function activate(ctx: vscode.ExtensionContext): void {
  const school = parseSchool(__SCHOOL__);
  const lang = pickLang(vscode.env.language, school.language);
  setBrand(school.title);
  // Commands, view and settings under the variant's own prefix.
  const id = (name: string) => `${school.prefix}.${name}`;
  // The person in the status bar, far left, always visible: the platform's
  // links (owner, 2026-11-12: "where are the personalized links and avatar").
  if (school.links.length) {
    const me = vscode.window.createStatusBarItem("platform.me", vscode.StatusBarAlignment.Left, 1000);
    me.text = `$(account) ${userInfo().username}`;
    me.tooltip = t(lang, "linksTitle");
    me.command = id("links");
    me.show();
    ctx.subscriptions.push(me);
  }
  // The links button shows only for a variant that lists links.
  void vscode.commands.executeCommand("setContext", `${school.prefix}.hasLinks`, school.links.length > 0);
  const log = vscode.window.createOutputChannel(school.title);
  // The school's Moodle sign-in, or the platform's own key file (MaQI).
  const creds: KeySource = school.connection ? new PlatformKeys(school.connection, lang)
    : new Credentials(ctx.secrets, school, ctx.extension.id, lang);
  // The budget in the status bar, as MaQI's; a click opens the panel.
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  bar.command = id("chat.focus");
  const chat = new ChatView(ctx, school, creds, log, lang, (c) => showMeter(bar, c, lang));
  // The platform's own status bar (MaQI: RAM, CPU, data rights...).
  if (school.connection?.status) {
    ctx.subscriptions.push(new PlatformStatus(school.connection.status, { extensionPath: ctx.extensionPath, lang }));
  }
  ctx.subscriptions.push(
    log,
    bar,
    chat,
    vscode.window.registerUriHandler(creds),
    vscode.window.registerWebviewViewProvider(id("chat"), chat, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand(id("newChat"), () => chats(chat, lang)),
    vscode.commands.registerCommand(id("signIn"), () => creds.signIn()),
    vscode.commands.registerCommand(id("signInWithCode"), () => creds.signInWithCode?.()),
    vscode.commands.registerCommand(id("signOut"), () => creds.signOut()),
    vscode.commands.registerCommand(id("pickAgent"), () => pickAgent(creds, chat, lang, school.prefix)),
    vscode.commands.registerCommand(id("history"), () => chats(chat, lang)),
    vscode.commands.registerCommand(id("rename"), () => rename(chat, lang)),
    // Restarts the variant's own agent and panel, nothing else in the window.
    vscode.commands.registerCommand(id("restart"), () => chat.restart()),
    vscode.commands.registerCommand(id("update"), () => update(ctx, school, lang, true)),
    // Its title is the version and its date (scripts/package-school.mjs); a
    // click opens the extension's page, with its changelog.
    vscode.commands.registerCommand(id("version"), () => vscode.commands.executeCommand("extension.open", ctx.extension.id, "changelog")),
    vscode.commands.registerCommand(id("dashboard"), () => openDashboard(ctx, lang)),
    vscode.commands.registerCommand(id("links"), () => openLink(school.links, lang)),
    // A marimo notebook's page, in Reopen Editor With (owner, 2026-11-12).
    vscode.window.registerCustomEditorProvider(id("render"), new RenderEditor(school.prefix, lang),
      { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand(id("workingFolder"), (uri?: vscode.Uri) => chat.pickFolder(uri)),
    vscode.commands.registerCommand(id("askAbout"), (uri?: vscode.Uri) => askAbout(chat, id("chat.focus"), uri)),
  );
  // Once a day at most, a quiet look for a newer build in the download area.
  const DAY = 86_400_000;
  if (Date.now() - (ctx.globalState.get<number>("bulkhours.updateChecked") ?? 0) > DAY) {
    void ctx.globalState.update("bulkhours.updateChecked", Date.now());
    void update(ctx, school, lang, false);
  }
}

// + and All chats: a new chat, or one to go on with: those open in a tab, the
// archived ones (every other chat, whatever its folder), newest first, then those colleagues share, each with whose it is (owner, 2026-12-23). With no
// other chat there is nothing to choose. What is typed is also looked for in
// what was said; a message found opens its chat there.
export async function chats(chat: Pick<ChatView, "newChat" | "chats" | "open" | "openShared" | "jupyter" | "openJupyter" | "bringJupyter" | "search">, lang: Lang = "en"): Promise<void> {
  const { mine, theirs } = chat.chats(), before = chat.jupyter();
  if (!mine.length && !theirs.length && !before.length) return chat.newChat();
  const when = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  const part = (label: string, items: Entry[]): Entry[] => (items.length ? [{ label, kind: vscode.QuickPickItemKind.Separator, ...(items[0].alwaysShow ? { alwaysShow: true } : {}) }, ...items] : []);
  type Entry = vscode.QuickPickItem & { go?: () => unknown };
  const list: Entry[] = [
    { label: `$(add) ${t(lang, "newTab")}`, go: () => chat.newChat() },
    ...[true, false].flatMap((open) => part(t(lang, open ? "chatsOpen" : "chatsArchived"), mine.filter((c) => c.open === open).map((c) => ({ label: `$(${open ? "comment-discussion" : "archive"}) ${c.title}`,
      description: [c.answering && t(lang, "chatsAnswering"), basename(c.cwd), c.people && t(lang, "shareWith", { people: c.people })].filter(Boolean).join(" · "),
      detail: `${t(lang, "historyDetail", { date: when.format(c.updated), n: c.questions })} · ${c.model}`, go: () => chat.open(c.file) })))),
    ...part(t(lang, "sharedTitle"), theirs.map((c) => ({ label: `$(account) ${c.name}`, description: c.owner,
      detail: t(lang, c.writes ? "chatsWrite" : "chatsRead"), go: () => chat.openShared(c.file) }))),
    ...part(t(lang, "chatsJupyter"), [...(before.length > 1 ? [{ label: `$(add) ${t(lang, "bringJupyter", { n: before.length })}`, go: () => chat.bringJupyter() }] : []), ...before.map((c) => ({ label: `$(comment-discussion) ${c.title}`, description: basename(c.path),
      detail: t(lang, "historyDetail", { date: when.format(c.updated), n: c.questions }), go: () => chat.openJupyter(c) }))]),
  ];
  const said = (typed: string): Entry[] => {
    const { found, more } = chat.search(typed);
    return part(t(lang, more ? "chatsSaidMore" : "chatsSaid", { n: found.length }), found.map((f) => ({ label: `$(comment-discussion) ${f.excerpt.replace(/\$\(/g, "$\u200b(")}`, alwaysShow: true,
      detail: [f.title, f.kind === "agent" ? t(lang, "saidAnswer") : f.by ?? t(lang, "saidYou"), when.format(f.when)].join(" · "), go: () => chat.open(f.file, { said: f, typed }) })));
  };
  await (await pickLive(list, said, t(lang, "historyPlaceholder")))?.go?.();
}

// A list that grows with what is typed.
function pickLive<T extends vscode.QuickPickItem>(list: T[], more: (typed: string) => T[], placeholder: string): Promise<T | undefined> {
  const box = vscode.window.createQuickPick<T>();
  Object.assign(box, { items: list, placeholder, matchOnDescription: true });
  return new Promise((resolve) => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    box.onDidChangeValue((typed) => { clearTimeout(soon); soon = setTimeout(() => { box.items = [...list, ...more(typed)]; }, 150); });
    box.onDidAccept(() => { resolve(box.selectedItems[0]); box.hide(); });
    box.onDidHide(() => { clearTimeout(soon); resolve(undefined); box.dispose(); });
    box.show();
  });
}

export async function rename(chat: Pick<ChatView, "rename" | "title">, lang: Lang = "en"): Promise<void> {
  const title = await vscode.window.showInputBox({ prompt: t(lang, "renamePrompt"), value: chat.title });
  if (title) await chat.rename(title);
}

// From the editor to the chat: the file (explorer) or the selection (editor),
// as a reference in the chat box, the panel shown.
export async function askAbout(chat: Pick<ChatView, "addReference">, focus: string, uri?: vscode.Uri): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const target = uri ?? editor?.document.uri;
  if (!target) return;
  const path = vscode.workspace.asRelativePath(target);
  const sel = !uri || editor?.document.uri.toString() === target.toString() ? editor?.selection : undefined;
  const text = sel && !sel.isEmpty && editor ? referenceText(path, { start: sel.start.line + 1, end: sel.end.line + 1,
    text: editor.document.getText(sel), language: editor.document.languageId }) : referenceText(path);
  await vscode.commands.executeCommand(focus);
  chat.addReference(text);
}

// The platform's pages, from the panel header: pick one, it opens in the browser.
export async function openLink(links: Link[], lang: Lang = "en"): Promise<void> {
  const pick = await vscode.window.showQuickPick(links.map((l) => ({
    label: `${l.icon ? `$(${l.icon}) ` : ""}${l.label}`, description: l.url.replace(/^https:\/\//, ""), url: l.url,
  })), { placeHolder: t(lang, "linksPlaceholder") });
  if (pick) await vscode.env.openExternal(vscode.Uri.parse(pick.url));
}

// A dashboard running on this machine, in an editor tab beside the code.
export async function openDashboard(ctx: Pick<vscode.ExtensionContext, "globalState">, lang: Lang = "en"): Promise<void> {
  const last = ctx.globalState.get<number>("dashboardPort") ?? DEFAULT_PORT;
  const typed = await vscode.window.showInputBox({ prompt: t(lang, "dashboardPort"), value: String(last),
    validateInput: (v) => (parsePort(v) ? undefined : t(lang, "dashboardPortInvalid")) });
  const port = parsePort(typed);
  if (!port) return;
  await ctx.globalState.update("dashboardPort", port);
  const url = await vscode.env.asExternalUri(vscode.Uri.parse(`http://localhost:${port}/`));
  await vscode.commands.executeCommand("simpleBrowser.show", url.toString());
}

// A newer build from the school's download area, installed in place.
async function update(ctx: vscode.ExtensionContext, school: School, lang: Lang, asked: boolean): Promise<void> {
  const current = String(ctx.extension.packageJSON.version);
  if (!school.downloadUrl) { if (asked) void vscode.window.showInformationMessage(t(lang, "updateUnavailable")); return; }
  try {
    const r = await fetch(new URL("latest.json", school.downloadUrl).toString(), { cache: "no-store" });
    const offer = r.ok ? offeredUpdate(await r.json() as Record<string, unknown>, school.id, current, school.downloadUrl, packageName(school)) : undefined;
    if (!offer) { if (asked) void vscode.window.showInformationMessage(t(lang, "upToDate", { version: current })); return; }
    if (!asked) {
      const go = await vscode.window.showInformationMessage(t(lang, "updateAvailable", { version: offer.version }), t(lang, "updateNow"));
      if (!go) return;
    }
    const vsix = await fetch(offer.url);
    if (!vsix.ok) throw new Error(`${offer.url} answered ${vsix.status}`);
    const file = join(tmpdir(), `${packageName(school)}-${offer.version}.vsix`);
    writeFileSync(file, Buffer.from(await vsix.arrayBuffer()));
    await vscode.commands.executeCommand("workbench.extensions.installExtension", vscode.Uri.file(file));
    const reload = await vscode.window.showInformationMessage(t(lang, "updated", { version: offer.version }), t(lang, "reloadNow"));
    if (reload) await vscode.commands.executeCommand("workbench.action.reloadWindow");
  } catch (e) {
    if (asked) void vscode.window.showWarningMessage(t(lang, "updateFailed", { message: (e as Error).message }));
  }
}

// The school's agent, or one of the student's own `<prefix>.extraAgents`.
export async function pickAgent(creds: Pick<KeySource, "known">, chat: Pick<ChatView, "newChat">,
                                lang: Lang = "en", prefix = "bulkhours"): Promise<void> {
  const cfg = vscode.workspace.getConfiguration(prefix);
  const school = creds.known()?.agent;
  const extra = parseAgents(cfg.get<unknown[]>("extraAgents") ?? []);
  const items = [
    ...(school ? [{ label: school.label, description: t(lang, "schoolAgent"), id: "" }] : []),
    ...extra.map((a) => ({ label: a.label, description: a.command, id: a.id })),
  ];
  if (!items.length) {
    void vscode.window.showInformationMessage(t(lang, "pickAgentNone"));
    return;
  }
  const pick = await vscode.window.showQuickPick(items, { placeHolder: t(lang, "pickAgentPlaceholder") });
  if (!pick) return;
  await cfg.update("agent", pick.id, true);
  chat.newChat();
}

type Bar = Pick<vscode.StatusBarItem, "show" | "hide"> & { text?: string; tooltip?: unknown; backgroundColor?: unknown };

export function showMeter(bar: Bar, c: { spent: number; budget: number; currency?: "USD" | "EUR" } | undefined, lang: Lang): void {
  if (!c) { bar.hide(); return; }
  const l = level(c.spent, c.budget);
  bar.text = `$(credit-card) ${budgetText(c, lang)}`;
  bar.tooltip = t(lang, "budgetTitle");
  bar.backgroundColor = l === "ok" ? undefined
    : new vscode.ThemeColor(l === "warn" ? "statusBarItem.warningBackground" : "statusBarItem.errorBackground");
  bar.show();
}

export function deactivate(): void {}
