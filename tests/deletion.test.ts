import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../worker.ts";
import { harness } from "./harness.ts";

async function setup(environment = "development") {
  const h = harness({ ADMIN_PASSWORD: "test-admin", DEPLOYMENT_ENV: environment });
  const login = await h.call("admin/login", { password: "test-admin" });
  const cookie = login.cookie!.split(";")[0];
  const request = (userId: string, extra: any = {}) => new Request("https://demo.invalid/api/admin/users/delete", {
    method: "POST", headers: { Cookie: cookie, Origin: "https://demo.invalid", "Content-Type": "application/json" },
    body: JSON.stringify({ userId, confirm: true, ...extra }),
  });
  const remove = (id: string, extra?: any) => h.center.fetch(request(id, extra));
  return { ...h, cookie, request, remove };
}
const application = (person: string) => ({ person, friend: true, entry: "sato-shinjuku-demo", income: 500,
  consent: true, notificationConsent: true, requestKey: crypto.randomUUID() });
function follow(lineId: string, at: number) {
  const body = JSON.stringify({ events: [{ type: "follow", webhookEventId: crypto.randomUUID(), timestamp: at,
    source: { type: "user", userId: lineId } }] });
  return new Request("https://demo.invalid/api/line/webhook", { method: "POST", body,
    headers: { "x-line-signature": createHmac("sha256", "test-secret").update(body).digest("base64") } });
}

test("利用者削除は管理者・開発環境・明示確認・同一Originを必須とする", async () => {
  for (const environment of ["development", "production", ""]) {
    const h = await setup(environment);
    const user = (await h.call("friendship", { person: "sample-one", friend: true })).data.user;
    const env = { CENTER: { idFromName: (x: string) => x, get: () => h.center } } as any;
    const unauth = h.request(user.id); unauth.headers.delete("Cookie");
    assert.equal((await worker.fetch(unauth, env)).status, 401);
    const csrf = h.request(user.id); csrf.headers.set("Origin", "https://evil.invalid");
    assert.equal((await worker.fetch(csrf, env)).status, 403);
    assert.equal((await h.remove(user.id, { confirm: false })).status, environment === "development" ? 400 : 403);
    const state = await h.center.fetch(new Request("https://demo.invalid/api/admin/state", { headers: { Cookie: h.cookie } }));
    assert.equal(((await state.json()) as any).canDeleteUsers, environment === "development");
    assert.equal((await worker.fetch(h.request(user.id), env)).status, environment === "development" ? 200 : 403);
    assert.equal(h.count("users"), environment === "development" ? 0 : 1);
    h.db.close();
  }
});

test("対象だけ関連データを削除し、古いWebhookでは復活せず新しいfollowで再登録", async t => {
  let now = Date.now(); t.mock.method(Date, "now", () => now);
  const h = await setup();
  const first = await h.call("application", application("sample-one"));
  const second = await h.call("application", application("sample-two"));
  const id = first.data.user.id, other = second.data.user.id;
  const lineId = "U" + "a".repeat(32);
  h.db.prepare("UPDATE users SET line_id=? WHERE id=?").run(lineId, id);
  h.db.prepare("UPDATE friendship_states SET line_id=? WHERE line_id='sample-one'").run(lineId);
  // Retain a pending notification to prove it cannot send after deletion.
  h.db.prepare("INSERT INTO outbox VALUES(?,?,?,'pending',0,?,0,NULL,NULL)").run(first.data.applicationId, id, "test", crypto.randomUUID());
  now += 100;
  assert.equal((await h.remove(id)).status, 200);
  for (const table of ["users", "visits", "applications", "outbox", "events", "sessions"]) {
    const col = table === "users" ? "id" : "user_id";
    assert.equal(h.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${col}=?`).get(id)!.n, 0);
  }
  assert.ok(h.db.prepare("SELECT * FROM users WHERE id=?").get(other));
  assert.equal((await h.remove(id)).status, 404);
  assert.equal((await h.center.fetch(new Request("https://demo.invalid/api/rehearsal/me", { headers: { Cookie: first.cookie!.split(";")[0] } }))).status, 401);
  assert.equal((await h.center.fetch(follow(lineId, now - 50))).status, 200);
  assert.equal(h.count("users"), 1);
  t.mock.method(globalThis, "fetch", async () => { assert.fail("削除後の実通知は禁止"); });
  now += 5000; await h.center.alarm();
  assert.equal((await h.center.fetch(follow(lineId, now))).status, 200);
  const restored = h.db.prepare("SELECT * FROM users WHERE line_id=?").get(lineId)!;
  assert.notEqual(restored.id, id);
  assert.equal(restored.annual_income, null);
  assert.equal(h.db.prepare("SELECT count(*) AS n FROM applications WHERE user_id=?").get(restored.id)!.n, 0);
  now += 8 * 86400000; await h.center.alarm();
  assert.equal(h.count("user_deletions"), 0);
  h.db.close();
});

test("削除前に開始した登録補完・診断は削除後に利用者を復活させない", async t => {
  let now = Date.now(); t.mock.method(Date, "now", () => now);
  for (const path of ["friendship", "application"]) {
    const h = await setup();
    const user = (await h.call("friendship", { person: "sample-one", friend: true })).data.user;
    let finish!: (x: any) => void, entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    t.mock.method(h.center, "identity", async () => { entered(); return await new Promise<any>(resolve => { finish = resolve; }); });
    const pending = h.call(path, application("sample-one")); await waiting;
    now += 100;
    assert.equal((await h.remove(user.id)).status, 200);
    finish({ sub: "sample-one", name: "test", friend: true });
    assert.equal((await pending).status, 409);
    assert.equal(h.count("users"), 0);
    assert.equal(h.count("applications"), 0);
    h.db.close();
  }
});

test("送信中は削除を拒否し、待機中に削除された別利用者の通知は送らない", async t => {
  const h = await setup();
  const first = await h.call("application", application("sample-one"));
  const second = await h.call("application", application("sample-two"));
  h.db.prepare("UPDATE users SET line_id=? WHERE id=?").run("U" + "b".repeat(32), first.data.user.id);
  h.db.prepare("UPDATE users SET line_id=? WHERE id=?").run("U" + "c".repeat(32), second.data.user.id);
  h.db.prepare("UPDATE applications SET due=0").run();
  let finish!: (x: Response) => void, entered!: () => void, calls = 0;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  t.mock.method(globalThis, "fetch", async () => { calls++; entered(); return await new Promise<Response>(resolve => { finish = resolve; }); });
  const alarm = h.center.alarm(); await waiting;
  assert.equal((await h.remove(first.data.user.id)).status, 409);
  assert.equal((await h.remove(second.data.user.id)).status, 200);
  finish(new Response("{}")); await alarm;
  assert.equal(calls, 1);
  assert.equal((await h.remove(first.data.user.id)).status, 200);
  assert.equal(h.count("outbox"), 0);
  assert.equal(h.count("events"), 0);
  h.db.close();
});
