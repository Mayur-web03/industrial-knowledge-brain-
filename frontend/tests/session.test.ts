import test from "node:test";
import assert from "node:assert/strict";
import { apiFetch, currentUser, logoutUser } from "../src/session.ts";

test("production session requests use the proxy and browser credentials", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    calls.push(url);
    assert.equal(options.credentials, "include");
    assert.equal(options.cache, "no-store");
    const headers = new Headers(options.headers);
    assert.equal(headers.has("Authorization"), false);
    assert.equal(headers.get("X-Nexus-Request"), "1");
    if (url.endsWith("/login")) assert.equal(headers.get("Content-Type"), "application/json");
    return Response.json({ user_id: 7 });
  });
  await apiFetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" } });
  assert.equal((await currentUser())?.user_id, 7);
  await logoutUser();
  assert.deepEqual(calls, ["/api/auth/login", "/api/auth/me", "/api/auth/logout"]);
});

test("expired sessions and service failures have different outcomes", async t => {
  let status = 401;
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status }));
  assert.equal(await currentUser(), null);
  await logoutUser();
  status = 503;
  await assert.rejects(currentUser());
  await assert.rejects(logoutUser());
});
