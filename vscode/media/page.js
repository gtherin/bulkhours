// On a dashboard's page, top right: who it is shared with (media/people.js).
// Runs before the page's own scripts and keeps the way to VS Code to itself;
// only a real click asks to share, and VS Code confirms before anything goes.
(() => {
  const vscode = acquireVsCodeApi(), host = document.createElement("div"), root = host.attachShadow({ mode: "closed" });
  const bar = document.createElement("div"), style = document.createElement("style");
  bar.className = "bar"; style.textContent = PEOPLE_CSS + `
    :host { all: initial; position: fixed; top: 8px; right: 14px; z-index: 2147483647; font: 13px var(--vscode-font-family, sans-serif);
      --accent: ${PEOPLE_ACCENT}; --muted: var(--vscode-descriptionForeground); --surface: var(--vscode-editorWidget-background); --behind: var(--surface); }
    .bar { padding: 4px 6px; border-radius: 999px; background: var(--surface); box-shadow: 0 1px 4px rgb(0 0 0 / .3); }
    .bar[hidden] { display: none; }
    @media print { :host { display: none; } }`;
  root.append(style, bar);
  document.documentElement.append(host);
  const draw = (s) => { bar.hidden = !s.add && !s.people.length; bar.innerHTML = globalThis.bhPeople.people(s); };
  bar.addEventListener("click", (ev) => { if (ev.isTrusted && ev.target.closest("button")) vscode.postMessage({ type: "share" }); });
  addEventListener("message", (ev) => { if (ev.data?.type === "people") draw(ev.data.state); });
  draw(PEOPLE_STATE);
})();
