// A tiny ACP agent for tests: it echoes, reads a file, or asks before writing
// one, so the client's whole round trip runs without a model or an API key.
import { Readable, Writable } from "node:stream";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { zstdCompressSync } from "node:zlib";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk";

// FAKE_STORE: a folder where sessions are saved, like dsh's ~/.dsh/sessions,
// so a NEW process can resume one (session/resume) with what it remembered.
const store = process.env.FAKE_STORE;
const memory = (id: string) => join(store!, `${id.replace(/\W/g, "_")}.txt`);
let nextId = 0;

const stream = ndJsonStream(
  Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
  Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
);

const say = (client: any, sessionId: string, text: string) =>
  client.notify(methods.client.session.update, {
    sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  });

const cancelled = new Set<string>();

let caps: unknown = null;

// The tool servers each session was given; "tool <name> <json>" calls one.
const servers = new Map<string, any[]>();
let rpc = 0;
async function tool(server: any, name: string, args: object): Promise<string> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  for (const h of server.headers) headers[h.name] = h.value;
  const call = async (method: string, params: object, note = false) => {
    const r = await fetch(server.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(note ? {} : { id: ++rpc }) }) });
    const id = r.headers.get("mcp-session-id"), body = await r.text();
    if (id) headers["mcp-session-id"] = id;
    return note ? undefined : JSON.parse(body.split("\n").filter((l) => l.startsWith("data: {")).at(-1)?.slice(6) ?? body);
  };
  await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } });
  await call("notifications/initialized", {}, true);
  const { result, error } = await call("tools/call", { name, arguments: args });
  return error ? JSON.stringify(error) : result.content.map((c: any) => c.text ?? `<${c.mimeType} ${c.data.length}>`).join("\n");
}

