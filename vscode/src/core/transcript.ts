// The chat as the student reads it, folded from the agent's stream of
// `session/update` notifications. Pure: no VS Code, no I/O.
import type { ContentBlock, SessionUpdate, ToolCallContent } from "@agentclientprotocol/sdk";

export type ToolStatus = "pending" | "in_progress" | "completed" | "failed";
export type Diff = { path: string; oldText: string | null; newText: string };
export type PlanItem = { content: string; status: string };

export type Entry =
  // by: who asked, in a chat several write in; model: who answers; at, done:
  // when it was asked and answered (ms), unknown in records of before 1.5;
  // served: the backup that answered instead of `model`.
  | { kind: "user"; text: string; images?: string[]; by?: string; model?: string; at?: number; done?: number; served?: string }
  | { kind: "agent"; text: string }
  | { kind: "thought"; text: string }
  | { kind: "plan"; entries: PlanItem[] }
  | { kind: "notice"; text: string }
  | {
      kind: "tool"; id: string; title: string; toolKind: string; status: ToolStatus;
      locations: string[]; diffs: Diff[]; output: string;
      // The file or command it is about, for an agent whose titles say only
      // "edit" or "bash" (dsh).
      target?: string;
      // Stopped by the read-only sandbox: the agent asks, then tries again.
      denied?: boolean;
    };

export type Transcript = readonly Entry[];
type Tool = Extract<Entry, { kind: "tool" }>;

export function addUserPrompt(t: Transcript, text: string, images: string[] = [], by = "", of: { model?: string; at?: number } = {}): Transcript {
  return [...t, { kind: "user", text, ...(of.model ? { model: of.model } : {}), ...(of.at ? { at: of.at } : {}), ...(images.length ? { images } : {}), ...(by ? { by } : {}) }];
}

export function answered(t: Transcript, done?: number, served?: string): Transcript {
  const at = done ? t.reduce((last, e, i) => (e.kind === "user" ? i : last), -1) : -1;
  return at < 0 ? t : t.map((e, i) => (i === at && e.kind === "user" ? { ...e, done, ...(served ? { served } : {}) } : e));
}

export function addNotice(t: Transcript, text: string): Transcript {
  return [...t, { kind: "notice", text }];
}

// All of it as text, folded parts included: what a shared chat gives to read.
export function plain(t: Transcript): string {
  return t.map((e) => {
    switch (e.kind) {
      case "user": return `## Question\n\n${e.text}${e.images?.length ? `\n\n[${e.images.length} pasted picture(s)]` : ""}`;
      case "agent": return `## Answer\n\n${e.text}`;
      case "thought": return `## Thinking\n\n${e.text}`;
      case "tool": return [`## ${e.title}`, e.target ?? "", ...e.diffs.map((d) => `${d.path}\n\n${d.oldText ?? ""}\n\n->\n\n${d.newText}`), e.output].filter(Boolean).join("\n\n");
      case "plan": return `## Plan\n\n${e.entries.map((x) => `- ${x.content}`).join("\n")}`;
      default: return e.text;
    }
  }).join("\n\n");
}

// The tool the agent is running, for the panel's activity line: set when a
// tool starts, cleared when it ends, kept otherwise.
export function runningTool(u: SessionUpdate, current: string): string {
  if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") return current;
  const running = u.status === "in_progress" || u.status === "pending" || (u.sessionUpdate === "tool_call" && !u.status);
  if (running && u.title) return u.title;
  return u.status === "completed" || u.status === "failed" ? "" : current;
}

export function applyUpdate(t: Transcript, u: SessionUpdate): Transcript {
  switch (u.sessionUpdate) {
    case "agent_message_chunk": return appendText(t, "agent", blockText(u.content));
    case "agent_thought_chunk": return appendText(t, "thought", blockText(u.content));
    case "user_message_chunk": return appendText(t, "user", blockText(u.content));
    case "tool_call":
    case "tool_call_update": return upsertTool(t, u);
    case "plan": return upsertPlan(t, u.entries.map((e) => ({ content: e.content, status: e.status })));
    default: return t;
  }
}

function appendText(t: Transcript, kind: "agent" | "thought" | "user", text: string): Transcript {
  const last = t[t.length - 1];
  if (last && last.kind === kind) return [...t.slice(0, -1), { kind, text: last.text + text }];
  return [...t, { kind, text }];
}

function blockText(b: ContentBlock): string {
  switch (b.type) {
    case "text": return b.text;
    case "resource_link": return `[${b.name}](${b.uri})`;
    case "resource": return "text" in b.resource ? b.resource.text : `[${b.resource.uri}]`;
    case "image": return "[image]";
    case "audio": return "[audio]";
  }
}

type ToolUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;

// dsh's words for it (packages/sandbox/sandbox/src/escalation.ts).
const DENIED = /\[sandbox: file access denied under [\w-]+ mode\]\s*\[sandbox: escalation available/;

function said(raw: unknown, key: string): string {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  return typeof v === "string" ? v : "";
}

// An edit told as "this text becomes that one", for an agent that sends no diff.
function editOf(raw: unknown): Diff[] {
  const oldText = said(raw, "old_string"), newText = said(raw, "new_string");
  return oldText || newText ? [{ path: said(raw, "file_path"), oldText, newText }] : [];
}

function upsertTool(all: Transcript, u: ToolUpdate): Transcript {
  const target = said(u.rawInput, "file_path") || said(u.rawInput, "command") || [said(u.rawInput, "notebook").split("/").at(-1), said(u.rawInput, "cell")].filter(Boolean).join(" · ");
  // The second try of a denied call takes its place.
  const t = u.sessionUpdate === "tool_call" && target && said(u.rawInput, "sandbox_permissions")
    ? all.filter((e) => !(e.kind === "tool" && e.denied && e.target === target && e.title === u.title)) : all;
  const at = t.findIndex((e) => e.kind === "tool" && e.id === u.toolCallId);
  const base: Tool = at >= 0 ? (t[at] as Tool) : {
    kind: "tool", id: u.toolCallId, title: "Tool", toolKind: "other", status: "pending",
    locations: [], diffs: [], output: "",
  };
  const next: Tool = {
    ...base,
    title: u.title ?? base.title,
    toolKind: u.kind ?? base.toolKind,
    status: (u.status ?? base.status) as ToolStatus,
    locations: u.locations ? u.locations.map((l) => l.path) : base.locations,
    ...(target ? { target } : {}),
    ...(u.content ? splitContent(u.content) : {}),
  };
  if (!next.diffs.length) next.diffs = base.diffs.length ? base.diffs : editOf(u.rawInput);
  if (DENIED.test(next.output)) next.denied = true;
  return at >= 0 ? [...t.slice(0, at), next, ...t.slice(at + 1)] : [...t, next];
}

function splitContent(content: ToolCallContent[]): Pick<Tool, "diffs" | "output"> {
  const diffs: Diff[] = [];
  const out: string[] = [];
  for (const c of content) {
    if (c.type === "diff") diffs.push({ path: c.path, oldText: c.oldText ?? null, newText: c.newText });
    else if (c.type === "content") out.push(blockText(c.content));
    else out.push(`[terminal ${c.terminalId}]`);
  }
  return { diffs, output: out.join("\n") };
}

function upsertPlan(t: Transcript, entries: PlanItem[]): Transcript {
  const at = t.findIndex((e) => e.kind === "plan");
  const plan: Entry = { kind: "plan", entries };
  return at >= 0 ? [...t.slice(0, at), plan, ...t.slice(at + 1)] : [...t, plan];
}
