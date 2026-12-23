// The chats a person had in JupyterLab before this one (`*.chat` files,
// jupyterlab-chat), listed with theirs and copied into a conversation when
// opened (owner, 2026-12-23: "find chats histories in both places"). The
// files are only read: nothing here moves, changes or deletes one.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Header, Line } from "./conversationStore.ts";

type Message = { id?: string; body?: string; sender?: string; time?: number; deleted?: boolean; metadata?: { tool_calls?: unknown } };
export type JupyterChat = { path: string; title: string; questions: number; updated: number; id: string };

const ARCHIVE = ".maqi-archive";
const DIRS_READ = 400;
const TITLE_CHARS = 52;
// A name that says nothing of what was asked.
const UNNAMED = /^(maqi|untitled\d*|chat\d*|new.?chat\d*)$/i;

const fromPerson = (m: Message): boolean => typeof m.sender === "string" && !m.sender.includes("::");
const messagesOf = (path: string): Message[] => (JSON.parse(readFileSync(path, "utf8")).messages as Message[]).filter((m) => m && !m.deleted && typeof m.body === "string" && !m.sender?.startsWith("hidden::"));
const seconds = (t: number | undefined): number => Math.round((t ?? 0) * 1000);

// At the top of the home, archived there, and up to two folders down.
export function jupyterChats(home: string): JupyterChat[] {
  const found: JupyterChat[] = [];
  let dirs = [home, join(home, ARCHIVE)], left = DIRS_READ;
  for (let depth = 0; depth < 3; depth++) {
    const below: string[] = [];
    for (const dir of dirs) {
      if (left-- <= 0) return newest(found);
      let names;
      try { names = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const f of names) {
        if (f.isDirectory() && !f.name.startsWith(".") && f.name !== "node_modules" && basename(dir) !== ARCHIVE) below.push(join(dir, f.name));
        if (f.isFile() && f.name.endsWith(".chat")) { const c = chatAt(join(dir, f.name)); if (c) found.push(c); }
      }
    }
    dirs = below;
  }
  return newest(found);
}
const newest = (all: JupyterChat[]): JupyterChat[] => all.sort((a, b) => b.updated - a.updated);

// None for one nobody asked anything in: a project's welcome, an empty chat.
function chatAt(path: string): JupyterChat | undefined {
  try {
    const all = messagesOf(path), asked = all.filter(fromPerson), last = all.at(-1);
    if (!asked.length) return undefined;
    const name = basename(path, ".chat"), first = asked[0].body!.replace(/\s+/g, " ").trim();
    return { path, questions: asked.length, updated: seconds(last?.time), title: UNNAMED.test(name) && first ? first.slice(0, TITLE_CHARS) : name,
      // Gone on with in JupyterLab since: another id, so it is offered again.
      id: createHash("sha256").update(`${path}\n${last?.id ?? ""}\n${all.length}`).digest("hex").slice(0, 8) };
  } catch { return undefined; }
}

// The file name `adopt` gives the copy ends with this.
export const copyOf = (c: JupyterChat): string => `-0000-${c.id}.jsonl`;

const MODEL = /(Fast|Code|Reasoning|Lite|Balanced)(?:Agent|Persona)$/;
export function adopted(c: JupyterChat, me: string, school: string): [Header, { title: string; created: string; updated: string; body: Line[] }] {
  const all = messagesOf(c.path), body: Line[] = [];
  const several = new Set(all.filter(fromPerson).map((m) => m.sender)).size > 1;   // then each is named
  let open = false;
  const close = (at: number) => { if (open) body.push({ t: "stop", reason: "end_turn", at }); open = false; };
  all.forEach((m, i) => {
    const at = seconds(m.time);
    if (fromPerson(m)) {
      close(seconds(all[i - 1]?.time));
      const model = all.slice(i + 1).find((x) => !fromPerson(x))?.sender?.match(MODEL)?.[1].toLowerCase();
      body.push({ t: "prompt", content: [{ type: "text", text: !several || m.sender === me ? m.body! : `${m.sender}: ${m.body}` }], at, ...(model ? { model } : {}) });
      open = true;
      return;
    }
    const tools = Array.isArray(m.metadata?.tool_calls) ? m.metadata.tool_calls as Record<string, unknown>[] : [];
    tools.forEach((x, n) => body.push({ t: "update", update: { sessionUpdate: "tool_call", toolCallId: `${m.id ?? i}-${n}`, title: String(x?.title ?? x?.kind ?? "tool"), status: "completed" } as any }));
    if (m.body) body.push({ t: "update", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: m.body } } as any });
  });
  close(c.updated);
  const dir = dirname(c.path), cwd = basename(dir) === ARCHIVE ? dirname(dir) : dir;
  return [{ agent: "jupyterlab", session: c.id, model: "", school, cwd },
    { title: c.title, created: new Date(seconds(all[0]?.time)).toISOString(), updated: new Date(c.updated).toISOString(), body }];
}
