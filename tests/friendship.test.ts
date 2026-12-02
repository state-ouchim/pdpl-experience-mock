import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../worker.ts";
import { config } from "../src/config.ts";
import { harness } from "./harness.ts";

const lineId = "U" + "a".repeat(32);
const event = (type = "follow", at = Date.now(), id = crypto.randomUUID()) => ({
  type, timestamp: at, webhookEventId: id, source: { type: "user", userId: lineId },
});
const signed = (events: unknown[], signature?: string) => {
  const body = JSON.stringify({ events });
  return new Request("https://demo.invalid/api/line/webhook", {
    method: "POST", body, headers: { "Content-Type": "application/json",
      "x-line-signature": signature ?? createHmac("sha256", "test-secret").update(body).digest("base64") },
  });
};

test("followのみで最小ユーザーを作成し、再配信・逆順・ブロック解除でも同じIDを維持", async (t) => {
  const h = harness();
  t.mock.method(globalThis, "fetch", async () => { assert.fail("Webhookから外部通信しない"); });
  const at = Date.now() - 10000, follow = event("follow", at);
  assert.equal((await h.center.fetch(signed([]))).status, 200);
  assert.equal((await h.center.fetch(signed([follow], "invalid"))).status, 401);
  assert.equal(h.count("users"), 0);
  assert.equal((await h.center.fetch(signed([follow]))).status, 200);
  const user = h.db.prepare("SELECT * FROM users").get()!;
  assert.equal(user.line_id, lineId);
  assert.equal(user.display_name, "LINE利用者");
  assert.equal(user.annual_income, null);
  for (const table of ["visits", "applications", "outbox", "sessions"]) assert.equal(h.count(table), 0);
  const events = h.count("events");
  await h.center.fetch(signed([follow]));
  assert.equal(h.count("events"), events);
  await h.center.fetch(signed([event("unfollow", at + 2000)]));
  await h.center.fetch(signed([event("follow", at + 1000)]));
  assert.equal(h.db.prepare("SELECT friend FROM users").get()!.friend, 0);
  await h.center.fetch(signed([event("follow", at + 3000)]));
  assert.equal(h.count("users"), 1);
  assert.equal(h.db.prepare("SELECT id,friend FROM users").get()!.id, user.id);
  assert.equal(h.db.prepare("SELECT friend FROM users").get()!.friend, 1);
  assert.doesNotMatch(JSON.stringify(h.db.prepare("SELECT * FROM events").all()), new RegExp(lineId));
  h.db.close();
});

test("Webhook署名は生本文に対して検証し、壊れたバッチは部分保存しない", async () => {
  const h = harness();
  const r = signed([event()]);
  const body = await r.text();
  assert.equal((await h.center.fetch(new Request(r.url, { method: "POST", headers: r.headers, body: body + " " }))).status, 401);
  assert.equal((await h.center.fetch(signed([event(), { ...event(), timestamp: "invalid" }]))).status, 400);
  assert.equal(h.count("users"), 0);
  assert.equal((await h.center.fetch(signed([event("message")]))).status, 200);
  assert.equal(h.count("webhook_events"), 0);
  h.db.close();
});

test("先着unfollow・遅延followでブロック状態を保ち、7日超イベントは復活させない", async () => {
  const h = harness(), at = Date.now() - 1000;
  await h.center.fetch(signed([event("unfollow", at)]));
  assert.equal(h.count("users"), 0);
  await h.center.fetch(signed([event("follow", at - 500)]));
  assert.equal(h.db.prepare("SELECT friend FROM users").get()!.friend, 0);
  h.db.prepare("UPDATE users SET updated_at=?").run(new Date(Date.now() - 8 * 86400000).toISOString());
  h.db.prepare("UPDATE webhook_events SET received_at=?").run(Date.now() - 8 * 86400000);
  h.db.prepare("UPDATE friendship_states SET observed_at=?").run(Date.now() - 8 * 86400000);
  await h.center.alarm();
  for (const table of ["users", "events", "webhook_events", "friendship_states"]) assert.equal(h.count(table), 0);
  await h.center.fetch(signed([event("follow", Date.now() - 8 * 86400000)]));
  assert.equal(h.count("users"), 0);
  h.db.close();
});

test("友だち確認で既存友だちを補完し、診断前は店舗も年収も作らずfollowと競合しても1人", async (t) => {
  const h = harness();
  let friend = false, mismatch = false;
  t.mock.method(globalThis, "fetch", async (url: any) => {
    const u = String(url);
    if (u.includes("/v2.1/verify?")) return Response.json({ client_id: config.loginChannelId, expires_in: 3600 });
    if (u.endsWith("/v2.1/verify")) return Response.json({ sub: lineId, name: "保存しない名前" });
    if (u.endsWith("/v2/profile")) return Response.json({ userId: mismatch ? "U" + "b".repeat(32) : lineId });
    if (u.endsWith("/friendship/v1/status")) return Response.json({ friendFlag: friend });
    assert.fail("予期しない外部通信");
  });
  const credentials = { idToken: "test-id", accessToken: "test-access", friend: true };
  assert.equal((await h.call("friendship", credentials, true)).status, 409);
  assert.equal(h.count("users"), 0);
  friend = true; mismatch = true;
  assert.equal((await h.call("friendship", credentials, true)).status, 401);
  mismatch = false;
  const responses = await Promise.all([h.call("friendship", credentials, true), h.center.fetch(signed([event()]))]);
  assert.equal(responses[0].status, 200);
  assert.equal(responses[1].status, 200);
  assert.equal(h.count("users"), 1);
  const id = (responses[0] as any).data.user.id;
  assert.equal(h.db.prepare("SELECT display_name FROM users").get()!.display_name, "LINE利用者");
  for (const table of ["visits", "applications", "outbox"]) assert.equal(h.count(table), 0);
  const submission = await h.call("application", { ...credentials, entry: "sato-shinjuku-demo", income: 500, consent: true, notificationConsent: true, requestKey: crypto.randomUUID() }, true);
  assert.equal(submission.data.user.id, id);
  assert.equal(h.count("users"), 1);
  assert.equal(h.count("visits"), 1);
  h.db.close();
});

test("Originなしの署名Webhookだけを許し、他のPOSTのCSRF検証は維持", async () => {
  const h = harness();
  const env = { CENTER: { idFromName: (name: string) => name, get: (id: string) => { assert.equal(id, "live"); return h.center; } } } as any;
  assert.equal((await worker.fetch(signed([]), env)).status, 200);
  assert.equal((await worker.fetch(signed([event()], "bad"), env)).status, 401);
  assert.equal((await worker.fetch(new Request("https://demo.invalid/api/friendship", { method: "POST", body: "{}" }), env)).status, 403);
  h.db.close();
});
