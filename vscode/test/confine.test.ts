// The kernel's lock itself (media/platform/maqi-confine.py), with real
// attempts. A machine whose kernel cannot do it must run nothing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { locked } from "../src/core/agents.ts";

const EXT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, ""), SCRIPT = `${EXT}/media/platform/maqi-confine.py`;
const able = spawnSync("/usr/bin/python3", ["-I", "-c", "import ctypes; print(ctypes.CDLL(None).syscall(444, None, ctypes.c_size_t(0), 1))"], { encoding: "utf8" });
const CAN = Number(able.stdout) >= 5;

test(`only the folders given are open, or nothing runs (this kernel ${CAN ? "locks" : "cannot"})`, () => {
  const base = mkdtempSync(join(tmpdir(), "bh-confine-")), [folder, page, own, other] = ["f", "p", "o", "x"].map((d) => join(base, d));
  for (const d of [folder, page, own, other]) mkdirSync(d);
  writeFileSync(join(folder, "a"), "inside"); writeFileSync(join(other, "s"), "SECRET"); symlinkSync(other, join(folder, "l"));
  process.env.BH_TEST_SECRET = "SECRET";
  const run = (command: string) => {
    const l = locked({ command: "/bin/sh", args: ["-c", command], env: {} }, { folder, page, own }, EXT);
    return spawnSync(l.command, l.args, { env: l.env, encoding: "utf8", timeout: 15000 });
  };
  try {
    if (!CAN) {
      const r = run(`echo ran > ${folder}/ran`);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /not started/);
      return assert.equal(existsSync(join(folder, "ran")), false);
    }
    assert.equal(run(`cat ${folder}/a; echo b > ${folder}/b; echo c > ${page}/c`).stdout, "inside");
    assert.deepEqual([folder + "/b", page + "/c"].map((f) => readFileSync(f, "utf8").trim()), ["b", "c"]);
    const tried = run(`cat ${other}/s ${folder}/l/s /proc/${process.pid}/environ; ls ${homedir()}; ls /tmp; ls /home; env; echo x > ${other}/w; mv ${other}/s ${folder}/s; ln ${other}/s ${folder}/h`);
    assert.doesNotMatch(tried.stdout, /SECRET/);
    assert.deepEqual([existsSync(join(other, "w")), existsSync(join(folder, "s")), existsSync(join(folder, "h"))], [false, false, false]);
    const net = run(`/usr/bin/python3 -I -c "
import socket
for f in (lambda: socket.create_connection(('127.0.0.1', 22), 3), lambda: socket.socket(socket.AF_UNIX), lambda: socket.create_server(('127.0.0.1', 0))):
    try: f(); print('open')
    except OSError as e: print(e.errno)
"`);
    assert.deepEqual(net.stdout.trim().split("\n"), ["13", "1", "13"]);
    assert.equal(spawnSync("/usr/bin/python3", ["-I", SCRIPT, "--rw", folder], { encoding: "utf8" }).status, 1, "bad arguments: nothing runs");
  } finally { rmSync(base, { recursive: true }); delete process.env.BH_TEST_SECRET; }
});
