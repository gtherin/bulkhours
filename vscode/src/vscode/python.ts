// The Python of a working folder, one answer for the assistant, the
// dashboards and the rendered pages: the project's own environment, then the
// one chosen in VS Code (Python extension), then its default.
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";

const OWN = [".venv/bin/python", "venv/bin/python", ".venv/Scripts/python.exe", "venv/Scripts/python.exe"];
const WAIT_MS = 3000;

async function chosen(folder: string): Promise<string | undefined> {
  const ext = vscode.extensions.getExtension("ms-python.python");
  if (!ext) return undefined;
  const envs = (ext.isActive ? ext.exports : await ext.activate())?.environments;
  const active = envs?.getActiveEnvironmentPath?.(vscode.Uri.file(folder));
  // `path` can be the environment's folder: resolved to its interpreter.
  return (active && (await envs.resolveEnvironment(active))?.executable?.uri?.fsPath) || undefined;
}

export async function pythonFor(folder: string): Promise<string> {
  const own = OWN.map((p) => join(folder, p)).find((p) => existsSync(p));
  if (own) return own;
  const late = new Promise<undefined>((r) => { setTimeout(r, WAIT_MS, undefined).unref?.(); });
  return (await Promise.race([chosen(folder), late]).catch(() => undefined))
    || vscode.workspace.getConfiguration("python").get<string>("defaultInterpreterPath") || "python3";
}
