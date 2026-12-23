import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandFor, Dashboards, dashboardsIn, freePort, hasOwn, kindOf, pageOf } from "../src/core/dashboards.ts";

const python = fileURLToPath(new URL("./fixtures/fake-python.sh", import.meta.url));
const ST = "import streamlit as st\n", MO = "import marimo\napp = marimo.App()\n";
const project = mkdtempSync(join(tmpdir(), "dash-"));
const put = (path: string, text: string) => { mkdirSync(join(project, path, ".."), { recursive: true }); writeFileSync(join(project, path), text); };
put("app.py", "from streamlit import title\n");
put("dashboards/news.py", MO);
put("dashboards/helpers.py", "x = 1\n");
put("dashboards/hormuz/app.py", ST);
put("dashboards/empty/readme.md", "");
put("src/other.py", ST);

test("what a file imports says what runs it", () => {
  assert.deepEqual([ST, MO, "# import streamlit\n"].map(kindOf), ["streamlit", "marimo", undefined]);
});

test("a folder's dashboards: dashboards/, one level down, and the project's own app.py", () => {
  assert.deepEqual(dashboardsIn(project).map((d) => [d.name, d.kind]).sort(),
    [["hormuz", "streamlit"], ["news", "marimo"], [project.split("/").at(-1), "streamlit"]].sort());
  assert.deepEqual(dashboardsIn(join(project, "dashboards")).map((d) => d.name), ["hormuz", "news"]);
  assert.deepEqual(dashboardsIn(join(project, "src")), []);
});

test("a page is a dashboard, and comes before an app of the same name", () => {
  const top = mkdtempSync(join(tmpdir(), "page-"));
  const add = (path: string, text = "") => { mkdirSync(join(top, path, ".."), { recursive: true }); writeFileSync(join(top, path), text); };
  add("dashboards/a.html"); add("dashboards/a.py", ST);
  add("dashboards/b/b.html"); add("dashboards/b/app.py", ST); add("dashboards/b/page.html");
  add("dashboards/c/index.html"); add("dashboards/d/page.html");
  const files = (dir: string) => dashboardsIn(dir).map((d) => [d.name, d.kind, d.file.slice(top.length + 12)]);
  const b = ["b", "page", "b/b.html"];
  assert.deepEqual(files(top), [["a", "page", "a.html"], b, ["c", "page", "c/index.html"]]);
  assert.deepEqual(files(join(top, "dashboards/b")), [b]);
});

test("both kinds are served on this machine only, and only to who holds the secret, which never shows in the arguments", () => {
  const st = commandFor({ name: "a", file: "/p/a.py", kind: "streamlit" }, 5000, "hub.example", { python: "/v/python" }, "S3");
  assert.equal(st.command, "/v/python");
  assert.match(st.args.join(" "), /streamlit run \/p\/a\.py --server\.port 5000 --server\.address 127\.0\.0\.1 .*--browser\.serverAddress hub\.example/);
  assert.deepEqual([st.env, st.path], [{ STREAMLIT_SERVER_BASE_URL_PATH: "S3" }, "/S3/"]);
  const mo = { name: "a", file: "/p/a.py", kind: "marimo" as const };
  const run = commandFor(mo, 5000, "h", { python: "py" }, "S3");
  assert.match([run.command, ...run.args].join(" "), /^py -m marimo run \/p\/a\.py --port 5000 --host 127\.0\.0\.1 --headless --token --token-password-file -$/);
  assert.deepEqual([run.input, run.path], ["S3", "/?access_token=S3"]);
  assert.equal(commandFor(mo, 5000, "h", { python: "py", marimo: "/v/marimo" }, "S3").command, "/v/marimo");
  assert.ok(![...st.args, ...run.args].includes("S3"));
});

test("started once, stopped, and a failure says the program's own words", async () => {
  let changes = 0;
  const runs = new Dashboards(() => { changes++; });
  const d = { name: "h", file: "/p/h.py", kind: "streamlit" as const };
  const port = await freePort();
  const [a, b] = await Promise.all([runs.start(d, project, port, "h", { python }), runs.start(d, project, port + 1, "h", { python })]);
  assert.deepEqual([a.port, b, runs.state(d.file)], [port, a, "running"]);
  assert.match(a.path, /^\/[0-9a-f]{48}\/$/);
  assert.deepEqual(runs.started(), [d], "listed even if its file is renamed");
  runs.stop(d.file);
  for (let i = 0; i < 100 && runs.state(d.file) !== "stopped"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(runs.state(d.file), "stopped");
  assert.ok(changes >= 3);
  await assert.rejects(runs.start({ ...d, kind: "marimo" }, project, await freePort(), "h", { python }), /No module named marimo/);
  assert.equal(runs.state(d.file), "stopped");
  runs.dispose();
});

test("a dashboard named after its folder takes the standard name; the newer of the two is kept", () => {
  const top = mkdtempSync(join(tmpdir(), "bh-std-")), dir = join(top, "dashboards", "hormuz");
  mkdirSync(dir, { recursive: true });
  assert.equal(pageOf(top, "hormuz"), join(dir, "dashboard.html"));
  assert.equal(pageOf(dir, "another-chat"), join(dir, "dashboard.html"), "in a dashboard's own folder, it is that one");
  assert.equal(hasOwn(dir, "x", top), false);
  writeFileSync(join(dir, "hormuz.html"), "1");
  assert.equal(hasOwn(dir, "x", top), true);
  assert.deepEqual(readdirSync(dir), ["dashboard.html"]);
  writeFileSync(join(dir, "hormuz.html"), "2");   // built again by a recipe of before
  utimesSync(join(dir, "hormuz.html"), new Date(), new Date(Date.now() + 1000));
  hasOwn(dir, "x", top);
  assert.deepEqual([readdirSync(dir), readFileSync(join(dir, "dashboard.html"), "utf8")], [["dashboard.html"], "2"]);
});
