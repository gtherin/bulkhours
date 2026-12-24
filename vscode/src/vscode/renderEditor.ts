// "Rendered page (HTML)" in Reopen Editor With, for .py files: a marimo
// notebook's page (marimo export html, results only) in a tab, rendered
// again at each save of the file - by the person or by the agent.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import * as vscode from "vscode";
import { t, type Lang } from "../core/i18n.ts";
import { pythonFor } from "./python.ts";
import type { Version } from "../core/versions.ts";
import { barHtml, isMarimo, marimoCandidates, pageHtml, showable, type PageState, type PageVersions } from "../core/render.ts";

const EXPORT_TIMEOUT_MS = 15 * 60_000;

type Result = { ok: true } | { ok: false; why: string };

function run(cmd: string, args: string[], cwd: string): Promise<Result & { missing?: boolean }> {
  return new Promise((resolve) => execFile(cmd, args, { cwd, timeout: EXPORT_TIMEOUT_MS, maxBuffer: 8 << 20 }, (err, _out, errOut) => {
    if (!err) return resolve({ ok: true });
    const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
    resolve({ ok: false, missing, why: (String(errOut).trim().split("\n").slice(-12).join("\n") || err.message).slice(0, 3000) });
  }));
}

// A session's page (<run directory>/renders/x.html) in a tab beside the code,
// shown again when the file changes. One tab per page.
const open = new Map<string, vscode.WebviewPanel>();
// Who a page is shared with, and the question that changes it: the chat's own.
export type PageSharing = { media: string; accent: string; of: (file: string) => PageState; title: (file: string) => string | undefined; ask: (file: string) => Promise<void>; latest: () => void;
  history: (file: string) => PageHistory | undefined };
// A dashboard's versions, the present one last. No `use`: a colleague's, looked at only.
export type PageHistory = { list: () => Promise<Version[]>; page: (id: string) => Promise<string>; use?: (v: Version) => Promise<void>; said: (v: Version) => string };
// Open pages, to say a version was kept, and which one each shows.
const looks = new Map<string, { again: () => Promise<void>; shown: () => PageVersions | undefined }>();
export const versionKept = (file: string): void => { void looks.get(file)?.again(); };
const told = new Map<string, string>();
export function tellPages(sharing: PageSharing): void {
  for (const [file, panel] of open) {
    const title = sharing.title(file);
    if (title && title !== panel.title) panel.title = title;
    const state = { ...sharing.of(file), versions: looks.get(file)?.shown() }, now = JSON.stringify(state);
    if (told.get(file) === now) continue;
    told.set(file, now);
    void panel.webview.postMessage({ type: "people", state });
  }
}

export function showPage(file: string, lang: Lang, sharing: PageSharing, title = basename(file)): void {
  const existing = open.get(file);
  if (existing) { existing.reveal(undefined, true); return; }
  const dir = vscode.Uri.file(dirname(file));
  const panel = vscode.window.createWebviewPanel("gateka.page", sharing.title(file) ?? title, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    { enableScripts: true, localResourceRoots: [dir], retainContextWhenHidden: true });
  const asset = (name: string) => readFileSync(join(sharing.media, name), "utf8");
  const parts = { people: asset("people.js"), page: asset("page.js"), css: asset("people.css") };
  let drawn = 0;                      // the same page again is drawn again only if its text differs
  let versions: Version[] = [], at = "";      // "": the present one
  const shown = (): PageVersions | undefined => {
    const n = at ? versions.findIndex((v) => v.id === at) : versions.length - 1, v = versions[n];
    if (!v || versions.length < 2) return undefined;
    const said = sharing.history(file)?.said(v) ?? "";
    return { text: `${n + 1} / ${versions.length}`, about: said, older: t(lang, "pageOlder"), newer: t(lang, "pageNewer"), first: n === 0, last: !at,
      use: at && sharing.history(file)?.use ? t(lang, "pageUse") : "" };
  };
  const again = async (): Promise<void> => {
    try { versions = await sharing.history(file)?.list() ?? []; } catch { versions = []; }     // no git here: the page alone
    if (at && !versions.some((v) => v.id === at)) { at = ""; draw(); }
    if (open.get(file) === panel) tellPages(sharing);
  };
  looks.set(file, { again, shown });
  const go = async (id: string): Promise<void> => {
    const old = id && id !== versions.at(-1)?.id ? await sharing.history(file)?.page(id) : undefined;
    at = old === undefined ? "" : id;
    draw(old);
  };
  const draw = (old?: string): void => {
    try {
      const state = { ...sharing.of(file), versions: shown() };
      told.set(file, JSON.stringify(state));
      panel.webview.html = pageHtml(old ?? readFileSync(file, "utf8"), `${panel.webview.asWebviewUri(dir).toString()}/`, panel.webview.cspSource, barHtml(parts, sharing.accent, state, t(lang, "pageReload"))) + `<!-- ${++drawn} -->`;
    } catch (e) {
      panel.webview.html = `<body><pre>${t(lang, "renderUnreadable", { message: (e as Error).message }).replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;"))}</pre>`;
    }
  };
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, basename(file)));
  // Not under someone looking at an earlier version.
  const changed = (): void => { if (!at) draw(); void again(); };
  watcher.onDidChange(changed);
  watcher.onDidCreate(changed);       // replaced whole, as a shared page is
  open.set(file, panel);
  panel.webview.onDidReceiveMessage((m) => { 
    if (m?.type === "share") void sharing.ask(file);
    if (m?.type === "reload") { at = ""; sharing.latest(); draw(); }
    const n = at ? versions.findIndex((v) => v.id === at) : versions.length - 1, use = sharing.history(file)?.use;
    const failed = (e: Error): void => { void vscode.window.showErrorMessage(e.message); };
    if (m?.type === "older" && n > 0) go(versions[n - 1].id).catch(failed);
    if (m?.type === "newer" && at) go(versions[n + 1]?.id ?? "").catch(failed);
    if (m?.type === "use" && at && use) use(versions[n]).then(() => go("")).then(again).catch(failed);
  });
  panel.onDidDispose(() => { watcher.dispose(); open.delete(file); told.delete(file); looks.delete(file); });
  draw();
  void again();
}

