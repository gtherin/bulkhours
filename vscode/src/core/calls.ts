// What each tool call of a session does: a permission request names only the
// call's id (dsh, measured 2026-12-23), and can overtake the update that
// describes it.
import type { RequestPermissionRequest, SessionUpdate } from "@agentclientprotocol/sdk";
import type { Action } from "./workingFolder.ts";

export class Calls {
  private readonly known = new Map<string, Action>();

  note(u: SessionUpdate): void {
    if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") this.known.set(u.toolCallId, merged(this.known.get(u.toolCallId), u));
  }

  async of(req: RequestPermissionRequest): Promise<Action> {
    const id = req.toolCall.toolCallId;
    for (let i = 0; i < 20 && !req.toolCall.title && !this.known.has(id); i++) await new Promise((r) => setTimeout(r, 25));
    return merged(this.known.get(id), req.toolCall);
  }

  clear(): void { this.known.clear(); }
}

function merged(before: Action | undefined, u: { title?: string | null; kind?: string | null; rawInput?: unknown; locations?: { path: string }[] | null }): Action {
  return { title: u.title ?? before?.title, kind: u.kind ?? before?.kind, rawInput: u.rawInput ?? before?.rawInput,
    locations: u.locations?.map((l) => l.path) ?? before?.locations };
}
