import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let say: (m: unknown) => void = () => {};
const html: string[] = [];
const webview = { cspSource: "csp", asWebviewUri: (u: unknown) => u, postMessage: async () => true, set html(x: string) { html.push(x); }, onDidReceiveMessage: (f: typeof say) => { say = f; } };
mock.module("vscode", { namedExports: {
  Uri: { file: (p: string) => p }, ViewColumn: { Beside: 2 }, RelativePattern: class {},
  window: { createWebviewPanel: () => ({ webview, onDidDispose() {} }) },
  workspace: { createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, dispose() {} }) },
} });
const { showPage } = await import("../src/vscode/renderEditor.ts");

test("reload takes the colleagues' last version and draws the page again, changed or not", () => {
  const file = join(mkdtempSync(join(tmpdir(), "page-")), "dashboard.html");
  writeFileSync(file, "<p>one</p>");
  showPage(file, "en", { media: fileURLToPath(new URL("../media", import.meta.url)), accent: "#fff", of: () => ({ people: [], add: "", hint: "", fixed: true }), title: () => "ds-ports", ask: async () => {}, latest: () => writeFileSync(file, "<p>two</p>"), history: () => undefined });
  say({ type: "reload" });
  say({ type: "reload" });
  assert.deepEqual(html.map((h) => /<p>(\w+)/.exec(h)![1]), ["one", "two", "two"]);
  assert.notEqual(html[1], html[2], "VS Code ignores the same text twice");
});

test("the arrows go through the versions, and one of them can be taken back", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "page-")), "dashboard.html"), used: string[] = [];
  writeFileSync(file, "<p>three</p>");
  const kept = ["one", "two", "three"].map((id, i) => ({ id, at: i, by: "ann", why: "" }));
  html.length = 0;
  showPage(file, "en", { media: fileURLToPath(new URL("../media", import.meta.url)), accent: "#fff", of: () => ({ people: [], add: "", hint: "", fixed: true }), title: () => "ds", ask: async () => {}, latest: () => {},
    history: () => ({ list: async () => kept, page: async (id) => `<p>${id}</p>`, use: async (v) => { used.push(v.id); }, said: (v) => `of ${v.by}` }) });
  const last = () => /<p>(\w+)/.exec(html.at(-1)!)![1], settle = () => new Promise((r) => setTimeout(r, 5));
  await settle();
  for (const [type, page] of [["newer", "three"], ["older", "two"], ["older", "one"], ["older", "one"], ["newer", "two"], ["newer", "three"], ["older", "two"]]) {
    say({ type }); await settle();
    assert.equal(last(), page, type);
  }
  assert.match(html.at(-1)!, /"text":"2 \/ 3"/);
  say({ type: "use" }); await settle();
  assert.deepEqual([used, last()], [["two"], "three"], "the page on the disk is shown again");
});
