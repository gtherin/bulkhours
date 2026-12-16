// Sign-in and keys, against a stand-in `vscode` and a fake key server.
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const opened: string[] = [];
const openedAs: string[] = [];
let typed: string | undefined;
// What VS Code hands back for the way home: itself, or with ?windowId=N.
let external = async (u: unknown) => u;
const warnings: string[] = [];
class EventEmitter { private l: (() => void)[] = []; event = (f: () => void) => { this.l.push(f); return { dispose() {} }; }; fire() { this.l.forEach((f) => f()); } }
mock.module("vscode", {
  namedExports: {
    EventEmitter,
    Uri: { parse: (s: string) => { const m = /^([a-z-]+):\/\/([^/]*)([^?]*)(?:\?(.*))?$/.exec(s)!;
      return { scheme: m[1], authority: m[2], path: m[3], query: m[4] ?? "", toString: () => s }; } },
    env: {
      uriScheme: "vscode",
      asExternalUri: (u: unknown) => external(u),
      openExternal: async (u: { toString(): string }) => { opened.push(u.toString()); openedAs.push(typeof u); return true; },
    },
    window: { showWarningMessage: async (m: string) => { warnings.push(m); }, showInputBox: async () => typed },
  },
});
const { Credentials } = await import("../src/vscode/credentials.ts");

const school = { id: "ipsa", name: "IPSA", accent: "#c8102e", signInUrl: "https://bh.fr/sign-in?school=ipsa", keyUrl: "https://bh.fr/api/workbench/key", creditsUrl: "https://bh.fr/api/workbench/credits", language: "en" as const, title: "BulkHours IPSA", prefix: "bulkhours", links: [] };
const reply = (minutes: number) => ({
  key: `sk-${minutes}`, base_url: "https://llm.bh.fr/v1", expires_at: new Date(Date.now() + minutes * 60e3).toISOString(),
  models: ["fast"], agent: { id: "gateka", label: "Gateka", command: "dsh" },
});

function setup(answer: { status: number; body?: unknown }) {
  const store = new Map<string, string>();
  const secrets: any = { get: async (k: string) => store.get(k), store: async (k: string, v: string) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); } };
  const calls: { auth: string | null; body: string }[] = [];
  globalThis.fetch = (async (_url: string, init: any) => {
    calls.push({ auth: init.headers.authorization, body: init.body });
    return { status: answer.status, json: async () => answer.body };
  }) as any;
  const c = new Credentials(secrets, school, "bulkhours.bulkhours-ipsa");
  let changes = 0;
  c.onDidChange(() => changes++);
  return { c, store, calls, changes: () => changes };
}

async function signIn(c: InstanceType<typeof Credentials>, token = "tok") {
  opened.length = 0;
  await c.signIn();
  const url = new URL(opened[0]);
  await c.handleUri({ path: "/signed-in", query: `state=${url.searchParams.get("state")}&token=${token}` } as any);
  return url;
}

test("sign-in opens the school's page with a way back, then fetches a key", async () => {
  const s = setup({ status: 200, body: reply(720) });
  const url = await signIn(s.c);
  assert.equal(url.origin + url.pathname, "https://bh.fr/sign-in");
  assert.equal(url.searchParams.get("school"), "ipsa");
  assert.equal(url.searchParams.get("redirect"), "vscode://bulkhours.bulkhours-ipsa/signed-in");
  assert.equal(await s.c.signedIn(), true);
  assert.deepEqual(s.calls, [{ auth: "Bearer tok", body: JSON.stringify({ school: "ipsa" }) }]);
  assert.equal(s.c.known()?.apiKey, "sk-720");
  assert.equal(s.changes(), 1);
});

test("a sign-in link this window did not ask for is ignored", async () => {
  const s = setup({ status: 200, body: reply(720) });
  warnings.length = 0;
  await s.c.handleUri({ path: "/signed-in", query: "state=forged&token=evil" } as any);
  assert.equal(await s.c.signedIn(), false);
  assert.equal(warnings.length, 1);
});

test("a fresh key is reused; one near expiry is renewed and says so", async () => {
  const s = setup({ status: 200, body: reply(720) });
  await signIn(s.c);
  assert.deepEqual((await s.c.currentKey()).renewed, false);
  const t = setup({ status: 200, body: reply(5) });
  await signIn(t.c);
  const again = await t.c.currentKey();
  assert.equal(again.renewed, true);
  assert.equal(t.calls.length, 2);
});

test("an expired session signs the student out", async () => {
  const s = setup({ status: 200, body: reply(5) });
  await signIn(s.c);
  globalThis.fetch = (async () => ({ status: 401, json: async () => ({}) })) as any;
  await assert.rejects(s.c.currentKey(), /your BulkHours session expired: sign in again/);
  assert.equal(await s.c.signedIn(), false);
  assert.equal(s.c.known(), undefined);
});

test("no credits left is said plainly, and the student stays signed in", async () => {
  const s = setup({ status: 402 });
  await assert.rejects(signIn(s.c), /no credits left for this period/);
  assert.equal(await s.c.signedIn(), true);
});

