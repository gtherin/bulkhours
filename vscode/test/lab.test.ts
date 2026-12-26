// The JupyterLab program as the Jupyter server drives it: lines in, lines out.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "lab-")), home = join(dir, "home");
mkdirSync(home); mkdirSync(join(dir, "dist")); cpSync(at("media"), join(dir, "media"), { recursive: true }); cpSync(at("package.json"), join(dir, "package.json"));
writeFileSync(join(home, "maqi.chat"), JSON.stringify({ messages: [{ type: "msg", id: "1", sender: "ann", body: "Which ports?", time: 1e9 }] }));
const school = JSON.parse(readFileSync(at("schools/maqi.json"), "utf8"));
await build({ entryPoints: [at("src/lab/main.ts")], outfile: join(dir, "dist/lab.cjs"), bundle: true, platform: "node", format: "cjs", logLevel: "error",
  alias: { vscode: at("src/lab/vscode.ts") }, define: { __SCHOOL__: JSON.stringify(school) } });

const p = spawn(process.execPath, [join(dir, "dist/lab.cjs"), home, "/opt/py"], { env: { PATH: process.env.PATH, HOME: home, LANG: "en_US" }, stdio: ["pipe", "pipe", "inherit"] });
after(() => p.kill());
const heard: any[] = [];
createInterface({ input: p.stdout }).on("line", (l) => heard.push(JSON.parse(l)));
const say = (m: object) => p.stdin.write(`${JSON.stringify(m)}\n`);
const wait = async (is: (m: any) => boolean): Promise<any> => { for (let i = 0; i < 400; i++) { const m = heard.find(is); if (m) return m; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`not heard: ${is}`); };
const get = async (n: number, path: string) => { say({ get: n, path }); const m = await wait((x) => x.got === n); return { ...m, body: Buffer.from(m.body, "base64").toString() }; };

test("the page is the panel's, with its way back; only its own files are served", async () => {
  const page = await get(1, "");
  assert.match(page.body, /questions here are recorded/);
  assert.match(page.body, /connect-src 'self';.*script-src 'nonce-/); assert.match(page.body, /media\/lab\.js.*media\/markdown\.js.*media\/chat\.js/s);
  assert.equal((await get(2, "media/lab.js")).status, 200);
  for (const [n, path] of ["package.json", "../home/maqi.chat", "media/../package.json", "/etc/passwd", "media/platform/maqi-status.py", "media/none.js"].entries()) assert.equal((await get(10 + n, path)).status, 404, path);
});

test("a chat from JupyterLab is offered and opened; answers count only from the page asked", async () => {
  say({ opened: "a" }); say({ from: "a", msg: { type: "ready" } });
  await wait((m) => m.msg?.type === "state");
  say({ from: "a", msg: { lab: "command", id: "history" } });
  const ask = (await wait((m) => m.msg?.lab === "pick")).msg, i = ask.items.findIndex((x: any) => x.description === "maqi.chat");
  assert.match(ask.items[i].label, /Which ports\?/);
  say({ opened: "b" }); say({ from: "b", msg: { lab: "answer", ask: ask.ask, value: i } }); say({ from: "never", msg: { lab: "answer", ask: ask.ask, value: i } });
  await get(30, "");
  assert.ok(!heard.some((m) => m.msg?.transcript?.length), "not their question");
  say({ from: "a", msg: { lab: "answer", ask: ask.ask, value: i } });
  assert.equal((await wait((m) => m.msg?.transcript?.length)).msg.transcript[0].text, "Which ports?");
  const name = (await wait((m) => m.msg?.lab === "title" && m.msg.title)).msg.title, before = heard.length;
  say({ from: "a", msg: { type: "ready" } });
  await wait((m) => heard.indexOf(m) >= before && m.msg?.lab === "title" && m.msg.title === name);      // a page drawn again shows it
  say({ from: "a", msg: { lab: "command", id: "signOut" } }); say({ from: "a", msg: "rubbish" });
  assert.equal((await get(31, "")).status, 200, "still there");
});

test("the list follows what is typed there, and a message found opens its chat at it", async () => {
  const from = heard.length, after = (is: (m: any) => boolean) => wait((m) => heard.indexOf(m) >= from && is(m));
  say({ from: "a", msg: { lab: "command", id: "history" } });
  const ask = (await after((m) => m.msg?.lab === "pick")).msg;
  say({ from: "a", msg: { lab: "typed", live: ask.live, value: "PORTS" } });
  const items = (await after((m) => m.msg?.lab === "items")).msg.items, hit = items.find((x: any) => x.always && !x.part);
  assert.match(hit.label, /Which ports\?/);
  say({ from: "a", msg: { lab: "answer", ask: ask.ask, value: hit.id } });
  assert.deepEqual((await after((m) => m.msg?.type === "find")).msg.words, ["ports"]);
});
