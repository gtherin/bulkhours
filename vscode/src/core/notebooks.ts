// JupyterLab's notebook tools (maqi-instance, maqi_agent/notebook_chat.py),
// offered to a chat's assistant. The Jupyter server says where they are; each
// chat comes with a secret of its own, so a question goes back to that chat.
import { createHash, createHmac } from "node:crypto";

export type CellAct = { do: "edit" | "delete" | "run"; path: string; cell: number; source: string; before?: string };
export type CellAnswer = { ok: boolean; why?: string };

export class Notebooks {
  // Which server, never its secret: a session started with another's is renewed.
  readonly mark: string;
  private readonly url: string;
  private readonly secret: Buffer;
  readonly stop: (chat: string) => void;

  constructor(url: string, secret: string, stop: (chat: string) => void) {
    this.url = url;
    this.secret = Buffer.from(secret, "hex");
    this.stop = stop;
    this.mark = createHash("sha256").update(url).update(this.secret).digest("hex").slice(0, 12);
  }

  toolsFor(chat: string) {
    const value = `Bearer ${chat}.${createHmac("sha256", this.secret).update(chat).digest("hex")}`;
    return [{ type: "http" as const, name: "jupyter", url: this.url, headers: [{ name: "Authorization", value }] }];
  }
}
