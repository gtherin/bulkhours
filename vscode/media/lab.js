// Around the chat panel when it is shown in JupyterLab (src/lab/main.ts):
// VS Code's part of the page. The connection to the person's own Jupyter
// server, JupyterLab's colours, the header, and the questions VS Code would
// ask in its own windows. Files and pages are opened by JupyterLab
// (maqi-lab src-ts/chat.ts), asked by a message to the page around this one.
(function () {
  const W = JSON.parse(document.getElementById("labwords").textContent), lab = window.parent;
  // Codicons, by Microsoft, CC BY 4.0.
  const ICON = {"screen-full": "<path d=\"M3 12h10V4H3v8zm2-6h6v4H5V6zM2 6H1V2.5l.5-.5H5v1H2v3zm13-3.5V6h-1V3h-3V2h3.5l.5.5zM14 10h1v3.5l-.5.5H11v-1h3v-3zM2 13h3v1H1.5l-.5-.5V10h1v3z\"/>", "layout-sidebar-left": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M2 1L1 2V14L2 15H14L15 14V2L14 1H2ZM14 14H7V2H14V14Z\"/>", "add": "<path d=\"M14 7v1H8v6H7V8H1V7h6V1h1v6h6z\"/>", "check": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M14.431 3.323l-8.47 10-.79-.036-3.35-4.77.818-.574 2.978 4.24 8.051-9.506.764.646z\"/>", "file": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M13.71 4.29l-3-3L10 1H4L3 2v12l1 1h9l1-1V5l-.29-.71zM13 14H4V2h5v4h4v8zm-3-9V2l3 3h-3z\"/>", "folder": "<path d=\"M14.5 3H7.71l-.85-.85L6.51 2h-5l-.5.5v11l.5.5h13l.5-.5v-10L14.5 3zm-.51 8.49V13h-12V7h4.49l.35-.15.86-.86H14v1.5l-.01 4zm0-6.49h-6.5l-.35.15-.86.86H2v-3h4.29l.85.85.36.15H14l-.01.99z\"/>", "folder-opened": "<path d=\"M1.5 14h11l.48-.37 2.63-7-.48-.63H14V3.5l-.5-.5H7.71l-.86-.85L6.5 2h-5l-.5.5v11l.5.5zM2 3h4.29l.86.85.35.15H13v2H8.5l-.35.15-.86.85H3.5l-.47.34-1 3.08L2 3zm10.13 10H2.19l1.67-5H7.5l.35-.15.86-.85h5.79l-2.37 6z\"/>", "arrow-up": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M13.854 7l-5-5h-.707l-5 5 .707.707L8 3.561V14h1V3.56l4.146 4.147.708-.707z\"/>", "comment-discussion": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M4 11.29l1-1v1.42l-1.15 1.14L3 12.5V10H1.5L1 9.5v-8l.5-.5h12l.5.5V6h-1V2H2v7h1.5l.5.5v1.79zM10.29 13l1.86 1.85.85-.35V13h1.5l.5-.5v-5l-.5-.5h-8l-.5.5v5l.5.5h3.79zm.21-1H7V8h7v4h-1.5l-.5.5v.79l-1.15-1.14-.35-.15z\"/>", "archive": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M14.5 1h-13l-.5.5v3l.5.5H2v8.5l.5.5h11l.5-.5V5h.5l.5-.5v-3l-.5-.5zm-1 3H2V2h12v2h-.5zM3 13V5h10v8H3zm8-6H5v1h6V7z\"/>", "account": "<path d=\"M16 7.992C16 3.58 12.416 0 8 0S0 3.58 0 7.992c0 2.43 1.104 4.62 2.832 6.09.016.016.032.016.032.032.144.112.288.224.448.336.08.048.144.111.224.175A7.98 7.98 0 0 0 8.016 16a7.98 7.98 0 0 0 4.48-1.375c.08-.048.144-.111.224-.16.144-.111.304-.223.448-.335.016-.016.032-.016.032-.032 1.696-1.487 2.8-3.676 2.8-6.106zm-8 7.001c-1.504 0-2.88-.48-4.016-1.279.016-.128.048-.255.08-.383a4.17 4.17 0 0 1 .416-.991c.176-.304.384-.576.64-.816.24-.24.528-.463.816-.639.304-.176.624-.304.976-.4A4.15 4.15 0 0 1 8 10.342a4.185 4.185 0 0 1 2.928 1.166c.368.368.656.8.864 1.295.112.288.192.592.24.911A7.03 7.03 0 0 1 8 14.993zm-2.448-7.4a2.49 2.49 0 0 1-.208-1.024c0-.351.064-.703.208-1.023.144-.32.336-.607.576-.847.24-.24.528-.431.848-.575.32-.144.672-.208 1.024-.208.368 0 .704.064 1.024.208.32.144.608.336.848.575.24.24.432.528.576.847.144.32.208.672.208 1.023 0 .368-.064.704-.208 1.023a2.84 2.84 0 0 1-.576.848 2.84 2.84 0 0 1-.848.575 2.715 2.715 0 0 1-2.064 0 2.84 2.84 0 0 1-.848-.575 2.526 2.526 0 0 1-.56-.848zm7.424 5.306c0-.032-.016-.048-.016-.08a5.22 5.22 0 0 0-.688-1.406 4.883 4.883 0 0 0-1.088-1.135 5.207 5.207 0 0 0-1.04-.608 2.82 2.82 0 0 0 .464-.383 4.2 4.2 0 0 0 .624-.784 3.624 3.624 0 0 0 .528-1.934 3.71 3.71 0 0 0-.288-1.47 3.799 3.799 0 0 0-.816-1.199 3.845 3.845 0 0 0-1.2-.8 3.72 3.72 0 0 0-1.472-.287 3.72 3.72 0 0 0-1.472.288 3.631 3.631 0 0 0-1.2.815 3.84 3.84 0 0 0-.8 1.199 3.71 3.71 0 0 0-.288 1.47c0 .352.048.688.144 1.007.096.336.224.64.4.927.16.288.384.544.624.784.144.144.304.271.48.383a5.12 5.12 0 0 0-1.04.624c-.416.32-.784.703-1.088 1.119a4.999 4.999 0 0 0-.688 1.406c-.016.032-.016.064-.016.08C1.776 11.636.992 9.91.992 7.992.992 4.14 4.144.991 8 .991s7.008 3.149 7.008 7.001a6.96 6.96 0 0 1-2.032 4.907z\"/>", "home": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M8.36 1.37l6.36 5.8-.71.71L13 6.964v6.526l-.5.5h-3l-.5-.5v-3.5H7v3.5l-.5.5h-3l-.5-.5V6.972L2 7.88l-.71-.71 6.35-5.8h.72zM4 6.063v6.927h2v-3.5l.5-.5h3l.5.5v3.5h2V6.057L8 2.43 4 6.063z\"/>", "book": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M14.5 2H9l-.35.15-.65.64-.65-.64L7 2H1.5l-.5.5v10l.5.5h5.29l.86.85h.7l.86-.85h5.29l.5-.5v-10l-.5-.5zm-7 10.32l-.18-.17L7 12H2V3h4.79l.74.74-.03 8.58zM14 12H9l-.35.15-.14.13V3.7l.7-.7H14v9zM6 5H3v1h3V5zm0 4H3v1h3V9zM3 7h3v1H3V7zm10-2h-3v1h3V5zm-3 2h3v1h-3V7zm0 2h3v1h-3V9z\"/>", "organization": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M9.111 4.663A2 2 0 1 1 6.89 1.337a2 2 0 0 1 2.222 3.326zm-.555-2.494A1 1 0 1 0 7.444 3.83a1 1 0 0 0 1.112-1.66zm2.61.03a1.494 1.494 0 0 1 1.895.188 1.513 1.513 0 0 1-.487 2.46 1.492 1.492 0 0 1-1.635-.326 1.512 1.512 0 0 1 .228-2.321zm.48 1.61a.499.499 0 1 0 .705-.708.509.509 0 0 0-.351-.15.499.499 0 0 0-.5.503.51.51 0 0 0 .146.356zM3.19 12.487H5v1.005H3.19a1.197 1.197 0 0 1-.842-.357 1.21 1.21 0 0 1-.348-.85v-1.81a.997.997 0 0 1-.71-.332A1.007 1.007 0 0 1 1 9.408V7.226c.003-.472.19-.923.52-1.258.329-.331.774-.52 1.24-.523H4.6a2.912 2.912 0 0 0-.55 1.006H2.76a.798.798 0 0 0-.54.232.777.777 0 0 0-.22.543v2.232h1v2.826a.202.202 0 0 0 .05.151.24.24 0 0 0 .14.05zm7.3-6.518a1.765 1.765 0 0 0-1.25-.523H6.76a1.765 1.765 0 0 0-1.24.523c-.33.335-.517.786-.52 1.258v3.178a1.06 1.06 0 0 0 .29.734 1 1 0 0 0 .71.332v2.323a1.202 1.202 0 0 0 .35.855c.18.168.407.277.65.312h2a1.15 1.15 0 0 0 1-1.167V11.47a.997.997 0 0 0 .71-.332 1.006 1.006 0 0 0 .29-.734V7.226a1.8 1.8 0 0 0-.51-1.258zM10 10.454H9v3.34a.202.202 0 0 1-.06.14.17.17 0 0 1-.14.06H7.19a.21.21 0 0 1-.2-.2v-3.34H6V7.226c0-.203.079-.398.22-.543a.798.798 0 0 1 .54-.232h2.48a.778.778 0 0 1 .705.48.748.748 0 0 1 .055.295v3.228zm2.81 3.037H11v-1.005h1.8a.24.24 0 0 0 .14-.05.2.2 0 0 0 .06-.152V9.458h1V7.226a.777.777 0 0 0-.22-.543.798.798 0 0 0-.54-.232h-1.29a2.91 2.91 0 0 0-.55-1.006h1.84a1.77 1.77 0 0 1 1.24.523c.33.335.517.786.52 1.258v2.182c0 .273-.103.535-.289.733-.186.199-.44.318-.711.333v1.81c0 .319-.125.624-.348.85a1.197 1.197 0 0 1-.842.357zM4 1.945a1.494 1.494 0 0 0-1.386.932A1.517 1.517 0 0 0 2.94 4.52 1.497 1.497 0 0 0 5.5 3.454c0-.4-.158-.784-.44-1.067A1.496 1.496 0 0 0 4 1.945zm0 2.012a.499.499 0 0 1-.5-.503.504.504 0 0 1 .5-.503.509.509 0 0 1 .5.503.504.504 0 0 1-.5.503z\"/>", "mortar-board": "<path d=\"M15 5.66L8.18 3h-.36L1 5.66V12h1V7l2.31.9a4.35 4.35 0 0 0-.79 2.48c-.01.11-.01.22 0 .33v.11l.28.4L7.78 13h.41l3.94-1.81.28-.4v-.44a4.39 4.39 0 0 0-.78-2.47L15 6.57v-.91zm-3.52 4.68v.07L8 12l-3.5-1.6a.13.13 0 0 1 0-.06 3.44 3.44 0 0 1 .75-2.12l2.58 1h.36l2.56-1a3.4 3.4 0 0 1 .73 2.12zM8 8.25L2.52 6.12 8 4l5.48 2.14L8 8.25z\"/>", "ellipsis": "<path d=\"M4 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm5 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm5 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0z\"/>", "close": "<path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M8 8.707l3.646 3.647.708-.707L8.707 8l3.647-3.646-.707-.708L8 7.293 4.354 3.646l-.707.708L7.293 8l-3.646 3.646.707.708L8 8.707z\"/>"};
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const icon = (name) => { const s = make("span", "ic"); if (ICON[name]) s.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICON[name]}</svg>`; return s; };
  // "$(name) text", as VS Code writes a label with its icon.
  const labelled = (el, label) => { const m = /^\$\(([a-z-]+)\) ?/.exec(label); if (m) el.append(icon(m[1])); el.append(make("span", "label", m ? label.slice(m[0].length) : label)); return el; };
  const button = (name, title, go) => { const b = make("button", "icon"); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.append(icon(name)); b.addEventListener("click", go); return b; };

  // -- the connection: said again when it comes back, nothing typed is lost --
  let ws, tries = 0, waiting = [];
  const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); else if (m.lab !== "context") waiting.push(m); };
  function connect() {
    ws = new WebSocket(new URL("socket", document.baseURI).href.replace(/^http/, "ws"));
    ws.onopen = () => { const again = tries > 0; tries = 0; lost.hidden = true; lab.postMessage({ maqi: "ready" }, window.origin); const w = waiting; waiting = []; w.forEach(send); if (again) send({ type: "ready" }); };
    ws.onmessage = (ev) => heard(JSON.parse(ev.data));
    ws.onclose = () => { lost.hidden = tries < 1; setTimeout(connect, Math.min(15000, 500 * 2 ** tries++)); };
  }
  // What is being written outlives the page: moving it in JupyterLab reloads it.
  const KEPT = "maqi-chat-draft";
  const setState = (s) => { try { sessionStorage.setItem(KEPT, JSON.stringify(s)); } catch { /* too large, or no storage: only not kept */ } };
  const getState = () => { try { return JSON.parse(sessionStorage.getItem(KEPT)) ?? undefined; } catch { return undefined; } };
  window.acquireVsCodeApi = () => ({ postMessage: send, setState, getState });

  // -- JupyterLab's colours, light or dark, under VS Code's names -----------
  const COLOURS = { "font-family": "--jp-ui-font-family", "font-size": "--jp-ui-font-size1", foreground: "--jp-ui-font-color1", descriptionForeground: "--jp-ui-font-color2",
    "sideBar-background": "--jp-layout-color1", "editor-background": "--jp-layout-color1", "editorWidget-background": "--jp-layout-color2", focusBorder: "--jp-brand-color1",
    "button-background": "--jp-brand-color1", "button-foreground": "--jp-ui-inverse-font-color1", "button-hoverBackground": "--jp-brand-color0", "button-secondaryBackground": "--jp-layout-color3", "button-secondaryForeground": "--jp-ui-font-color1",
    "dropdown-background": "--jp-layout-color1", "dropdown-foreground": "--jp-ui-font-color1", "input-background": "--jp-input-background", "input-foreground": "--jp-ui-font-color1", "input-border": "--jp-border-color1", "input-placeholderForeground": "--jp-ui-font-color3",
    "editor-font-family": "--jp-code-font-family", "editor-font-size": "--jp-code-font-size", "textCodeBlock-background": "--jp-layout-color2", "textLink-foreground": "--jp-content-link-color",
    errorForeground: "--jp-error-color1", "editorWarning-foreground": "--jp-warn-color1", "gitDecoration-addedResourceForeground": "--jp-success-color1", "gitDecoration-deletedResourceForeground": "--jp-error-color1" };
  function dress() {
    const from = lab.getComputedStyle(lab.document.body);
    for (const [name, jp] of Object.entries(COLOURS)) { const v = from.getPropertyValue(jp).trim(); if (v) document.documentElement.style.setProperty(`--vscode-${name}`, v); }
    document.documentElement.style.colorScheme = lab.document.body.dataset.jpThemeLight === "false" ? "dark" : "light";
  }
  try { dress(); } catch { /* opened on its own: the browser's colours */ }

  // -- the header: the chat's name, + and the menu ---------------------------
  const head = make("header", "lab"), title = make("span", "title"), menu = make("div", "menu"), lost = make("div", "lost", W.lost);
  menu.hidden = lost.hidden = true; menu.setAttribute("role", "menu"); lost.setAttribute("role", "status");
  for (const [id, text] of W.menu) { const b = make("button", "", text); b.type = "button"; b.setAttribute("role", "menuitem"); b.addEventListener("click", () => { menu.hidden = true; send({ lab: "command", id }); }); menu.append(b); }
  menu.append(make("div", "version", W.version));
  const more = button("ellipsis", "Menu", (ev) => { ev.stopPropagation(); menu.hidden = !menu.hidden; more.setAttribute("aria-expanded", String(!menu.hidden)); });
  const move = button("screen-full", W.expand, () => lab.postMessage({ maqi: "move" }, window.origin));
  move.hidden = true;      // until JupyterLab says it can
  function placed(main) { const says = main ? W.dock : W.expand; move.hidden = false; move.title = says; move.setAttribute("aria-label", says); move.replaceChildren(icon(main ? "layout-sidebar-left" : "screen-full")); }
  head.append(title, move, button("add", W.newTab, () => send({ lab: "command", id: "newChat" })), more, menu);
  document.body.prepend(head, lost);
  document.addEventListener("click", () => { menu.hidden = true; });

  // -- one question at a time, over the panel -------------------------------
  let closing;
  function over(ask, cls, name) {
    closing?.();
    const back = make("div", "over"), box = make("div", `box ${cls}`), before = document.activeElement;
    box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); if (name) box.setAttribute("aria-label", name);
    back.append(box); document.body.append(back);
    const done = (value) => { if (closing !== cancel) return; closing = undefined; back.remove(); before?.focus?.(); if (ask) send({ lab: "answer", ask, value }); };
    const cancel = closing = () => done(undefined);
    back.addEventListener("mousedown", (ev) => { if (ev.target === back) cancel(); });
    back.addEventListener("keydown", (ev) => { ev.stopPropagation(); if (ev.key === "Escape") cancel(); });
    return { box, done };
  }
  const main = (text, go) => { const b = make("button", "main", text); b.type = "button"; b.addEventListener("click", go); return b; };
  const plain = (text, go) => { const b = make("button", "plain", text); b.type = "button"; b.addEventListener("click", go); return b; };

  let grows;
  function pick(m) {
    const { box, done } = over(m.ask, "pick", m.title || m.placeHolder), find = make("input"), list = make("div", "list"), none = make("div", "part", W.nothing);
    if (m.title) box.append(make("div", "heading", m.title));
    find.placeholder = m.placeHolder || ""; find.setAttribute("aria-label", m.placeHolder || m.title || "");
    list.setAttribute("role", "listbox");
    const chosen = new Set(m.items.flatMap((x, i) => (x.picked ? [i] : [])));
    let at = -1, rows = [];
    const drawn = (items) => items.map((x, i) => {
      if (x.part) return { x, el: make("div", "part", x.label) };
      const el = make("div", "item"), first = labelled(make("div", "first"), x.label);
      el.setAttribute("role", "option");
      if (m.many) { const c = make("input"); c.type = "checkbox"; c.tabIndex = -1; c.checked = chosen.has(i); el.append(c); }
      if (x.description) first.append(make("span", "about", x.description));
      const text = make("div", "text"); text.append(first); if (x.detail) text.append(make("div", "detail", x.detail)); el.append(text);
      el.addEventListener("click", (ev) => { ev.preventDefault(); choose(x.id ?? i); });
      return { x, el, i: x.id ?? i };
    });
    const choose = (i) => {
      if (!m.many) return done(i);
      if (chosen.has(i)) chosen.delete(i); else chosen.add(i);
      setTimeout(() => { rows[i].el.querySelector("input").checked = chosen.has(i); });
      find.focus();
    };
    const open = () => rows.filter((r) => !r.x.part && !r.el.hidden);
    const mark = (n) => { const o = open(); at = o.length ? (n + o.length) % o.length : -1; rows.forEach((r) => r.el.classList.remove("on")); o[at]?.el.classList.add("on"); o[at]?.el.scrollIntoView({ block: "nearest" }); };
    const filter = () => {
      const q = find.value.toLowerCase();
      rows.forEach((r) => { r.el.hidden = r.x.always ? false : r.x.part ? Boolean(q) : ![r.x.label, r.x.description, r.x.detail].join(" ").toLowerCase().includes(q); });
      none.hidden = open().length > 0;
      mark(0);
    };
    const confirm = () => (m.many ? done([...chosen]) : at >= 0 && done(open()[at].i));
    find.addEventListener("input", () => { filter(); if (m.live) send({ lab: "typed", live: m.live, value: find.value }); });
    // A list that grows with what is typed (createQuickPick).
    const fill = (items) => { rows = drawn(items); list.replaceChildren(...rows.map((r) => r.el), none); filter(); };
    if (m.live) grows = { live: m.live, fill };
    find.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); mark(at + (ev.key === "ArrowDown" ? 1 : -1)); }
      if (ev.key === "Enter") { ev.preventDefault(); confirm(); }
      if (ev.key === " " && m.many && !find.value) { ev.preventDefault(); if (at >= 0) choose(open()[at].i); }
    });
    box.append(find, list); fill(m.items);
    if (m.many) { const foot = make("div", "foot"); foot.append(plain(W.cancel, () => done(undefined)), main(W.ok, confirm)); box.append(foot); }
    mark(0); find.focus();
  }
  function input(m) {
    const { box, done } = over(m.ask, "", m.prompt), field = make("input"), foot = make("div", "foot");
    if (m.prompt) box.append(make("div", "heading", m.prompt));
    field.type = m.password ? "password" : "text"; field.value = m.value || ""; field.setAttribute("aria-label", m.prompt || "");
    field.addEventListener("keydown", (ev) => { if (ev.key === "Enter") done(field.value); });
    foot.append(plain(W.cancel, () => done(undefined)), main(W.ok, () => done(field.value)));
    box.append(field, foot); field.focus(); field.select();
  }
  function confirm(m) {
    const { box, done } = over(m.ask, "", m.text), foot = make("div", "foot");
    box.append(make("div", "heading", m.text)); if (m.detail) box.append(make("div", "body", m.detail));
    foot.append(plain(W.cancel, () => done(undefined)), ...m.choices.map((c, i) => (i ? plain : main)(c, () => done(i))));
    box.append(foot); foot.querySelector(".main").focus();
  }
  function said(m) {
    const el = make("div", `said ${m.level}`, m.text); el.setAttribute("role", "status");
    document.body.append(el); setTimeout(() => el.remove(), 8000); el.addEventListener("click", () => el.remove());
  }
  // Text to read, or what a file was and is now.
  function read(m) {
    const { box, done } = over(0, "read", m.title), pre = make("pre");
    if (m.title) box.append(make("div", "heading", m.title));
    if (m.lab === "text") pre.textContent = m.text;
    else {
      const a = m.before.split("\n"), b = m.after.split("\n");
      let top = 0, end = 0;
      while (top < Math.min(a.length, b.length) && a[top] === b[top]) top++;
      while (end < Math.min(a.length, b.length) - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
      const near = 3, line = (cls, sign, t) => pre.append(make("span", cls, `${sign} ${t}\n`));
      a.slice(Math.max(0, top - near), top).forEach((t) => line("", " ", t));
      a.slice(top, a.length - end).forEach((t) => line("del", "-", t));
      b.slice(top, b.length - end).forEach((t) => line("add", "+", t));
      b.slice(b.length - end, b.length - end + near).forEach((t) => line("", " ", t));
      if (!pre.childNodes.length || m.before === m.after) pre.textContent = W.noChange;
    }
    const foot = make("div", "foot"), ok = main(W.ok, () => done()); foot.append(ok); box.append(pre, foot); ok.focus();
  }
  const safe = (url) => { try { return ["http:", "https:"].includes(new URL(url).protocol); } catch { return false; } };

  const ASKS = { pick, items: (m) => { if (grows?.live === m.live) grows.fill(m.items); }, input, confirm, said, text: read, diff: read, reload: () => lab.postMessage({ maqi: "reload" }, window.origin), title: (m) => { title.textContent = title.title = m.title || ""; lab.postMessage({ maqi: "title", title: title.title }, window.origin); },
    link: (m) => { if (safe(m.url)) window.open(m.url, "_blank", "noopener"); } };
  function heard(m) {
    if (!m.lab) return void window.dispatchEvent(new MessageEvent("message", { data: m, origin: window.origin }));
    if (Object.hasOwn(ASKS, m.lab)) return ASKS[m.lab](m);
    lab.postMessage({ maqi: m.lab, ...m }, window.origin);      // open, page, pageTitle, toPage, show
  }
  // What JupyterLab says: the file in front, a page's own click, a new theme.
  window.addEventListener("message", (ev) => {
    if (ev.source !== lab || ev.origin !== window.origin || !ev.data?.maqi) return;
    if (ev.data.maqi === "theme") return dress();
    if (ev.data.maqi === "place") return placed(ev.data.main);
    if (["context", "fromPage", "pageClosed"].includes(ev.data.maqi)) send({ ...ev.data, lab: ev.data.maqi });
  });
  connect();
})();
