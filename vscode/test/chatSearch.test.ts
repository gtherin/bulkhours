import { test } from "node:test";
import assert from "node:assert/strict";
import { plainOf, saidIn, search, wordsOf } from "../src/core/chatSearch.ts";

const said = saidIn([
  { kind: "user", text: "Which ports in Ormuz?", at: 10, done: 20 }, { kind: "thought", text: "ormuz thinking" },
  { kind: "tool", id: "1", title: "ormuz", toolKind: "other", status: "completed", locations: [], diffs: [], output: "ormuz" } as any,
  { kind: "agent", text: "Le détroit d'Ormuz : débit élevé, " + "x ".repeat(200) + "the end." }, { kind: "user", text: "Score by day", by: "wissal", at: 30 }] as any);
const chats = [{ file: "/a", title: "A", updated: 5, said }, { file: "/b", title: "B", updated: 99, said: saidIn([{ kind: "agent", text: "ORMUZ, undated" }] as any) }];
const hits = (q: string, max?: number) => search(chats, q, max).found.map((f) => [f.file, f.at, f.kind]);

test("questions and answers are searched, never the thinking nor what a command printed; newest first", () => {
  assert.deepEqual(hits("ormuz"), [["/b", 0, "agent"], ["/a", 3, "agent"], ["/a", 0, "user"]]);
  assert.deepEqual(hits("thinking"), []);
  assert.equal(search(chats, "wissal").found.length, 0, "who wrote it is told, not searched");
  assert.deepEqual([search(chats, "score").found[0].by, search(chats, "score").found[0].when], ["wissal", 30]);
  assert.deepEqual([search(chats, "ormuz", 2).found.length, search(chats, "ormuz", 2).more], [2, 1]);
});

test("every word in the same message, a phrase as written, without case or accents", () => {
  assert.deepEqual(hits("DEBIT ormuz"), [["/a", 3, "agent"]]);
  assert.deepEqual(hits("\"by day\""), [["/a", 4, "user"]]);
  assert.deepEqual(hits("\"day by\""), []);
  assert.deepEqual([wordsOf("a"), wordsOf("  "), wordsOf("a b"), wordsOf('"un mot" É')], [[], [], ["a", "b"], ["un mot", "e"]]);
  for (const t of ["İstanbul œuvre 𝒳 ß", "e\u0301te\u0301"]) assert.equal(plainOf(t).length, t.normalize("NFC").length, "a place in one is a place in the other");
});

test("what is shown is around the words, on one line", () => {
  const [end] = search(chats, "\"the end\"").found;
  assert.match(end.excerpt, /^….*the end\.$/);
  assert.ok(search(chats, "detroit").found[0].excerpt.startsWith("Le détroit d'Ormuz") && search(chats, "detroit").found[0].excerpt.length <= 142);
});