test("asking for a key before sign-in is refused", async () => {
  const s = setup({ status: 200, body: reply(720) });
  await assert.rejects(s.c.currentKey(), /not signed in/);
  assert.equal(s.calls.length, 0);
});

test("signing out forgets the token and the key", async () => {
  const s = setup({ status: 200, body: reply(720) });
  await signIn(s.c);
  await s.c.signOut();
  assert.equal(await s.c.signedIn(), false);
  assert.equal(s.c.known(), undefined);
});

test("the panel's budget is read with the sign-in, for this school", async () => {
  const s = setup({ status: 200, body: reply(720) });
  await signIn(s.c);
  const seen: string[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    seen.push(`${url} ${init.headers.authorization}`);
    return { status: 200, json: async () => ({ spent: 0.25, budget: 10, unit: "EUR" }) };
  }) as any;
  assert.deepEqual(await s.c.credits(), { spent: 0.25, budget: 10, currency: "EUR" });
  assert.deepEqual(seen, ["https://bh.fr/api/workbench/credits?school=ipsa Bearer tok"]);
});

test("a key from another course, or with its budget spent, is dropped: the next turn renews it", async () => {
  for (const [credits, renewed] of [
    [{ spent: 0, budget: 40, unit: "EUR", team: "course:81" }, true],     // moved to another course
    [{ spent: 20.35, budget: 20, unit: "EUR", team: "course:78" }, true], // spent: the proxy refuses it
    [{ spent: 1, budget: 20, unit: "EUR", team: "course:78" }, false],    // fine: kept
    [{ spent: 1, budget: 20, unit: "EUR" }, false],                       // an older key server
  ] as const) {
    const s = setup({ status: 200, body: { ...reply(720), team: "course:78" } });
    await signIn(s.c);
    const answer = globalThis.fetch;
    globalThis.fetch = (async () => ({ status: 200, json: async () => credits })) as any;
    assert.equal((await s.c.credits())?.budget, credits.budget);
    globalThis.fetch = answer;
    assert.equal((await s.c.currentKey()).renewed, renewed, JSON.stringify(credits));
  }
});

test("a budget that cannot be read is simply not shown, never an error", async () => {
  const s = setup({ status: 200, body: reply(720) });
  assert.equal(await s.c.credits(), undefined);                      // not signed in
  await signIn(s.c);
  globalThis.fetch = (async () => ({ status: 502, json: async () => ({}) })) as any;
  assert.equal(await s.c.credits(), undefined);
  globalThis.fetch = (async () => { throw new Error("offline"); }) as any;
  assert.equal(await s.c.credits(), undefined);
});


test("with several windows open the way back keeps its ?windowId, wherever VS Code puts it", async () => {
  const s = setup({ status: 200, body: reply(720) });
  const shapes = [
    { scheme: "vscode", authority: "gateka.gateka", path: "/signed-in?windowId=5", query: "" },     // as measured: in the path
    { scheme: "vscode", authority: "gateka.gateka", path: "/signed-in", query: "windowId=5" },      // as documented: the query
  ];
  try {
    for (const shape of shapes) {
      external = async () => shape;
      opened.length = 0;
      await s.c.signIn();
      assert.equal(new URL(opened[0]).searchParams.get("redirect"), "vscode://gateka.gateka/signed-in?windowId=5");
    }
  } finally { external = async (u: unknown) => u; }
});

test("the sign-in link is handed to VS Code as written: its own Uri round trip mangles a link inside a link", async () => {
  const s = setup({ status: 200, body: reply(720) });
  openedAs.length = 0;
  await s.c.signIn();
  assert.deepEqual(openedAs, ["string"]);
});

// "A code to paste", as Claude Code does (owner, 2026-11-12): no way back to
// the editor needed - another editor, a browser on another machine.
test("a code pasted from the sign-in page signs in; anything else is refused", async () => {
  const s = setup({ status: 200, body: reply(720) });
  opened.length = 0;
  typed = "  w1.ipsa.51.1797000000.0123456789abcdef0123456789abcdef \n";
  await s.c.signInWithCode();
  const url = new URL(opened[0]);
  assert.deepEqual([url.searchParams.get("school"), url.searchParams.get("mode"), url.searchParams.get("redirect")], ["ipsa", "code", null]);
  assert.equal(await s.c.signedIn(), true);
  assert.deepEqual(s.calls, [{ auth: "Bearer w1.ipsa.51.1797000000.0123456789abcdef0123456789abcdef", body: JSON.stringify({ school: "ipsa" }) }]);
  assert.equal(s.changes(), 1);
  const t = setup({ status: 200, body: reply(720) });
  for (const bad of [undefined, "", "hello", "w1.polytechnique.51.1797000000.0123456789abcdef0123456789abcdef"]) {
    typed = bad;
    await t.c.signInWithCode();
    assert.equal(await t.c.signedIn(), false, String(bad));
  }
  assert.match(warnings.at(-1)!, /not a sign-in code/);
});
