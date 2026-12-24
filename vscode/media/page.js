// On a dashboard's page, top right: reload it, and who it is shared with (media/people.js).
// Runs before the page's own scripts and keeps the way to VS Code to itself;
// only a real click asks to share, and VS Code confirms before anything goes.
(() => {
  const vscode = acquireVsCodeApi(), host = document.createElement("div"), root = host.attachShadow({ mode: "closed" });
  const bar = document.createElement("div"), style = document.createElement("style");
  bar.className = "bar"; style.textContent = PEOPLE_CSS + `
    :host { all: initial; position: fixed; top: 8px; right: 14px; z-index: 2147483647; font: 13px var(--vscode-font-family, sans-serif);
      --accent: ${PEOPLE_ACCENT}; --muted: var(--vscode-descriptionForeground); --surface: var(--vscode-editorWidget-background); --behind: var(--surface); }
    .bar { box-sizing: border-box; max-width: calc(100vw - 28px); display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 999px; background: var(--surface); box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
    .reload { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; }
    .reload:hover { color: var(--accent); }
    .reload[hidden], .version[hidden], .use[hidden] { display: none; }
    .reload:disabled { opacity: .3; cursor: default; color: var(--muted); }
    .version { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 340px; min-width: 0; }
    .bar > :not(.version) { flex: none; }
    .old { outline: 1px solid var(--accent); } .old .version { color: var(--vscode-foreground); }
    .use { font: inherit; font-size: 12px; white-space: nowrap; padding: 3px 9px; border: 0; border-radius: 999px; cursor: pointer; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .reload svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    @media print { :host { display: none; } }`;
  const reload = document.createElement("button"), who = document.createElement("span");
  reload.type = "button"; reload.className = "reload"; reload.title = PEOPLE_RELOAD; reload.setAttribute("aria-label", PEOPLE_RELOAD);
  reload.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11.5 4.2L13.2 5.8M13.2 2.6V5.8H10"/></svg>`;
  const button = (type, path) => { const b = document.createElement("button"); b.type = "button"; b.className = path ? "reload" : "use"; b.dataset.do = type;
    if (path) b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`; return b; };
  const older = button("older", "M10 3L5 8l5 5"), newer = button("newer", "M6 3l5 5-5 5"), use = button("use"), version = document.createElement("span");
  version.className = "version";
  bar.append(older, version, newer, use, reload, who);
  root.append(style, bar);
  document.documentElement.append(host);
  const draw = (s) => { who.hidden = !s.add && !s.people.length; who.innerHTML = globalThis.bhPeople.people(s);
    const v = s.versions; older.hidden = newer.hidden = version.hidden = !v; use.hidden = !v?.use; bar.classList.toggle("old", Boolean(v && !v.last));
    if (!v) return;
    version.textContent = v.last ? v.text : `${v.text} · ${v.about}`; version.title = v.about; use.textContent = v.use; older.disabled = v.first; newer.disabled = v.last;
    for (const [b, text] of [[older, v.older], [newer, v.newer]]) { b.title = text; b.setAttribute("aria-label", text); } };
  bar.addEventListener("click", (ev) => { const b = ev.isTrusted && ev.target.closest("button"); if (b) vscode.postMessage({ type: b === reload ? "reload" : b.dataset.do ?? "share" }); });
  addEventListener("message", (ev) => { if (ev.data?.type === "people") draw(ev.data.state); });
  draw(PEOPLE_STATE);
})();
