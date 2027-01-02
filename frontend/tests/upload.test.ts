import test from "node:test";
import assert from "node:assert/strict";
import { postFiles } from "../src/upload.ts";

const file = new File(["%PDF"], "pump.pdf", { type: "application/pdf" });

test("sends the PDF with credentials and returns the index result", async t => {
  t.mock.method(globalThis, "fetch", async (_: string, options: {body: FormData; headers: Record<string,string>; credentials: string}) => {
    assert.equal((options.body.get("files") as File).name, file.name);
    assert.equal(options.credentials, "include");
    assert.equal(options.headers["X-Nexus-Request"], "1");
    return Response.json({ results: [{ filename: file.name, status: "indexed" }] });
  });
  const result = await postFiles("/upload", [file], { "X-Nexus-Request": "1" }, () => {});
  assert.equal(result.results[0].status, "indexed");
});

test("a hanging upload ends with recovery guidance", async t => {
  t.mock.method(globalThis, "fetch", (_: string, { signal }: {signal: AbortSignal}) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  await assert.rejects(postFiles("/upload", [file], {}, () => {}, 10), /timed out.*Check Documents/);
});

test("storage errors reach the user", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({detail: "Storage unavailable"}, {status: 503}));
  await assert.rejects(postFiles("/upload", [file], {}, () => {}), /Storage unavailable/);
});
