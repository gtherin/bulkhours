// The chat panel. Everything the agent sends is escaped before it is shown;
// formatting is a small, safe subset (code blocks, inline code, bold, links).
// The meters, the "is thinking" line and the motion follow MaQI's lab
// extension (maqi-instance jupyterhub/maqi-lab).
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $("log"), input = $("input"), form = $("ask"), go = $("go"), line = $("budgetline");
  const model = $("model"), thumbs = $("thumbs"), mic = $("mic");
  const budget = $("budget"), context = $("context"), compact = $("compact"), clear = $("clear"), strip = $("tabs");
  const W = JSON.parse($("words").textContent);
  // The school's colour, set here: the page's CSP forbids style attributes.
  if (/^#[0-9a-f]{6}$/i.test(W.accent || "")) document.body.style.setProperty("--accent", W.accent);
  input.placeholder = W.placeholder;
  model.title = W.model;
  const ARROW = '<svg viewBox="0 0 16 16"><path d="M8 2.5 3 7.5l1.1 1.1L7.2 5.5V13.5h1.6V5.5l3.1 3.1L13 7.5z"/></svg>';
  const SQUARE = '<svg viewBox="0 0 16 16"><rect x="4" y="4" width="8" height="8" rx="1.5"/></svg>';
  let busy = false;
  compact.textContent = W.compact; compact.title = W.compactHint;
  clear.textContent = W.clear; clear.title = W.clearHint;
  budget.title = W.budgetTitle;
  context.title = W.contextTitle;

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // The agent's Markdown: media/markdown.js (headings, lists, tables, quotes,
  // code), escaped first, tested on its own (test/markdown.test.ts).
  const { markdown, inline, toolOutput } = globalThis.bhMarkdown;

  const STATUS = { pending: "…", in_progress: "⟳", completed: "✓", failed: "✗" };

  // Paths of the working folder are said from it.
  let root = "";
  const short = (text) => root ? text.split(`${root}/`).join("") : text;

  function tool(e) {
    const diffs = e.diffs.map((d) =>
      `<details><summary>${esc(short(d.path))}</summary><pre class="diff">${diffLines(d.oldText, d.newText)}</pre></details>`).join("");
    // A call the sandbox stopped is no failure: the agent asks and tries again.
    const out = e.denied ? ` · ${esc(W.needsAccess)}` : e.output ? toolOutput(e.output, W.output) : "";
    // Said once: by the title or by its diff when they name it.
    const about = e.target && !e.title.includes(e.target) && !e.diffs.some((d) => d.path === e.target) ? ` <code class="about" title="${esc(e.target)}">${esc(short(e.target).split("\n")[0])}</code>` : "";
    return `<div class="tool ${e.denied ? "denied" : e.status}"><span class="st">${e.denied ? "…" : STATUS[e.status] || ""}</span> ${esc(e.title.replace(/^mcp__[a-z0-9]+__(\w+)$/i, (_, name) => name.replace(/_/g, " ")))}${about}${diffs}${out}</div>`;
  }

  function diffLines(oldText, newText) {
    const before = (oldText || "").split("\n");
    const after = newText.split("\n");
    // What differs, between the lines both begin and end with.
    let top = 0, end = 0;
    while (top < Math.min(before.length, after.length) && before[top] === after[top]) top++;
    while (end < Math.min(before.length, after.length) - top && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    const gone = before.slice(top, before.length - end).map((l) => `<span class="del">- ${esc(l)}</span>`);
    const added = after.slice(top, after.length - end).map((l) => `<span class="add">+ ${esc(l)}</span>`);
    return [...gone, ...added].join("\n") || esc(W.noChange);
  }

  // Only data:image URLs the extension built itself are ever drawn.
  const { people, face, picture, PENCIL, EYE } = globalThis.bhPeople;

  // Over a question: who asked, and when. Over what answers it: which model
  // (its vendor's mark), and when it had finished.
  // The vendors' marks, the same in JupyterLab (maqi-lab assets/avatars).
  const MARKS = [["deepseek", "DS", "#4d6bfe"], ["kimi", "K", "#16161f"], ["glm", "GLM", "#3b5bdb"], ["nemotron", "NV", "#76b900"], ["claude", "C", "#c4623f"], ["qwen", "Q", "#8a3ffc"], ["mistral", "M", "#d9480f"], ["gemini", "G", "#1a73e8"], ["gpt", "O", "#3f3f46"]];
  // An SVG: the page's CSP forbids style attributes, not a drawing's colours.
  function mark(label) {
    const [, letters, colour] = MARKS.find(([k]) => label.toLowerCase().includes(k)) || ["", label.slice(0, 1).toUpperCase() || "?", "#5f6b7a"];
    return `<svg class="model" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="${colour}"/><text x="32" y="33" fill="#fff" font-size="${[0, 32, 26, 19][letters.length]}" font-weight="700" text-anchor="middle" dominant-baseline="central">${esc(letters)}</text></svg>`;
  }
  function clock(at) {
    if (!at) return "";
    const d = new Date(at), today = d.toDateString() === new Date().toDateString();
    const say = d.toLocaleString(lang, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return `<time title="${esc(d.toLocaleString(lang, { dateStyle: "full", timeStyle: "medium" }))}">${esc(say)}</time>`;
  }
  const label = (id, s) => s.modelLabels[id] || id;
  // A backup, by its provider's id: "zai-org/GLM-5.3" reads GLM 5.3.
  const plainName = (id) => id.split("/").pop().replace(/[-_]+/g, " ");
  function asker(e, s) {
    const by = e.by || (s.reading ? s.reading.owner : s.me);
    return `<div class="head by">${by === s.me ? "" : `<span class="name">${esc(by)}</span>`}${clock(e.at)}<span class="face" title="${esc(by)}">${face({ avatar: (s.faces || {})[by] || "", name: by })}</span></div>`;
  }
  // Each entry, under its head: `enter` gives the new ones their arrival.
  // Thinking and a command's output are folded; what the person opens or
  // closes stays so: the log is drawn again at every chunk of an answer.
  const folds = new Map();
  function folded(html, key) {
    let k = 0;
    return html.replace(/<details( [^>]*)?>/g, (_, had = "") => {
      const id = `${key}.${k++}`, open = folds.has(id) ? folds.get(id) : / open$/.test(had);
      return `<details${had.replace(/ open$/, "")} data-fold="${id}"${open ? " open" : ""}>`;
    });
  }
  log.addEventListener("click", (e) => {
    const box = e.target.closest?.("summary")?.parentElement;
    if (box?.dataset.fold) folds.set(box.dataset.fold, !box.open);
  });
  function entries(list, s, enter = () => false, part = "") {
    let ask;
    return list.map((e, i) => {
      let head = "";
      if (e.kind === "user") { ask = e; head = asker(e, s); }
      else if (ask && ask.model && e.kind !== "notice") { const asked = label(ask.model, s), by = ask.served ? plainName(ask.served) : asked; head = `<div class="head">${mark(by)}<span class="name">${esc(by)}</span>${clock(ask.done)}${ask.served ? `<span class="served">${esc(W.servedInstead.replace("{model}", asked))}</span>` : ""}</div>`; ask = undefined; }
      return head + folded(entry(e, s.busy && i === list.length - 1), `${s.tab}/${part}${i}`).replace(/^<(\w+) class="/, (m, tag) => `<${tag}${part ? "" : ` data-e="${i}"`} class="${enter(i) ? "enter " : ""}`);
    }).join("");
  }
  // Thinking, in short: its last lines while it goes on, then its first one.
  // Read whole when opened.
  function thought(text, live) {
    const plain = text.replace(/[*_`#>]+/g, "").replace(/\n\s*\n/g, "\n").trim();
    const short = live ? `<span class="tail"><span>${esc(plain.slice(-600))}</span></span>` : `<span class="gist">${esc(plain.split("\n")[0].slice(0, 200))}</span>`;
    return `<details class="thought"><summary>${esc(W.thinking)} ${short}</summary>${markdown(text)}</details>`;
  }
  function entry(e, live) {
    switch (e.kind) {
      case "user": return `<div class="msg user">${(e.images || []).length ? `<div class="imgs">${e.images.map(picture).join("")}</div>` : ""}${inline(e.text)}</div>`;
      case "agent": return `<div class="msg agent">${markdown(e.text)}</div>`;
      case "thought": return thought(e.text, live);
      case "plan": return `<ol class="plan">${e.entries.map((p) => `<li class="${p.status}">${esc(p.content)}</li>`).join("")}</ol>`;
      case "notice": return `<div class="notice">${esc(e.text)}</div>`;
      case "tool": return tool(e);
      default: return "";
    }
  }

  // -- the meters ------------------------------------------------------------
  // As src/core/meter.ts money(): the school's currency, the panel's language.
  const lang = document.documentElement.lang === "fr" ? "fr-FR" : "en-US";
  const fmt = (v, cur, digits) => new Intl.NumberFormat(lang, { style: "currency", currency: cur || "USD",
    minimumFractionDigits: digits ?? (Number.isInteger(v) ? 0 : 2), maximumFractionDigits: 2 }).format(v);
  const money = (v, cur) => v > 0 && v < 0.01 ? `<${fmt(0.01, cur)}` : fmt(v, cur);
  const tokens = (n) => n < 1000 ? String(n) : `${Number((n < 1e6 ? n / 1000 : n / 1048576).toFixed(1))}${n < 1e6 ? "K" : "M"}`;
  const level = (s, b) => (b <= 0 || s >= b) ? "over" : s >= 0.8 * b ? "warn" : "ok";

  function meters(s) {
    budget.hidden = line.hidden = !s.credits;
    if (s.credits) {
      const pct = s.credits.budget > 0 ? Math.min(100, 100 * s.credits.spent / s.credits.budget) : 100;
      budget.dataset.level = line.dataset.level = level(s.credits.spent, s.credits.budget);
      line.querySelector(".fill").style.width = `${pct}%`;
      budget.querySelector(".txt").textContent = `${money(s.credits.spent, s.credits.currency)} / ${money(s.credits.budget, s.credits.currency)}`;
      const used = budget.querySelector(".ring .used");
      used.setAttribute("stroke-dasharray", `${(pct / 100 * 37.7).toFixed(1)} 37.7`);
      used.style.visibility = pct > 0 ? "" : "hidden";          // a round cap would show a dot at zero
    }
    const u = s.usage;
    context.querySelector(".txt").textContent = u ? `${tokens(u.used)} / ${tokens(u.size)}` : "";
    const ring = context.querySelector(".ring .used");
    const frac = u && u.size ? Math.min(1, u.used / u.size) : 0;
    ring.setAttribute("stroke-dasharray", `${(frac * 37.7).toFixed(1)} 37.7`);
    context.dataset.level = frac >= 0.75 ? "warn" : "ok";
    context.querySelector(".ring").toggleAttribute("hidden", !u);   // SVG has no .hidden property
    // Always clickable: during a turn the extension asks before stopping it.
    compact.disabled = clear.disabled = false;
    // Compact: the agent's own /compact when it has one, else the extension's
    // (a fresh session handed the condensed conversation).
    compact.hidden = !s.transcript.length;
  }

  // -- one menu: the school's models (with prices), then the student's agents --
  let priceCurrency = "USD";
  const price = (v) => fmt(v, priceCurrency, 2);
  function menu(s) {
    priceCurrency = s.currency || "USD";
    const school = s.models.map((m) => {
      const name = s.modelLabels[m] ? `${m} — ${s.modelLabels[m]}` : m;
      const p = s.modelPrices[m];
      const selected = !s.agentId && m === s.model ? "selected" : "";
      const eyes = (s.modelVision || []).includes(m) ? ` · ${W.seesImages}` : "";
      return `<option value="m:${esc(m)}" ${selected}>${esc((p ? `${name} · ${price(p.in)} / ${price(p.out)}` : name) + eyes)}</option>`;
    }).join("");
    const own = s.agents.filter((a) => a.id).map((a) =>
      `<option value="a:${esc(a.id)}" ${a.id === s.agentId ? "selected" : ""}>${esc(a.label)}</option>`).join("");
    const unit = priceCurrency === "EUR" ? "€" : "$";
    return (school ? `<optgroup label="${esc(W.schoolModels.replace("$", unit))}">${school}</optgroup>` : "")
      + (own ? `<optgroup label="${esc(W.yourAgents)}">${own}</optgroup>` : "");
  }

  // -- dictation: the panel may not use the microphone (VS Code's webview
  // frame does not allow it); the system's dictation types into the box -----
  const os = /Windows/.test(navigator.userAgent) ? "micWindows" : /Macintosh/.test(navigator.userAgent) ? "micMac" : "";
  mic.hidden = !os;
  mic.title = W.mic;
  mic.innerHTML = '<svg viewBox="0 0 16 16"><path d="M8 10a2.5 2.5 0 0 0 2.5-2.5v-4a2.5 2.5 0 0 0-5 0v4A2.5 2.5 0 0 0 8 10zm4-2.5a.75.75 0 0 0-1.5 0 2.5 2.5 0 0 1-5 0 .75.75 0 0 0-1.5 0 4 4 0 0 0 3.25 3.93V13H5.5v1.5h5V13H8.75v-1.57A4 4 0 0 0 12 7.5z"/></svg>';
  let hintTimer = 0;
  // The hint goes where the student looks: in the box, at its full width.
  mic.onclick = () => {
    input.focus();
    input.placeholder = W[os];
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { input.placeholder = W.placeholder; }, 8000);
  };

  // -- what the agent is doing: since when, its last sign of life, the tool
  // it runs, what the turn has cost so far. Redrawn every second while busy.
  let lastState = null;
  const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, "0")}`; };
  function drawActivity() {
    const el = log.querySelector(".writing .activity");
    const a = lastState && lastState.activity;
    if (!el || !a) return;
    const now = Date.now();
    const parts = [ago(now - a.since)];
    if (now - a.last > 15_000) parts.push(W.lastActivity.replace("{ago}", ago(now - a.last)));
    if (a.tool) parts.push(a.tool.length > 60 ? `${a.tool.slice(0, 60)}…` : a.tool);
    const c = lastState.credits;
    if (c && a.spentAtStart !== null && c.spent - a.spentAtStart >= 0.01)
      parts.push(W.thisTurn.replace("{cost}", money(c.spent - a.spentAtStart, c.currency)));
    el.textContent = " · " + parts.join(" · ");
  }
  setInterval(drawActivity, 1000);

  // A new tab is the view's own + (the panel's title bar), not a second one here.

  // -- the tabs: one per conversation, each running on its own. A dot marks a
  // tab whose agent works, a ! one that waits for the student's answer.
  let editing = 0;        // the tab being renamed: the strip is not redrawn under it

  strip.addEventListener("wheel", (ev) => { strip.scrollLeft += ev.deltaY; }, { passive: true });   // it has no scroll bar

  let drawn = "";
  function tabs(s) {
    strip.hidden = !s.signedIn;
    if (editing) return;
    const html = s.tabs.map((x) =>
      `<span class="tab${x.id === s.tab ? " on" : ""}${x.busy ? " busy" : ""}${x.asking ? " asking" : ""}" role="tab" tabindex="${x.id === s.tab ? 0 : -1}" aria-selected="${x.id === s.tab}" data-id="${x.id}">`
      + `<span class="name" title="${esc([x.title, x.name, W.renameHint].filter(Boolean).join(" — "))}">${esc(x.title || W.newTab)}</span>`
      + (x.id === s.tab && x.named ? `<button type="button" class="ren" tabindex="-1" title="${esc(W.renameTab)}" aria-label="${esc(W.renameTab)}">${PENCIL}</button>` : "")
      + `<button type="button" class="x" tabindex="-1" title="${esc(W.closeTab)}" aria-label="${esc(W.closeTab)}">×</button></span>`).join("") + unopened(s.shared || []);
    if (html === drawn) return;
    drawn = html;
    const focused = document.activeElement?.closest?.("#tabs .tab");
    strip.innerHTML = html;
    if (focused) strip.querySelector(".on")?.focus();
    strip.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // What colleagues share and is not open here: whose it is, with a dot.
  const WAITING = 2;
  function unopened(shared) {
    const one = shared.slice(0, shared.length > WAITING + 1 ? WAITING : WAITING + 1), rest = shared.length - one.length;
    const button = (attr, say, inside) => `<button type="button" class="from" ${attr} title="${esc(say)}" aria-label="${esc(say)}">${inside}</button>`;
    return !shared.length ? "" : `<span class="end">` + one.map((r) =>
      button(`data-shared="${esc(r.file)}"`, `${W.sharedTitle} · ${r.owner}\n${W.sharedChat}: ${r.name}`, face({ avatar: r.avatar, name: r.owner }))).join("")
      + (rest ? button("data-more", `${W.sharedTitle} (${shared.length})`, `<b>+${rest}</b>`) : "") + `</span>`;
  }

  const named = (id) => lastState?.tabs.find((x) => x.id === id)?.named;   // not a colleague's, only read
  strip.onclick = (ev) => {
    const el = ev.target.closest(".tab"), b = ev.target.closest("button"), id = Number(el?.dataset.id);
    if (b?.dataset.shared) vscode.postMessage({ type: "openShared", file: b.dataset.shared });
    else if (b?.matches("[data-more]")) vscode.postMessage({ type: "pickShared" });
    else if (b?.matches(".x")) vscode.postMessage({ type: "closeTab", id });
    else if (b?.matches(".ren")) renameTab(el, id);
    else if (el && id !== lastState?.tab && !editing) vscode.postMessage({ type: "tab", id });
  };
  strip.ondblclick = (ev) => { const el = ev.target.closest(".name")?.closest(".tab"); if (el && named(Number(el.dataset.id))) renameTab(el, Number(el.dataset.id)); };
  strip.onkeydown = (ev) => {
    if (!ev.target.matches(".tab")) return;
    const all = lastState.tabs.map((x) => x.id), id = Number(ev.target.dataset.id), at = all.indexOf(id);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[ev.key];
    if (to !== undefined) { if (all[to] !== undefined && to !== at) vscode.postMessage({ type: "tab", id: all[to] }); }
    else if (ev.key === "Delete") vscode.postMessage({ type: "closeTab", id });
    else if (ev.key === "F2" && named(id)) renameTab(ev.target, id);
    else return;
    ev.preventDefault();
  };

  // Renamed in place: Enter keeps the name, Escape or an empty name drops it.
  function renameTab(el, id) {
    const name = el.querySelector(".name");
    const box = document.createElement("input");
    box.className = "rename";
    box.value = name.textContent === W.newTab ? "" : name.textContent;
    editing = id;
    name.replaceWith(box);
    box.focus();
    box.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      editing = 0;
      drawn = "";
      if (keep && box.value.trim()) vscode.postMessage({ type: "rename", id, title: box.value.trim() });
      if (lastState) tabs(lastState);
    };
    box.onkeydown = (ev) => { if (ev.key === "Enter") finish(true); if (ev.key === "Escape") finish(false); };
    box.onblur = () => finish(true);
  }

  // The recent conversations an empty tab presents: title, when, how many questions.
  const when = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  function recentList(list) {
    if (!list.length) return "";
    return `<div class="recent"><h3>${esc(W.recentTitle)}</h3>` + list.map((r) =>
      `<button type="button" data-file="${esc(r.file)}"><span class="t">${esc(r.title || "…")}</span>`
      + `<span class="m">${esc(when.format(new Date(r.updated)))} · ${esc(W.questionsCount.replace("{n}", r.questions))}${r.folder ? ` · ${esc(r.folder)}` : ""}</span></button>`).join("") + `</div>`;
  }

  // -- the conversation --------------------------------------------------------
  let shown = 0;          // entries already drawn: only new ones fade in
  let foundIn = 0;        // how long the chat was when a message was found
  let shownTab = 0;       // another tab shown: its entries do not fade in

  // This chat's row: where it works (and what its assistant may do, when not
  // the default), its dashboard, an app that runs; then who is in it.
  const ICON = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
  const FOLDER = ICON("M1.5 3h4l1.5 1.5h7.5v8.5h-13z"), BOARD = ICON("M2 2.5h5v6H2zM9 2.5h5v3.5H9zM9 8h5v5.5H9zM2 10.5h5v3H2z");
  const SHIELD = ICON("M8 1.8 13 3.6v4c0 3-2 5.3-5 6.6-3-1.3-5-3.6-5-6.6v-4z");
  const row = $("folder");
  let rowDrawn = "";
  function chatRow(s) {
    row.hidden = !s.signedIn;
    const now = JSON.stringify([s.signedIn, s.folder, s.python, s.permissions, s.reading, s.theirs, s.running, s.hasDashboard, s.canShareChat, s.sharedWith]);
    if (row.hidden || now === rowDrawn) return;
    rowDrawn = now;
    const chosen = Boolean(s.folder?.name), p = s.permissions;
    const live = s.running || [];
    const pill = (attr, title, inside, cls = "") => `<button type="button" class="pill2 ${cls}" ${attr} title="${esc(title)}">${inside}</button>`;
    const strict = !p ? "" : p.inside === "ask" ? W.permShortAsk : p.inside === "read" ? W.permShortRead : "";
    const allowed = !p ? "" : `${W.permInside}: ${{ free: W.permFree, ask: W.permAsk, read: W.permRead }[p.inside]}\n${W.permOutside}: ${p.outside === "ask" ? W.permAskOut : W.permRefuse}${p.grants.length ? `\n${W.permAlways}: ${p.grants.length}` : ""}${!s.theirs && s.sharedWith?.some((x) => x.writes) ? `\n${W.permOthers}` : ""}`;
    const place = s.reading ? `<span class="only">${EYE}${esc(W.readOnly)}</span>`
      : s.folder?.fixed ? `<span class="only" title="${esc(chosen ? `${W.folderFixed}\n${s.folder.path}` : W.folderNoneHint)}">${SHIELD}${esc(chosen ? s.folder.name : W.folderNone)}</span>`
      : !chosen ? pill('id="choose"', W.folderTitle, `${FOLDER}<span>${esc(W.folderChoose)}</span>`, "go")
      : pill('id="wd" aria-expanded="false" aria-controls="permissions"', [W.folderTitle, s.folder.path, s.python && `${W.python}: ${s.python}`, allowed].filter(Boolean).join("\n"),
        `${FOLDER}<span>${esc(s.folder.name)}</span>` + (strict || p?.outside === "refuse" || p?.grants.length ? `<em>${SHIELD}${strict ? `<span class="w">${esc(strict)}</span>` : ""}</em>` : ""));
    const board = s.hasDashboard ? pill('id="owndash"', W.dashboardTheirHint, `${BOARD}<span class="w">${esc(W.dashboardOwn)}</span>`)
      : (chosen || s.folder?.fixed) && !s.reading ? pill('id="owndash"', W.dashboardOwnHint, `${BOARD}<span class="w">+ ${esc(W.dashboardOwn)}</span>`, "none") : "";
    const runs = live.map((d, i) => `<span class="run ${d.state}"><button type="button" data-i="${i}" ${d.state === "starting" ? "disabled" : ""} title="${esc(`${W.dashboardOpen}\n${d.file}`)}"><i aria-hidden="true">${d.state === "running" ? "●" : "…"}</i> ${esc(d.name)}</button>`
      + `<button type="button" class="stop" data-stop="${i}" title="${esc(W.dashboardStop)}" aria-label="${esc(`${W.dashboardStop} ${d.name}`)}">■</button></span>`).join("");
    row.innerHTML = `<span class="what">${place}${board}${runs}</span>`
      + people({ people: s.sharedWith, add: s.canShareChat && !s.reading ? W.shareChat : "", hint: s.theirs ? W.joinedInHint : W.shareWithHint, fixed: s.theirs });
    const on = (q, f) => row.querySelectorAll(q).forEach((b) => b.onclick = () => f(b));
    on("#choose", () => vscode.postMessage({ type: "folder" }));
    on("#wd", () => { permOpen = !permOpen; permissions(lastState); });
    on("#owndash", () => vscode.postMessage({ type: "ownDashboard" }));
    on("[data-i]", (b) => vscode.postMessage({ type: "dashboard", file: live[Number(b.dataset.i)].file }));
    on("[data-stop]", (b) => vscode.postMessage({ type: "dashboard", file: live[Number(b.dataset.stop)].file, stop: true }));
    on(".people button", () => vscode.postMessage({ type: "share" }));
  }

  // What its edits changed: a file opens its diff, Undo puts them all back.
  const changesRow = $("changes");
  function changes(s) {
    const c = s.changes || { files: [] };
    changesRow.hidden = !(s.signedIn && c.files.length);
    if (changesRow.hidden) return;
    changesRow.innerHTML = `<span class="lbl">${esc(W.changedTitle)}</span>` + c.files.map((f, i) =>
      `<button type="button" data-i="${i}" title="${esc(`${W.changedOpen}\n${f.path}`)}">${esc(f.name)}</button>`).join("")
      + `<button type="button" id="undo" ${s.busy ? "disabled" : ""} title="${esc([c.undone ? W.redoHint : W.undoHint, c.commands ? W.undoCommands : ""].filter(Boolean).join("\n"))}">${c.undone ? "↷" : "↶"} ${esc(c.undone ? W.redo : W.undo)}</button>`
      + (c.commands ? `<span class="note">${esc(W.undoCommands)}</span>` : "");
    changesRow.querySelectorAll("[data-i]").forEach((b) => b.onclick = () => vscode.postMessage({ type: "diff", i: Number(b.dataset.i) }));
    $("undo").onclick = () => vscode.postMessage({ type: "undo" });
  }

  // The folder's box: change it, and what the assistant may do there.
  // Redrawn only when they change, so a choice keeps the keyboard's place.
  const permBox = $("permissions");
  let permOpen = false, permShown = "";
  const radio = (name, now, choices) => choices.map(([v, label]) =>
    `<label><input type="radio" name="${name}" value="${v}" ${v === now ? "checked" : ""}> ${esc(label)}</label>`).join("");
  function permissions(s) {
    const p = s.permissions, b = $("wd");
    permBox.hidden = !(permOpen && b && p);
    b?.setAttribute("aria-expanded", String(!permBox.hidden));
    const now = JSON.stringify([p, s.folder]);
    if (permBox.hidden || now === permShown) return;
    permShown = now;
    permBox.innerHTML = `<div class="place" title="${esc(s.folder.path)}"><span>${esc(s.folder.path)}</span><button type="button" id="move">${esc(W.folderMove)}</button></div>`
      + `<fieldset><legend>${esc(W.permInside)}</legend>${radio("inside", p.inside, [["free", W.permFree], ["ask", W.permAsk], ["read", W.permRead]])}</fieldset>`
      + `<fieldset><legend>${esc(W.permOutside)}</legend>${radio("outside", p.outside, [["ask", W.permAskOut], ["refuse", W.permRefuse]])}</fieldset>`
      + `<fieldset><legend>${esc(W.permAlways)}</legend>`
      + (p.grants.map((g, i) => `<div class="grant" title="${esc(g.of)}"><span>${esc(g.name)}</span><button type="button" data-drop="${i}" title="${esc(W.permDrop)}" aria-label="${esc(`${W.permDrop} ${g.name}`)}">×</button></div>`).join("")
        || `<div class="grant">${esc(W.permNone)}</div>`)
      + `<button type="button" id="permadd">+ ${esc(W.permAdd)}</button></fieldset><p>${esc(W.permFixed)}</p>`;
    permBox.querySelectorAll("input").forEach((x) => x.onchange = () => vscode.postMessage({ type: "permissions", [x.name]: x.value }));
    permBox.querySelectorAll("[data-drop]").forEach((x) => x.onclick = () => vscode.postMessage({ type: "permissions", drop: Number(x.dataset.drop) }));
    $("move").onclick = () => vscode.postMessage({ type: "folder" });
    $("permadd").onclick = () => vscode.postMessage({ type: "permissions", add: true });
  }

  function render(s) {
    root = s.folder ? s.folder.path : "";
    tabs(s);
    chatRow(s);
    permissions(s);
    changes(s);
    if (!s.signedIn) {
      // Signed in by the machine (MaQI's key file): nothing to click here.
      log.innerHTML = s.interactive === false ? `<div class="welcome"><p>${esc(W.platformOnly)}</p></div>`
        : `<div class="welcome"><p>${esc(W.signInPrompt)}</p><button id="signin">${esc(W.signIn)}</button>`
          + (s.canPasteCode ? `<p class="or"><button type="button" id="signincode" class="link">${esc(W.pasteCode)}</button></p>` : "") + `</div>`;
      if (s.interactive !== false) $("signin").onclick = () => vscode.postMessage({ type: "signIn" });
      if ($("signincode")) $("signincode").onclick = () => vscode.postMessage({ type: "signInCode" });
      form.hidden = true;
      $("meters").hidden = true;
      return;
    }
    form.hidden = $("meters").hidden = Boolean(s.reading);
    const atBottom = low();
    const switched = s.tab !== shownTab;
    if (switched) { shownTab = s.tab; shown = s.transcript.length; }
    if (s.transcript.length < shown) { shown = 0; for (const id of folds.keys()) if (id.startsWith(`${s.tab}/`)) folds.delete(id); }
    log.innerHTML = s.transcript.length
      ? entries(s.transcript, s, (i) => i >= shown)
      : `<div class="welcome"><h2>${esc(W.title)}</h2><p>${esc(W.emptyChat)}</p><div class="suggest">`
        + ["suggestGraphs", "suggestExplain", "suggestBuild", "suggestFaster"].map((k) => `<button type="button">${esc(W[k])}</button>`).join("")
        + `</div>${s.jupyter ? `<button type="button" class="bring">${esc(W.bringJupyter.replace("{n}", s.jupyter))}</button>` : ""}${recentList(s.recent || [])}</div>`;
    shown = s.transcript.length;
    const writer = s.agentId ? s.agent : label(s.model, s);
    if (s.starting) log.innerHTML += `<div class="notice">${esc(W.startingAgent)}</div>`;
    else if (s.pending) log.innerHTML += `<div class="pending"><p>${esc(W.pendingHint)}</p><button type="button" id="runpending">▶ ${esc(W.runPending)}</button></div>`;
    else if (s.busy) log.innerHTML += `<div class="writing"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>`
      + `<span class="name">${esc(writer)}</span> <span class="verb">${esc(W.thinkingVerb)}</span><span class="activity"></span></div>`;
    else if (s.asked) log.innerHTML += `${entries(s.asked.entries, s, undefined, "asked")}<div class="writing"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>`
      + `<span class="name">${esc(s.asked.by)}</span> <span class="verb">${esc(W.isAsking)}</span></div>`;
    if (s.reading) log.innerHTML += `<div class="pending"><p>${esc((s.reading.ended ? W.readingEnded : s.reading.mayWrite ? W.readingMayWrite : W.readingOf).replace("{owner}", s.reading.owner))}</p>`
      + (s.reading.ended ? "" : (s.reading.mayWrite ? `<button type="button" id="join">${esc(W.join)}</button> ` : "") + `<button type="button" id="readcopy"${s.reading.mayWrite ? ` class="second"` : ""}>${esc(W.readingCopy)}</button><p class="after">${esc(W.readingHint)}</p>`) + `</div>`;
    // Asked meanwhile: each goes when its turn comes.
    log.innerHTML += (s.theirWaiting || []).concat(s.waiting || []).map((w) => `${asker(w, s)}<div class="msg user waits"><span>${esc(w.text)}</span>${w.images ? `<i>${esc(W.waitingImages.replace("{n}", w.images))}</i>` : ""}${s.busy && w.id ? `<button type="button" data-hurry="${w.id}" title="${esc(W.waitingHurry)}" aria-label="${esc(W.waitingHurry)}">${ARROW}</button>` : ""}${w.id ? `<button type="button" data-drop="${w.id}" title="${esc(W.waitingDrop)}" aria-label="${esc(W.waitingDrop)}">×</button>` : ""}</div>`).join("")
      + (s.held && (s.waiting || []).length ? `<button type="button" class="link sendnow" id="sendnow">${esc(W.waitingSend)}</button>` : "");
    // Wired last: every `innerHTML +=` above draws the whole log again.
    log.querySelector(".bring")?.addEventListener("click", () => vscode.postMessage({ type: "bringJupyter" }));
    log.querySelectorAll(".suggest button").forEach((b) => b.onclick = () => { input.value = b.textContent; grow(); input.focus(); });
    log.querySelectorAll(".recent button").forEach((b) => b.onclick = () => vscode.postMessage({ type: "openConversation", file: b.dataset.file }));
    log.querySelectorAll("[data-drop]").forEach((b) => b.onclick = () => vscode.postMessage({ type: "dropWaiting", id: Number(b.dataset.drop) }));
    log.querySelectorAll("[data-hurry]").forEach((b) => b.onclick = () => vscode.postMessage({ type: "sendWaiting", id: Number(b.dataset.hurry) }));
    if ($("sendnow")) $("sendnow").onclick = () => vscode.postMessage({ type: "sendWaiting" });
    if ($("join")) $("join").onclick = () => vscode.postMessage({ type: "joinShared" });
    if ($("readcopy")) $("readcopy").onclick = () => vscode.postMessage({ type: "continueShared" });
    if ($("runpending")) $("runpending").onclick = () => vscode.postMessage({ type: "runPending" });
    lastState = s;
    drawActivity();
    drawAsks(s.asks || []);
    if (s.transcript.length !== foundIn) { foundIn = s.transcript.length; if (!switched) found = undefined; }
    showFound(false);
    if (atBottom || (s.asks || []).length || switched) log.scrollTop = log.scrollHeight;
    showDown();
    busy = s.busy;
    drawLater();
    go.classList.toggle("stop", busy);
    go.innerHTML = busy ? SQUARE : ARROW;
    go.title = busy ? W.stop : s.asked ? W.waitTurn.replace("{who}", s.asked.by) : W.send;
    go.setAttribute("aria-label", go.title);
    linkFiles();
    model.innerHTML = menu(s);
    drawPicker();
    model.title = s.agentId ? s.agent : W.model;
    meters(s);
  }

  // A path the agent writes as code opens in the editor (src/core/fileLinks.ts
  // parseFileRef holds the same pattern, tested there).
  const REF = /^(\/?[\w.@+-]+(?:\/[\w.@+-]+)*\.[A-Za-z0-9]{1,8})(?::(\d{1,7})(?:-(\d{1,7}))?)?$/;
  function linkFiles() {
    log.querySelectorAll(".msg.agent :not(pre) > code").forEach((c) => {
      const m = REF.exec(c.textContent.trim());
      if (!m || m[1].includes("..")) return;
      c.classList.add("ref");
      c.title = W.openInEditor;
      c.onclick = () => vscode.postMessage({ type: "openFile", path: m[1], ...(m[2] ? { line: +m[2] } : {}), ...(m[3] ? { endLine: +m[3] } : {}) });
    });
  }

  // Permission prompts waiting for the student: part of the shown tab's
  // state, drawn again after every render - a prompt that vanished left the
  // agent waiting forever (owner, 2026-11-10: "why is that freeze?" -
  // Claude Code asking to run `ls`).
  // A message found by search: brought into view, its words marked for as long
  // as this chat is shown and nothing more is asked in it.
  let found;
  function showFound(go) {
    globalThis.CSS?.highlights?.delete("found");
    if (found && found.tab !== lastState?.tab) found = undefined;
    const el = found && log.querySelector(`[data-e="${found.at}"]`);
    if (!el) return;
    el.classList.add("found");
    const ranges = [], plain = (t) => t.replace(/[^\x00-\x7f]/g, (c) => c.normalize("NFD")[0].toLowerCase()[0]).toLowerCase();
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const text = plain(nodes.currentNode.data);
      for (const w of found.words) for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + w.length)) { const r = new Range(); r.setStart(nodes.currentNode, i); r.setEnd(nodes.currentNode, i + w.length); ranges.push(r); }
    }
    if (globalThis.CSS?.highlights && ranges.length) CSS.highlights.set("found", new Highlight(...ranges));
    if (!go) return;
    // At its first word when the message is longer than the panel.
    const top = (ranges[0] || el).getBoundingClientRect().top - log.getBoundingClientRect().top;
    log.scrollTop += top - log.clientHeight / 3;
    showDown();
  }

  function drawAsks(asks) {
    for (const p of asks) {
      const box = document.createElement("div");
      box.className = "ask";
      box.innerHTML = `${p.changes ? "" : `<p>${esc(p.title)}</p>`}${p.code ? `<pre>${esc(p.code)}</pre>` : ""}${(p.changes || []).map(proposal).join("")}${p.why ? `<p class="why">${esc(p.why)}</p>` : ""}` + p.options.map((o) =>
        `<button data-id="${esc(o.id)}" class="${o.kind.startsWith("allow") ? "allow" : "reject"}">${esc(o.name)}</button>`).join("");
      box.querySelectorAll(".see").forEach((b) => b.onclick = () => vscode.postMessage({ type: "preview", id: p.id, i: Number(b.dataset.see) }));
      box.querySelectorAll(".proposal pre").forEach((e, i) => e.onscroll = () => readTo.set(`${p.id}/${i}`, e.scrollTop));
      box.querySelectorAll("button[data-id]").forEach((b) => b.onclick = () => {
        vscode.postMessage({ type: "permission", id: p.id, optionId: b.dataset.id });
        box.remove();
      });
      log.appendChild(box);
      box.querySelectorAll(".proposal pre").forEach((e, i) => { e.scrollTop = readTo.get(`${p.id}/${i}`) || 0; });
    }
  }

  // How far a proposed change was read: kept when the panel draws again.
  const readTo = new Map();
  // One file of an edit in question: its lines, with the numbers they have now.
  function proposal(c, i) {
    const rows = c.hunks.map((h) => {
      let n = h.line;
      const lines = h.rows.map((r) => `<span class="row ${{ "+": "add", "-": "del" }[r.sign] || ""}"><i>${!c.whole || r.sign === "+" ? "" : n++}</i>${r.sign} ${esc(r.text)}</span>`);
      return lines.join("");
    }).join('<span class="row gap">⋯</span>');
    const more = c.more ? `<span class="row gap">${esc(W.moreRows.replace("{n}", c.more))}</span>` : "";
    // JupyterLab has no side-by-side editor: a link only to what was cut here.
    const plain = document.querySelector("header.lab") && !c.more;
    return `<div class="proposal"><p>${plain ? `<b title="${esc(c.path)}">${esc(short(c.path))}</b>` : `<button type="button" class="see" data-see="${i}" title="${esc(`${c.path}\n${W.seeInEditor}`)}">${esc(short(c.path))}</button>`}${c.isNew ? ` · ${esc(W.newFile)}` : ""} ${c.added ? `<span class="add">+${c.added}</span> ` : ""}${c.removed ? `<span class="del">−${c.removed}</span>` : ""}</p>`
      + `<pre class="diff" tabindex="0">${rows || esc(W.noChange)}${more}</pre></div>`;
  }

  // -- pasted pictures ---------------------------------------------------------
  const MAX_IMAGES = 4, MAX_BYTES = 5 * 1024 * 1024;
  let pasted = [];
  function keep() { vscode.setState?.({ text: input.value, images: pasted }); }

  function drawThumbs() {
    keep();
    thumbs.hidden = !pasted.length;
    thumbs.innerHTML = pasted.map((p, i) =>
      `<span class="thumb">${picture(`data:${p.mimeType};base64,${p.data}`)}<button type="button" data-i="${i}" title="${esc(W.removeImage)}">×</button></span>`).join("");
    thumbs.querySelectorAll("button").forEach((b) => b.onclick = () => { pasted.splice(Number(b.dataset.i), 1); drawThumbs(); });
  }

  input.addEventListener("paste", (ev) => {
    const files = [...(ev.clipboardData?.items || [])].filter((i) => i.kind === "file" && /^image\/(png|jpeg|gif|webp)$/.test(i.type));
    if (!files.length) return;
    ev.preventDefault();
    for (const item of files) {
      const f = item.getAsFile();
      if (!f || f.size > MAX_BYTES || pasted.length >= MAX_IMAGES) continue;
      const r = new FileReader();
      r.onload = () => {
        const [, mimeType, data] = String(r.result).match(/^data:([^;]+);base64,(.*)$/) || [];
        if (mimeType && pasted.length < MAX_IMAGES) { pasted.push({ mimeType, data }); drawThumbs(); }
      };
      r.readAsDataURL(f);
    }
  });

  window.addEventListener("message", (ev) => {
    if (ev.data.type === "state") render(ev.data);
    // From the editor (Ask MaQI): a file or selection, added to what is typed.
    if (ev.data.type === "find") { found = ev.data; showFound(true); return; }
    if (ev.data.type === "insert") {
      if (!input.value.split("\n").includes(ev.data.text)) input.value = (input.value && !/\s$/.test(input.value) ? input.value + "\n" : input.value) + ev.data.text;
      grow();
      input.focus();
    }
  });
  // The text box grows with what is typed, up to its max-height.
  // While an answer is written the round button stops it: this one sends after.
  const later = $("later");
  later.innerHTML = ARROW;
  later.title = W.sendLater;
  later.setAttribute("aria-label", W.sendLater);
  function drawLater() { later.hidden = !busy || !input.value.trim(); }
  // Back to the last message, offered only when it is out of sight.
  function low() { return log.scrollHeight - log.scrollTop - log.clientHeight < 40; }
  function showDown() { $("down").hidden = low(); }
  $("down").innerHTML = ARROW;
  $("down").onclick = () => log.scrollTo({ top: log.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  log.addEventListener("scroll", showDown, { passive: true });
  new ResizeObserver(showDown).observe(log);
  function grow() { keep(); drawLater(); input.style.height = "auto"; input.style.height = `${input.scrollHeight}px`; }
  input.addEventListener("input", grow);
  const written = vscode.getState?.();
  if (written) { input.value = written.text || ""; pasted = written.images || []; grow(); drawThumbs(); }
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!input.value.trim()) return;
    vscode.postMessage({ type: "send", text: input.value, images: pasted });
    input.value = "";
    grow();
    pasted = [];
    drawThumbs();
  });
  // Up and down: this person's earlier messages in this chat, then back to
  // what was being written. In a text of several lines they move the cursor.
  let past;      // { tab, at, text, draft } while one is shown
  function recall(step) {
    const s = lastState, mine = (s?.transcript || []).filter((e) => e.kind === "user" && (!e.by || e.by === s.me) && e.text.trim()).map((e) => e.text);
    if (past && (past.tab !== s?.tab || past.text !== input.value)) past = undefined;      // changed: a message being written
    const oneLine = input.scrollHeight < 2.5 * parseFloat(getComputedStyle(input).lineHeight || 20) && !input.value.includes("\n");
    if (!past && (step > 0 || !(oneLine || input.selectionEnd === 0))) return false;
    const from = past ? past.at : mine.length, draft = past ? past.draft : input.value;
    let at = from + step;
    while (at >= 0 && at < mine.length && mine[at] === input.value) at += step;            // the same asked twice
    if (at < 0) return Boolean(past);
    input.value = at >= mine.length ? draft : mine[at];
    past = at >= mine.length ? undefined : { tab: s.tab, at, text: input.value, draft };
    grow();
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  }
  input.addEventListener("keydown", (ev) => {
    if ((ev.key === "ArrowUp" || ev.key === "ArrowDown") && !(ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) && recall(ev.key === "ArrowUp" ? -1 : 1)) return ev.preventDefault();
    if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit(); }
  });
  // One round button: send, or stop while the agent works.
  go.addEventListener("click", (ev) => { if (busy) { ev.preventDefault(); vscode.postMessage({ type: "cancel" }); } });
  // The menu drawn here, each model under its mark: a browser's own menu shows
  // text only. The <select> stays the one that knows the choice.
  const picker = document.createElement("button"), choices = document.createElement("div");
  picker.type = "button"; picker.className = "pill picker"; picker.setAttribute("aria-haspopup", "listbox");
  choices.id = "choices"; choices.hidden = true; choices.setAttribute("role", "listbox");
  model.hidden = true; model.after(picker); form.append(choices);
  function drawPicker() {
    const on = model.selectedOptions[0], text = on ? on.textContent : "";
    picker.hidden = !on; picker.title = model.title; picker.disabled = model.disabled;
    picker.innerHTML = `${mark(text)}<span>${esc(text)}</span>`;
    picker.setAttribute("aria-label", `${W.model}: ${text}`);
    if (choices.hidden) return;
    const at = [...choices.querySelectorAll("button")].indexOf(document.activeElement);
    drawChoices(); if (at >= 0) choices.querySelectorAll("button")[at]?.focus();
  }
  function drawChoices() {
    choices.innerHTML = [...model.children].map((g) => `<div class="part">${esc(g.label)}</div>` + [...g.children].map((o) =>
      `<button type="button" role="option" aria-selected="${o.selected}" data-value="${esc(o.value)}">${mark(o.textContent)}<span>${esc(o.textContent)}</span></button>`).join("")).join("");
  }
  const openChoices = (open) => {
    choices.hidden = !open; picker.setAttribute("aria-expanded", String(open));
    if (open) { drawChoices(); (choices.querySelector("[aria-selected=true]") || choices.querySelector("button"))?.focus(); }
  };
  picker.onclick = (ev) => { ev.stopPropagation(); openChoices(choices.hidden); };
  choices.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    openChoices(false); picker.focus();
    if (b.dataset.value !== model.value) { model.value = b.dataset.value; model.onchange(); drawPicker(); }
  };
  choices.onkeydown = (ev) => {
    const all = [...choices.querySelectorAll("button")], step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (step) { ev.preventDefault(); all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus(); }
    if (ev.key === "Escape") { openChoices(false); picker.focus(); }
  };
  document.addEventListener("click", (ev) => { if (!choices.contains(ev.target)) openChoices(false); });
  model.onchange = () => {
    const [kind, id] = [model.value.slice(0, 1), model.value.slice(2)];
    vscode.postMessage(kind === "a" ? { type: "choose", agent: id } : { type: "choose", agent: "", model: id });
  };
  compact.onclick = () => vscode.postMessage({ type: "compact" });
  clear.onclick = () => vscode.postMessage({ type: "clear" });
  vscode.postMessage({ type: "ready" });
})();
