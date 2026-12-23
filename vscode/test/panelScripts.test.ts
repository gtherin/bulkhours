import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import ts from "typescript";

// A name taken out while still used blanks the panel only when that line runs
// (1.3.0: `picture`, in any chat with a pasted image). Nothing else reads these.
const GIVEN = ["acquireVsCodeApi", "PEOPLE_CSS", "PEOPLE_ACCENT", "PEOPLE_STATE", "PEOPLE_RELOAD"];   // by VS Code, by barHtml

test("the panel's scripts use no name that does not exist", () => {
  const files = ["lab.js", "chat.js", "people.js", "page.js", "markdown.js"].map((f) => fileURLToPath(new URL(`../media/${f}`, import.meta.url)));
  const missing = files.flatMap((f) => {
    const program = ts.createProgram([f], { allowJs: true, checkJs: true, noEmit: true, types: [], target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"] });
    return program.getSemanticDiagnostics(program.getSourceFile(f)).filter((d) => [2304, 2552, 18004].includes(d.code))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " ").match(/'([^']+)'/)![1]);
  });
  assert.deepEqual(missing.filter((n) => !GIVEN.includes(n)), []);
});

// `log.innerHTML +=` draws every button again, without its click (the empty
// panel's suggestions and recent chats did nothing from 1.5.0 to 1.7.1).
test("nothing in the log is wired before its last redraw", () => {
  const lines = readFileSync(new URL("../media/chat.js", import.meta.url), "utf8").split("\n");
  const at = (text: string) => lines.reduce((found: number, l: string, i: number) => (l.includes(text) ? i : found), -1);
  const last = at("log.innerHTML +="), start = at("log.innerHTML = s.transcript.length");
  assert.ok(start > 0 && last > start);
  assert.deepEqual(lines.slice(start, last).filter((l: string) => /log\.querySelector.*(onclick|addEventListener)/.test(l)), []);
});
