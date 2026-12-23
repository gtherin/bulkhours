"""The MaQI status bar for VS Code: memory, CPU, data rights, the machine, data
out, and a key about to expire. JupyterLab's MaQI bar shows the same items,
words, icons and order (maqi-lab src-ts/index.ts: change both together). Computed by MaQI's own code - maqi_lab's
server extension and quota, maqi_data's health check - never re-implemented.

Run by the extension with the hub's Python on a MaQI machine:
    /opt/tljh/user/bin/python maqi-status.py [fr|en]
Prints {"items": [{"id", "text", "tooltip", "level"}]}: no secret, ever (the
key files are read only to hand them to maqi_data, as the hub does).
"""
import datetime as dt
import json
import os
import pwd
import subprocess
import sys
import time

FR = (sys.argv[1:] or ["en"])[0] == "fr"
USER = pwd.getpwuid(os.getuid()).pw_name
KEYS = "/run/maqi/keys/%s" % USER
# Under the extension's XDG state folder, never in ~/.maqi (the platform's).
CACHE = os.path.join(os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state"), "maqi", "status-cache.json")
WASABI_TTL = 300          # the probe lists every bucket (~4 s); rights change rarely


def say(fr, en):
    return fr if FR else en


def env_file(name):
    vals = {}
    try:
        with open(os.path.join(KEYS, name), encoding="utf-8") as f:
            for line in f:
                line = line.strip().removeprefix("export ")
                if "=" in line and not line.startswith("#"):
                    k, v = line.split("=", 1)
                    vals[k] = v.strip().strip("'\"")
    except OSError:
        pass
    return vals


def gb(n):
    return ("%.1f Go" if FR else "%.1f GB") % (n / 2**30)


def session_cgroup():
    """The session JupyterLab measures: the person's Jupyter server unit, where
    its kernels and the browser VS Code run. A process started over SSH lives
    elsewhere (its own scope), so the unit is read by name, then our own."""
    unit = "/sys/fs/cgroup/system.slice/jupyter-%s.service" % USER
    if os.path.exists(os.path.join(unit, "memory.current")):
        return unit
    with open("/proc/self/cgroup", encoding="utf-8") as f:
        rel = next(l.split("::", 1)[1].strip() for l in f if l.startswith("0::"))
    return "/sys/fs/cgroup" + rel


def read(base, name):
    with open(os.path.join(base, name), encoding="utf-8") as f:
        return f.read().strip()


def limit(base, name):
    v = read(base, name)
    return None if v == "max" else int(v)


def running_for():
    """How long the person's Jupyter server has been running, or ""."""
    try:
        out = subprocess.run(["systemctl", "show", "jupyter-%s.service" % USER, "-p", "ExecMainStartTimestampMonotonic", "--value"],
                             capture_output=True, text=True, timeout=5).stdout.strip()
        m = int(time.clock_gettime(time.CLOCK_MONOTONIC) - int(out) / 1e6) // 60 if out != "0" else 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return ""
    return "%dh%02d" % (m // 60, m % 60) if m >= 60 else "%d min" % m if m else ""


def memory(base, connected):
    """As maqi_lab.serverext._memory: the working set (current minus inactive
    file cache) against the session's limits."""
    stat = dict(l.split() for l in read(base, "memory.stat").splitlines() if " " in l)
    events = dict(l.split() for l in read(base, "memory.events").splitlines() if " " in l)
    used = max(0, int(read(base, "memory.current")) - int(stat.get("inactive_file", 0)))
    soft, hard, core = limit(base, "memory.high"), limit(base, "memory.max"), limit(base, "memory.low")
    killed, slowed = int(events.get("oom_kill", 0)), int(events.get("high", 0))
    cap = soft or hard
    borrowed = used - core if cap and core and core < cap and used > core else 0
    level = "error" if killed or cap and used >= 0.9 * cap else "warn" if cap and used >= 0.75 * cap else "ok"
    tip = [say("Mémoire de votre session (noyaux, VS Code), comme la barre JupyterLab.",
               "Your session's memory (kernels, VS Code), as JupyterLab's bar.")]
    if core: tip.append(say("Part garantie : ", "Guaranteed share: ") + gb(core))
    if soft: tip.append(say("Ralentie au-delà de ", "Slowed above ") + gb(soft))
    if hard: tip.append(say("Un noyau est arrêté à ", "A kernel is stopped at ") + gb(hard))
    if connected: tip.append(say("Sessions sur la machine : %d", "Sessions on the machine: %d") % connected)
    if slowed: tip.append(say("Ralentie %d fois", "Slowed %d times") % slowed)
    if running_for(): tip.append(say("Votre serveur tourne depuis ", "Your server has been running for ") + running_for())
    if killed: tip.append(say("Noyaux arrêtés : %d", "Kernels stopped: %d") % killed)
    return {"id": "memory", "text": "RAM %s%s%s" % (
                gb(used), " / " + gb(cap) if cap else "", say(" · %s empruntés", " · %s borrowed") % gb(borrowed) if borrowed else ""),
            "tooltip": "\n".join(tip), "level": level}


def cpu(base):
    """The session's CPU over one second, against its share (cpu.max)."""
    def usage():
        return int(dict(l.split() for l in read(base, "cpu.stat").splitlines())["usage_usec"])
    q = read(base, "cpu.max").split()
    cores = int(q[0]) / int(q[1]) if q[0] != "max" else os.cpu_count()
    u0, t0 = usage(), time.monotonic()
    time.sleep(1)
    used = (usage() - u0) / 1e6 / (time.monotonic() - t0)
    pct = 100 * used / cores
    return {"id": "cpu", "text": "CPU %d %%" % round(pct),
            "tooltip": say("Processeur de votre session : %.1f cœur(s) utilisés sur %g alloués (machine : %d).",
                           "Your session's CPU: %.1f core(s) in use of %g allotted (machine: %d).") % (used, cores, os.cpu_count()),
            "level": "warn" if pct > 90 else "ok"}


def wasabi():
    try:
        with open(CACHE, encoding="utf-8") as f:
            c = json.load(f)
        if time.time() - c.get("at", 0) < WASABI_TTL:
            return c["value"]
    except (OSError, ValueError, KeyError):
        pass
    os.environ.update(env_file("wasabi.env"))
    try:
        from maqi_data import health
        r = health.check()
        value = {"state": r.get("state"), "message": r.get("message"), "datasets": r.get("datasets", 0),
                 "buckets": [{"bucket": b.get("bucket"), "ok": bool(b.get("ok"))} for b in r.get("buckets", [])]}
    except Exception as e:  # a broken probe must not break the bar
        value = {"state": "down", "message": ("%s: %s" % (type(e).__name__, e))[:160], "datasets": 0, "buckets": []}
    try:
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        with open(CACHE, "w", encoding="utf-8") as f:
            json.dump({"at": time.time(), "value": value}, f)
    except OSError:
        pass
    return value


def data_item():
    w = wasabi()
    ok = [b["bucket"] for b in w["buckets"] if b["ok"]]
    denied = [b["bucket"] for b in w["buckets"] if not b["ok"]]
    tip = ["Wasabi : %s" % (w.get("message") or w.get("state"))]
    tip += ["✓ " + b for b in ok] + ["✗ " + b for b in denied]
    level = "ok" if w.get("state") == "ok" else "warn" if ok else "error"
    text = "$(database) %d/%d · %d %s" % (len(ok), len(w["buckets"]), w.get("datasets", 0), say("jeux", "datasets"))
    return {"id": "data", "text": text, "tooltip": "\n".join(tip), "level": level}


def idle_item(serverext):
    """The machine's idle verdict (the fleet's idle cron, every ten minutes)."""
    d = serverext._idle()
    if not d or not d.get("status"):
        return None
    why = d.get("why") or []
    why = why if isinstance(why, list) else [str(why)]
    status, now = d["status"], time.time()
    level = "ok"
    if status == "stopping":
        left = (d.get("deadline") or 0) - now
        text = say("arrêt dans %d min", "stopping in %d min") % -(-left // 60) if left > 0 else say("arrêt en cours", "stopping now")
        tip = say("%s a demandé l'arrêt de cette machine : enregistrez vos fichiers.",
                  "%s asked to stop this machine: save your files.") % (d.get("by") or say("Quelqu'un", "Someone"))
        level = "error"
    elif status == "idle":
        age = round((now - d["measured_at"]) / 60) if d.get("measured_at") else 0
        left = max(0, (d.get("off_in_minutes") or 0) - age)
        text = say("arrêt dans %d min", "off in %d min") % left if left else say("arrêt imminent", "off soon")
        tip = say("Inactive : elle s'éteint après %d min sans activité.", "Idle: it stops after %d min without activity.") % (d.get("delay_minutes") or 0)
        level = "warn"
    elif status == "busy":
        text = say("active", "active")
        tip = say("La machine reste allumée : ", "The machine stays on: ")
    else:
        text = say("vient de démarrer", "just started")
        tip = say("Le décompte d'inactivité commence après %d min.", "The idle count starts after %d min.") % (d.get("grace_minutes") or 0)
    return {"id": "idle", "text": "$(pulse) " + text, "tooltip": tip + ("\n" + "\n".join(why) if why else ""), "level": level}


def keys_item():
    """Only when a key is about to expire: they renew by themselves, so the
    rest of the time their countdown is nothing to act on."""
    names = {"llm.env": ("MAQI_LLM_EXPIRE", say("Clé des modèles", "Model key")),
             "wasabi.env": ("MAQI_WASABI_EXPIRE", say("Clé des données", "Data key"))}
    left = {}
    for f, (var, name) in names.items():
        try:
            end = dt.datetime.fromisoformat(env_file(f).get(var, "").replace("Z", "+00:00"))
            left[name] = int((end - dt.datetime.now(dt.timezone.utc)).total_seconds() // 60)
        except (ValueError, TypeError):
            pass
    soon = {n: m for n, m in left.items() if m < 30}
    if not soon:
        return None
    worst = min(soon.values())
    say_left = lambda m: say("expirée", "expired") if m <= 0 else "%d min" % m
    return {"id": "keys", "text": "$(key) " + say_left(worst),
            "tooltip": "\n".join("%s : %s" % (n, say_left(m)) for n, m in soon.items()), "level": "warn"}


def egress_item(quota):
    try:
        st = quota.status("egress_gb")
    except Exception:
        return None
    if not st.get("live"):
        return None
    return {"id": "egress", "text": "$(cloud-upload) %s" % st.get("used_str", "") ,
            "tooltip": say("Données sorties de la machine (compteur MaQI) : %s sur %s.",
                           "Data sent out of the machine (MaQI meter): %s of %s.") % (st.get("used_str"), st.get("limit_str")),
            "level": "error" if st.get("over") else "warn" if st.get("warn") else "ok"}


def main():
    items = []
    try:
        from maqi_lab import quota, serverext
    except Exception:
        quota = serverext = None
    try:
        base = session_cgroup()
    except Exception:
        base = None
    connected = serverext._connected() if serverext else None
    for make in ((lambda: memory(base, connected)) if base else None, (lambda: cpu(base)) if base else None, data_item,
                 (lambda: idle_item(serverext)) if serverext else None, (lambda: egress_item(quota)) if quota else None, keys_item):
        if make is None:
            continue
        try:
            it = make()
        except Exception:
            it = None
        if it:
            items.append(it)
    print(json.dumps({"items": items}, ensure_ascii=False))


main()
