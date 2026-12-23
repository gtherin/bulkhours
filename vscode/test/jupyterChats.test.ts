import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ConversationStore } from "../src/core/conversationStore.ts";
import { adopted, copyOf, jupyterChats } from "../src/core/jupyterChats.ts";

const home = mkdtempSync(join(tmpdir(), "jl-"));
const say = (sender: string, body: string, time: number, more = {}) => ({ type: "msg", id: `${sender}${time}`, sender, body, time, ...more });
const BOT = "jupyter-ai-personas::maqi_lab::CodeAgent";
const put = (path: string, messages: unknown[] | string) => { const f = join(home, path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof messages === "string" ? messages : JSON.stringify({ messages, users: {} })); return f; };

const top = put("maqi.chat", [say(BOT, "Welcome", 1e9), say("ann", "Which  ports?", 1e9 + 60), say(BOT, "Two.", 1e9 + 90, { metadata: { tool_calls: [{ title: "ls" }] } }), say("ben", "And now?", 1e9 + 120), say("ann", "gone", 1e9 + 130, { deleted: true })]);
put(".maqi-archive/oil.chat", [say("ann", "oil", 2e9)]);
put("proj/deep/runs.chat", [say("ann", "runs", 15e8)]);
put("proj/welcome.chat", [say(BOT, "hello", 1)]);
put("untitled.chat", ""); put("proj/node_modules/x.chat", [say("ann", "no", 3e9)]); put(".hidden/x.chat", [say("ann", "no", 3e9)]);

test("every chat someone asked something in is found, archived ones too, newest first", () => {
  assert.deepEqual(jupyterChats(home).map((c) => [c.title, c.questions]), [["oil", 1], ["runs", 1], ["Which ports?", 2]]);
});

test("opened, it is copied whole with its times and models; the file is not touched", () => {
  const before = readFileSync(top, "utf8"), files = readdirSync(home), store = new ConversationStore(mkdtempSync(join(tmpdir(), "st-")));
  const c = jupyterChats(home).at(-1)!, file = store.adopt(...adopted(c, "ann", "maqi")), o = store.read(file)!;
  assert.ok(basename(file).endsWith(copyOf(c)));
  assert.deepEqual(o.transcript.map((e: any) => [e.kind, e.text ?? e.title, e.at, e.model]), [["agent", "Welcome", undefined, undefined],
    ["user", "Which  ports?", (1e9 + 60) * 1000, "code"], ["tool", "ls", undefined, undefined], ["agent", "Two.", undefined, undefined], ["user", "ben: And now?", (1e9 + 120) * 1000, undefined]]);
  assert.deepEqual([o.title, store.list()[0].questions, store.list()[0].cwd, store.list()[0].updated], ["Which ports?", 2, home, (1e9 + 120) * 1000]);
  assert.deepEqual([readFileSync(top, "utf8"), readdirSync(home)], [before, files]);
  writeFileSync(top, JSON.stringify({ messages: [...JSON.parse(before).messages, say("ann", "more", 1e9 + 200)] }));
  assert.notEqual(jupyterChats(home).at(-1)!.id, c.id, "gone on with in JupyterLab: offered again");
});
