import test from "node:test";
import assert from "node:assert/strict";
import { readAnswer, historyFor } from "../src/stream.ts";

function body(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
}

test("split Unicode chunks and final metadata survive arbitrary boundaries", async () => {
  const updates: Parameters<Parameters<typeof readAnswer>[1]>[0][] = [];
  const result = await readAnswer(body('{"type":"delta","text":"61°C"}\n{"type":"checking"}\n{"type":"done","answer":"61°C [1]"}'), e => updates.push(e));
  assert.equal(updates[0].text, "61°C");
  assert.equal(updates[1].type, "checking");
  assert.equal(result.answer, "61°C [1]");
});

test("incomplete responses and explicit errors fail instead of saving partial text", async () => {
  await assert.rejects(readAnswer(body('{"type":"delta","text":"a"}\n'), () => {}), /early/);
  await assert.rejects(readAnswer(body('{"type":"error","message":"Retry"}'), () => {}), /Retry/);
});

test("memory is limited to four complete successful exchanges", () => {
  const messages = Array.from({length: 6}, (_, n) => [
    {role: "user", text: "Q" + n},
    {role: "assistant", text: "x".repeat(3000), error: n === 5},
  ]).flat();
  const turns = historyFor(messages);
  assert.equal(turns.length, 8);
  assert.equal(turns[0].content, "Q1");
  assert.equal(turns[6].content, "Q4");
  assert.equal(turns[7].content.length, 2000);
  assert.deepEqual(historyFor([]), []);
});