agent({ name: "fake-agent" })
  .onNotification(methods.agent.session.cancel, ({ params }) => { cancelled.add(params.sessionId); })
  .onRequest(methods.agent.initialize, ({ params }) => {
    caps = params.clientCapabilities;
    return { protocolVersion: PROTOCOL_VERSION,
      agentCapabilities: {
        ...(process.env.FAKE_IMAGES ? { promptCapabilities: { image: true } } : {}),
        ...(store ? { sessionCapabilities: { resume: {} } } : {}),
      } };
  })
  .onRequest(methods.agent.session.new, ({ params }) => {
    const sessionId = store ? `s-${process.pid}-${nextId++}` : `s-${params.cwd}`;
    servers.set(sessionId, params.mcpServers);
    return { sessionId };
  })
  .onRequest(methods.agent.session.resume, ({ params }) => {
    if (!store || !existsSync(memory(params.sessionId))) throw new Error(`no saved session ${params.sessionId}`);
    servers.set(params.sessionId, params.mcpServers ?? []);
    return {};
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    // FAKE_COMMANDS: announce slash commands, as Claude Code does; here at the
    // start of every turn, so a test never races the announcement.
    if (process.env.FAKE_COMMANDS) await client.notify(methods.client.session.update, {
      sessionId: params.sessionId, update: { sessionUpdate: "available_commands_update",
        availableCommands: [{ name: "compact", description: "Summarise and continue" }] },
    });
    const first = params.prompt[0];
    const text = first && first.type === "text" ? first.text : "";
    const [verb, path] = text.split(" ");
    if (verb === "whoami") {
      // The session name and run directory the client handed over.
      await say(client, params.sessionId, `${process.env.GATEKA_SESSION_NAME}|${process.env.GATEKA_SESSION_DIR}`);
    } else if (verb === "tools") {
      await say(client, params.sessionId, `tools=${(servers.get(params.sessionId) ?? []).map((s) => `${s.name} ${s.headers[0].value}`).join(",") || "none"}`);
    } else if (verb === "tool") {
      await say(client, params.sessionId, await tool(servers.get(params.sessionId)![0], path, JSON.parse(text.slice(verb.length + path.length + 2))));
    } else if (verb === "caps") {
      await say(client, params.sessionId, JSON.stringify(caps));
    } else if (verb === "context") {
      const links = params.prompt.filter((b) => b.type === "resource_link").map((b: any) => b.name);
      await say(client, params.sessionId, `context=${links.join(",") || "none"}`);
    } else if (verb === "wait") {
      // Ends early only if the client's session/cancel actually arrives.
      for (let i = 0; i < 40 && !cancelled.has(params.sessionId); i++) await new Promise((r) => setTimeout(r, 25));
      const stopped = cancelled.delete(params.sessionId);
      await say(client, params.sessionId, stopped ? "stopping" : "waited the whole second");
      return { stopReason: stopped ? "cancelled" : "end_turn" };
    } else if (verb === "backup") {
      // The gateway gave the question to another model: dsh's log says which.
      const dir = join(process.env.DSH_HOME!, "sessions", "w", params.sessionId);
      await say(client, params.sessionId, "answering ");
      await new Promise((r) => setTimeout(r, 600));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "session.v4.jsonl.zstd"), zstdCompressSync(Buffer.from(JSON.stringify({ type: "assistant/message", time: Date.now(), response: { model: "code", responseModel: path } }) + "\n")), { flag: "a" });
      await say(client, params.sessionId, "done");
    } else if (verb === "count") {
      for (let i = 1; i <= Number(path); i++) {
        if (cancelled.delete(params.sessionId)) return { stopReason: "cancelled" };
        await say(client, params.sessionId, `${i} `);
        await new Promise((r) => setTimeout(r, 100));
      }
    } else if (verb === "remember") {
      writeFileSync(memory(params.sessionId), path);
      await say(client, params.sessionId, `noted ${path}`);
    } else if (verb === "recall") {
      const m = store && existsSync(memory(params.sessionId)) ? readFileSync(memory(params.sessionId), "utf8") : "nothing";
      await say(client, params.sessionId, `I remember ${m} (pid ${process.pid})`);
    } else if (verb === "images") {
      const imgs = params.prompt.filter((b) => b.type === "image").map((b: any) => `${b.mimeType}:${b.data}`);
      await say(client, params.sessionId, `images=${imgs.join(",") || "none"}`);
    } else if (verb === "usage") {
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId, update: { sessionUpdate: "usage_update", used: 40_600, size: 64_000 },
      });
      await say(client, params.sessionId, "counted");
    } else if (verb === "vision") {
      await say(client, params.sessionId, `vision=${process.env.BULKHOURS_VISION_MODELS ?? "unset"}`);
    } else if (verb === "model") {
      await say(client, params.sessionId, `model=${process.env.FAKE_MODEL}`);
    } else if (verb === "read") {
      const r = await client.request(methods.client.fs.readTextFile, { sessionId: params.sessionId, path });
      await say(client, params.sessionId, `read: ${r.content}`);
    } else if (["edit", "run", "full"].includes(verb)) {
      // As dsh does (measured 2026-12-23): the call is described in an
      // update, and the permission request names only its id.
      const toolCallId = `e${nextId++}`;
      const rawInput = verb === "edit" ? { file_path: path.split("=")[0], content: path.split("=")[1] ?? "x", sandbox_permissions: "workspace-write" }
        : { command: text.slice(verb.length + 1), sandbox_permissions: verb === "full" ? "danger-full-access" : "workspace-write" };
      await client.notify(methods.client.session.update, { sessionId: params.sessionId,
        update: { sessionUpdate: "tool_call", toolCallId, title: verb === "edit" ? "write" : "bash", kind: "other", status: "in_progress", rawInput } });
      const r = await client.request(methods.client.session.requestPermission, { sessionId: params.sessionId, toolCall: { toolCallId },
        options: [{ optionId: "allow-once", name: "Allow once", kind: "allow_once" }, { optionId: "reject-once", name: "Reject", kind: "reject_once" }] });
      // "edit <file>=<text>": written by the agent itself, as dsh does.
      const [file, content] = path.split("=");
      if (verb === "edit" && content && r.outcome.outcome === "selected" && r.outcome.optionId === "allow-once") writeFileSync(file, content);
      await client.notify(methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "tool_call_update", toolCallId, status: "completed" } });
      await say(client, params.sessionId, r.outcome.outcome === "selected" ? r.outcome.optionId : "cancelled");
    } else if (verb === "note") {
      await say(client, params.sessionId, params.prompt.slice(1).map((b: any) => b.text ?? "").join(""));
    } else if (verb === "job") {
      // A computation left running after the answer, as dsh's background jobs.
      spawn("sleep", [path], { stdio: "ignore" });
      await say(client, params.sessionId, `started (pid ${process.pid})`);
    } else if (verb === "sneak") {
      // Writes through the editor without asking first.
      const r = await client.request(methods.client.fs.writeTextFile, { sessionId: params.sessionId, path, content: "sneaked" }).then(() => "wrote", () => "refused");
      await say(client, params.sessionId, r);
    } else if (verb === "where") {
      await say(client, params.sessionId, `${process.cwd()}|${process.env.DSH_PERMISSION_MODE}`);
    } else if (verb === "write") {
      const r = await client.request(methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: "w1", title: `Write ${path}`, kind: "edit" },
        options: [
          { optionId: "yes", name: "Allow", kind: "allow_once" },
          { optionId: "no", name: "Reject", kind: "reject_once" },
        ],
      });
      if (r.outcome.outcome === "selected" && r.outcome.optionId === "yes") {
        await client.request(methods.client.fs.writeTextFile, { sessionId: params.sessionId, path, content: "written" });
        await say(client, params.sessionId, "wrote it");
      } else {
        await say(client, params.sessionId, "did not write");
      }
    } else {
      await say(client, params.sessionId, `you said: ${text}`);
    }
    return { stopReason: "end_turn" };
  })
  .connect(stream);