// A session's SERVED page (renders/<name>.url): an address on this machine
// opens in a tab beside the code, through VS Code's own way to a local port
// (code-server: its /proxy/<port>/, behind the same sign-in); any other
// address opens in the person's browser.
export async function showLink(url: string): Promise<void> {
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url)) {
    const reachable = await vscode.env.asExternalUri(vscode.Uri.parse(url));
    await vscode.commands.executeCommand("simpleBrowser.show", reachable.toString(true));
  } else {
    await vscode.env.openExternal(url as unknown as vscode.Uri);
  }
}

// Its folder has another name: an open tab goes on at the new place.
export function movePage(from: string, to: string, lang: Lang, sharing: PageSharing): void {
  const panel = open.get(from);
  if (!panel) return;
  panel.dispose();
  showPage(to, lang, sharing);
}

export class RenderEditor implements vscode.CustomReadonlyEditorProvider {
  private readonly prefix: string;
  private readonly lang: Lang;

  constructor(prefix: string, lang: Lang) {
    this.prefix = prefix;
    this.lang = lang;
  }

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => {} };
  }

  resolveCustomEditor(doc: vscode.CustomDocument, panel: vscode.WebviewPanel): void {
    panel.webview.options = { enableScripts: true };
    const file = doc.uri.fsPath;
    let running = false, again = false;
    const render = async (): Promise<void> => {
      if (running) { again = true; return; }
      running = true;
      try { panel.webview.html = await this.page(file); } finally { running = false; }
      if (again) { again = false; void render(); }
    };
    // Saved by the person (an editor) or written by the agent (the disk).
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dirname(file)), basename(file)));
    watcher.onDidChange(() => void render());
    panel.onDidDispose(() => watcher.dispose());
    void render();
  }

  private async page(file: string): Promise<string> {
    let source = "";
    try { source = readFileSync(file, "utf8"); } catch (e) { return this.note(t(this.lang, "renderUnreadable", { message: (e as Error).message })); }
    if (!isMarimo(source)) return this.note(t(this.lang, "renderNotMarimo"));
    const out = join(tmpdir(), `${this.prefix}-render-${createHash("sha1").update(file).digest("hex").slice(0, 12)}.html`);
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))?.uri.fsPath ?? dirname(file);
    const setting = vscode.workspace.getConfiguration(this.prefix).get<string>("marimo");
    const interpreter = await pythonFor(folder);
    let last = "";
    for (const marimo of marimoCandidates(setting, interpreter)) {
      const r = await run(marimo, ["export", "html", file, "-o", out, "--no-include-code"], folder);
      if (r.ok) return showable(readFileSync(out, "utf8"));
      last = r.why;
      if (!r.missing) break;           // marimo ran and failed: say why, do not try another
    }
    return this.note(t(this.lang, "renderFailed", { message: last }));
  }

  private note(text: string): string {
    const esc = text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`
      + `<body style="font:13px var(--vscode-font-family);color:var(--vscode-foreground);padding:16px"><pre style="white-space:pre-wrap">${esc}</pre>`;
  }
}
