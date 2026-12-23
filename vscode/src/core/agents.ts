// Which agent program to start, and how the student's credentials reach it.
// Pure: parsing and substitution only; spawning lives in acpSession.ts.

export type AgentSpec = {
  id: string;
  label: string;
  command: string;
  args: string[];
  env: Record<string, string>;
};

// What an agent's command, arguments and environment may refer to as ${name}.
// `state` is the variant's state folder ($XDG_STATE_HOME/<name>); an agent
// keeps its files under it, in ${agentHome} (= ${state}/agents/<agent id>).
export type LaunchVars = { baseUrl: string; apiKey: string; model: string; extensionPath: string; state: string };
// `alone`: nothing of this process's environment goes along, only `env`.
export type Launch = { command: string; args: string[]; env: Record<string, string>; alone?: boolean };

const PLACEHOLDER = /\$\{([a-zA-Z]+)\}/g;

// An agent's own files (sessions, caches, config) live in ONE place whatever
// the agent: <state>/agents/<agent id>/. A spec points the agent's own
// variable at it with ${agentHome} - dsh: DSH_HOME, OpenCode: its XDG_*
// folders, another agent: whatever it reads (owner, 2026-11-12).
export function agentHome(state: string, id: string): string {
  const safe = id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
  return `${state}/agents/${safe}`;
}

export function launchFor(spec: AgentSpec, vars: LaunchVars): Launch {
  const fill = (s: string) => s.replace(PLACEHOLDER, (_, name: string) => {
    if (name === "agentHome") return agentHome(vars.state, spec.id);
    if (name in vars) return vars[name as keyof LaunchVars];
    throw new Error(`unknown placeholder \${${name}} in agent ${spec.id}`);
  });
  return {
    command: fill(spec.command),
    args: spec.args.map(fill),
    env: Object.fromEntries(Object.entries(spec.env).map(([k, v]) => [k, fill(v)])),
  };
}

// The same agent, able to open only these folders, whatever it runs. Its home,
// its sessions and its temporary files are apart too, in `own`.
export type Lock = { folder: string; page: string; own: string };
export function locked(launch: Launch, lock: Lock, extensionPath: string): Launch {
  const rw = [...new Set([lock.folder, lock.page, lock.own])].flatMap((d) => ["--rw", d]);
  const keep = ["PATH", "USER", "LOGNAME", "LANG", "LC_ALL", "TZ"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []));
  return { alone: true, command: "/usr/bin/python3",
    args: ["-I", `${extensionPath}/media/platform/maqi-confine.py`, ...rw, "--ro", extensionPath, "--", launch.command, ...launch.args],
    env: { ...Object.fromEntries(keep), ...launch.env, HOME: `${lock.own}/home`, TMPDIR: `${lock.own}/tmp`, MAQI_DSH_HOME: `${lock.own}/dsh`,
      GATEKA_STATE_HOME: lock.own, GATEKA_AGENT_HOME: `${lock.own}/home`, GATEKA_SESSION_DIR: `${lock.own}/session`, GATEKA_SESSION_RENDERS: `${lock.own}/session/renders` } };
}

export function parseAgents(raw: unknown): AgentSpec[] {
  if (!Array.isArray(raw)) throw new Error("agents must be a list");
  return raw.map((item, i) => parseAgent(item, i + 1));
}

function parseAgent(raw: unknown, n: number): AgentSpec {
  const o = (raw ?? {}) as Record<string, unknown>;
  const where = `agent ${n}`;
  return {
    id: str(o.id, where, "id"),
    label: str(o.label, where, "label"),
    command: str(o.command, where, "command"),
    args: strings(o.args ?? [], where, "args"),
    env: stringMap(o.env ?? {}, where, "env"),
  };
}

function str(v: unknown, where: string, key: string): string {
  if (typeof v !== "string" || v === "") throw new Error(`${where}: "${key}" must be a non-empty string`);
  return v;
}

function strings(v: unknown, where: string, key: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
    throw new Error(`${where}: "${key}" must be a list of strings`);
  }
  return v as string[];
}

function stringMap(v: unknown, where: string, key: string): Record<string, string> {
  if (typeof v !== "object" || v === null || Array.isArray(v)
      || Object.values(v).some((x) => typeof x !== "string")) {
    throw new Error(`${where}: "${key}" must map names to strings`);
  }
  return v as Record<string, string>;
}

export function pickAgent(agents: AgentSpec[], wanted: string): AgentSpec {
  if (agents.length === 0) throw new Error("no agent configured");
  if (!wanted) return agents[0];
  const found = agents.find((a) => a.id === wanted);
  if (!found) throw new Error(`no agent "${wanted}"`);
  return found;
}
