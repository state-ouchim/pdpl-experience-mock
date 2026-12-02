import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.ts";

import { harness } from "./harness.ts";
const identity = { person: "sample-one", friend: true };
const submission = () => ({
  ...identity,
  entry: "sato-shinjuku-demo",
  income: 500,
  consent: true,
  notificationConsent: true,
  requestKey: crypto.randomUUID(),
});

test("入力前の認証・結果閲覧は利用者も店舗も作らず、無効な送信も保存しない", async () => {
  const h = harness();
  const response = await h.call("session", {
    ...identity,
    entry: "sato-shinjuku-demo",
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.user.id, null);
  for (const change of [
    { consent: false },
    { income: -1 },
    { entry: "unknown" },
    { friend: false },
    { person: "forged" },
  ]) {
    assert.ok(
      (await h.call("application", { ...submission(), ...change })).status >=
        400,
    );
  }
  for (const table of [
    "users",
    "visits",
    "applications",
    "events",
    "sessions",
    "outbox",
  ])
    assert.equal(h.count(table), 0, table);
  h.db.close();
});

test("初回送信だけで本人・店舗・診断を保存し、並行再送でも1件、別店舗は独立", async () => {
  const h = harness();
  const body = submission();
  const responses = await Promise.all([
    h.call("application", body),
    h.call("application", body),
  ]);
  assert.equal(responses[0].status, 200);
  assert.equal(
    responses[0].data.applicationId,
    responses[1].data.applicationId,
  );
  assert.equal(h.count("users"), 1);
  assert.equal(h.count("visits"), 1);
  assert.equal(h.count("applications"), 1);
  assert.equal(
    (await h.call("application", { ...body, income: 700 })).status,
    409,
  );
  const before = h.count("events");
  await h.call("session", { ...identity, entry: "takahashi-shibuya-demo" });
  assert.equal(h.count("visits"), 1);
  assert.equal(h.count("events"), before);
  const second = await h.call("application", {
    ...submission(),
    entry: "takahashi-shibuya-demo",
    income: 700,
  });
  assert.equal(second.data.user.id, responses[0].data.user.id);
  assert.equal(h.count("visits"), 2);
  assert.equal(h.count("applications"), 2);
  const incomes = h.db
    .prepare("SELECT income FROM applications ORDER BY income")
    .all()
    .map((x) => x.income);
  assert.deepEqual(incomes, [5000000, 7000000]);
  assert.equal(
    h.db.prepare("SELECT annual_income FROM users").get()!.annual_income,
    7000000,
  );
  h.db.close();
});

test("実LINE受付は送信トークンを検証し、偽のID・友だち申告を信用しない", async (t) => {
  const h = harness();
  let friend = false;
  let mismatch = false;
  const lineId = "U" + "a".repeat(32);
  t.mock.method(globalThis, "fetch", async (url: any) => {
    const u = String(url);
    if (u.includes("/v2.1/verify?"))
      return Response.json({
        client_id: config.loginChannelId,
        expires_in: 3600,
      });
    if (u.endsWith("/v2.1/verify"))
      return Response.json({ sub: lineId, name: "架空のLINE利用者" });
    if (u.endsWith("/v2/profile"))
      return Response.json({
        userId: mismatch ? "U" + "b".repeat(32) : lineId,
      });
    if (u.endsWith("/friendship/v1/status"))
      return Response.json({ friendFlag: friend });
    assert.fail("予期しない外部通信");
  });
  assert.equal((await h.call("application", submission(), true)).status, 401);
  const body = {
    ...submission(),
    idToken: "fake-id-token",
    accessToken: "fake-access-token",
    userId: "forged",
  };
  assert.equal((await h.call("application", body, true)).status, 409);
  assert.equal(h.count("users"), 0);
  friend = true;
  mismatch = true;
  assert.equal((await h.call("application", body, true)).status, 401);
  assert.equal(h.count("users"), 0);
  mismatch = false;
  const result = await h.call("application", body, true);
  assert.equal(result.status, 200);
  assert.equal(
    h.db.prepare("SELECT line_id FROM users").get()!.line_id,
    lineId,
  );
  const events = JSON.stringify(h.db.prepare("SELECT * FROM events").all());
  assert.doesNotMatch(events, /fake-id-token|fake-access-token|forged/);
  h.db.close();
});
