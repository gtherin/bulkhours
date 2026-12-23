// On a dashboard's page, top right: reload it, and who it is shared with (media/people.js).
// Runs before the page's own scripts and keeps the way to VS Code to itself;
// only a real click asks to share, and VS Code confirms before anything goes.
(() => {
  const vscode = acquireVsCodeApi(), host = document.createElement("div"), root = host.attachShadow({ mode: "closed" });
  const bar = document.createElement("div"), style = document.createElement("style");
  bar.className = "bar"; style.textContent = PEOPLE_CSS + `
    :host { all: initial; position: fixed; top: 8px; right: 14px; z-index: 2147483647; font: 13px var(--vscode-font-family, sans-serif);
      --accent: ${PEOPLE_ACCENT}; --muted: var(--vscode-descriptionForeground); --surface: var(--vscode-editorWidget-background); --behind: var(--surface); }
    .bar { display: flex; align-items: center; gap: 4px; padding: 4px 6px; border-radius: 999px; background: var(--surface); box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
    .reload { width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; }
    .reload:hover { color: var(--accent); }
    .reload svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    @media print { :host { display: none; } }`;
  const reload = document.createElement("button"), who = document.createElement("span");
  reload.type = "button"; reload.className = "reload"; reload.title = PEOPLE_RELOAD; reload.setAttribute("aria-label", PEOPLE_RELOAD);
  reload.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11.5 4.2L13.2 5.8M13.2 2.6V5.8H10"/></svg>`;
  bar.append(reload, who);
  root.append(style, bar);
  document.documentElement.append(host);
  const draw = (s) => { who.hidden = !s.add && !s.people.length; who.innerHTML = globalThis.bhPeople.people(s); };
  bar.addEventListener("click", (ev) => { if (ev.isTrusted && ev.target.closest("button")) vscode.postMessage({ type: reload.contains(ev.target) ? "reload" : "share" }); });
  addEventListener("message", (ev) => { if (ev.data?.type === "people") draw(ev.data.state); });
  draw(PEOPLE_STATE);
})();
