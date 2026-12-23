import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let say: (m: unknown) => void = () => {};
const html: string[] = [];
const webview = { cspSource: "csp", asWebviewUri: (u: unknown) => u, set html(x: string) { html.push(x); }, onDidReceiveMessage: (f: typeof say) => { say = f; } };
mock.module("vscode", { namedExports: {
  Uri: { file: (p: string) => p }, ViewColumn: { Beside: 2 }, RelativePattern: class {},
  window: { createWebviewPanel: () => ({ webview, onDidDispose() {} }) },
  workspace: { createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, dispose() {} }) },
} });
const { showPage } = await import("../src/vscode/renderEditor.ts");

test("reload takes the colleagues' last version and draws the page again, changed or not", () => {
  const file = join(mkdtempSync(join(tmpdir(), "page-")), "dashboard.html");
  writeFileSync(file, "<p>one</p>");
  showPage(file, "en", { media: fileURLToPath(new URL("../media", import.meta.url)), accent: "#fff", of: () => ({ people: [], add: "", hint: "", fixed: true }), title: () => "ds-ports", ask: async () => {}, latest: () => writeFileSync(file, "<p>two</p>") });
  say({ type: "reload" });
  say({ type: "reload" });
  assert.deepEqual(html.map((h) => /<p>(\w+)/.exec(h)![1]), ["one", "two", "two"]);
  assert.notEqual(html[1], html[2], "VS Code ignores the same text twice");
});
