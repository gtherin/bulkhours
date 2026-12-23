// What is shared lies in a folder everybody of the machine can read, sealed
// (owner, 2026-12-23: "encrypted files ... everyone can access the files but
// the files are not readable"). Each person has a key pair: the private half
// stays in their home, the public half is beside what they share. A share has
// one key of its own, sealed to each person it is for. Node's own X25519,
// HKDF-SHA256 and AES-256-GCM; nothing of our making but how they are joined.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Keys = { pub: string; priv: KeyObject };
const IV = 12, TAG = 16;

// This person's pair, made once. Two windows at once: the first one's is kept.
export function keysAt(file: string): Keys {
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${randomBytes(8).toString("hex")}`;
    writeFileSync(tmp, generateKeyPairSync("x25519").privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
    try { linkSync(tmp, file); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; } finally { unlinkSync(tmp); }
  }
  const priv = createPrivateKey(readFileSync(file));
  return { priv, pub: der(createPublicKey(priv)) };
}

const der = (k: KeyObject): string => k.export({ type: "spki", format: "der" }).toString("base64");
const publicOf = (pub: string): KeyObject => createPublicKey({ key: Buffer.from(pub, "base64"), type: "spki", format: "der" });

// `label` says what the box is (which share, which file): one put in
// another's place does not open.
export function seal(key: Buffer, label: string, content: string | Buffer): Buffer {
  const iv = randomBytes(IV), c = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG }).setAAD(Buffer.from(label));
  const body = Buffer.concat([c.update(content as Buffer), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

export function unseal(keys: Buffer[], label: string, box: Buffer): Buffer | undefined {
  if (box.length < IV + TAG) return undefined;
  for (const key of keys) {
    try {
      const d = createDecipheriv("aes-256-gcm", key, box.subarray(0, IV), { authTagLength: TAG }).setAAD(Buffer.from(label)).setAuthTag(box.subarray(IV, IV + TAG));
      return Buffer.concat([d.update(box.subarray(IV + TAG)), d.final()]);
    } catch { /* another key's, or altered */ }
  }
  return undefined;
}

const joint = (mine: KeyObject, theirs: KeyObject, from: string, to: string, label: string): Buffer =>
  Buffer.from(hkdfSync("sha256", diffieHellman({ privateKey: mine, publicKey: theirs }), `${from}|${to}`, `shared chat ${label}`, 32));

// A share's key, for one person: nothing in it says whom.
export function sealFor(pub: string, label: string, key: Buffer): string {
  const once = generateKeyPairSync("x25519"), from = der(once.publicKey);
  return `${from}.${seal(joint(once.privateKey, publicOf(pub), from, pub, label), label, key).toString("base64")}`;
}

export function openMine(me: Keys, label: string, sealed: string[]): Buffer | undefined {
  for (const s of sealed) {
    try {
      const [from, box] = s.split(".");
      const key = unseal([joint(me.priv, publicOf(from), from, me.pub, label)], label, Buffer.from(box, "base64"));
      if (key?.length === 32) return key;
    } catch { /* not a sealed key */ }
  }
  return undefined;
}
