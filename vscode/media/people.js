// Who something is shared with, drawn alike in the chat's strip and on a page
// (owner, 2026-12-23: "same interface than in the chat"): + to share, then
// each person, a pen if they may write, an eye if they only read.
(() => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const picture = (src) => /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src) ? `<img src="${src}" alt="">` : "";
  const PENCIL = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.1 1.9a1.5 1.5 0 0 1 2.1 0l.9.9a1.5 1.5 0 0 1 0 2.1L6.3 12.7l-3.6.9.9-3.6zM10 4.1 4.9 9.2l-.4 1.5 1.5-.4L11.1 5.2z"/></svg>';
  const EYE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill-rule="evenodd" d="M8 3C4.5 3 1.9 5.4 1 8c.9 2.6 3.5 5 7 5s6.1-2.4 7-5c-.9-2.6-3.5-5-7-5zm0 8.2A3.2 3.2 0 1 1 8 4.8a3.2 3.2 0 0 1 0 6.4zm0-1.4a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z"/></svg>';
  const ADD = '<svg class="add" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 8a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4zM1.5 13.5c.3-2.5 2.3-4 5-4 1.2 0 2.2.3 3 .8M12.5 9.5v5M10 12h5"/></svg>';
  const FACES = 4;
  const initials = (name) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const face = (p) => picture(p.avatar) || `<b>${esc(initials(p.name))}</b>`;

  // people; add: what + says, "" for none; hint: said under each name; fixed: not this person's to change.
  function people({ people: all, add, hint, fixed }) {
    const say = (list) => list.map((p) => p.label).join(", ");
    const one = (list, inside) => `<${fixed ? "span role=\"img\"" : "button type=\"button\""} class="face" title="${esc(`${say(list)}\n${hint}`)}" aria-label="${esc(say(list))}">${inside}</${fixed ? "span" : "button"}>`;
    const shown = all.length > FACES ? all.slice(0, FACES - 1) : all, rest = all.slice(shown.length);
    return `<span class="people">${add ? `<button type="button" class="plus" title="${esc(add)}" aria-label="${esc(add)}">${ADD}</button>` : ""}`
      + shown.map((p) => one([p], `${face(p)}<i>${p.writes ? PENCIL : EYE}</i>`)).join("") + (rest.length ? one(rest, `<b>+${rest.length}</b>`) : "") + "</span>";
  }

  globalThis.bhPeople = { people, face, picture, PENCIL, EYE };
})();
