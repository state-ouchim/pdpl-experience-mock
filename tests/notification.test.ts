import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { DemoCenter } from "../worker.ts";
function harness() {
  const db = new DatabaseSync(":memory:");
  const alarms: number[] = [];
  const sql = {
    exec(query: string, ...params: any[]) {
      if (!params.length && query.includes("CREATE TABLE")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const result = db.prepare(query).all(...params);
      return { toArray: () => result };
    },
  };
  const ctx = {
    storage: {
      sql,
      setAlarm: async (at: number) => {
        alarms.push(at);
      },
      transactionSync: (fn: any) => fn(),
    },
    blockConcurrencyWhile: async (fn: any) => fn(),
  };
  const center = new DemoCenter(
    ctx as any,
    { LINE_CHANNEL_ACCESS_TOKEN: "test-only-not-a-real-token" } as any,
  );
  const seed = (lineId: string, days = 0) => {
    const updated = new Date(Date.now() - days * 86400000).toISOString();
    sql.exec(
      "INSERT INTO users VALUES(?,?,?,?,?,?,?)",
      "user-1",
      lineId,
      "架空の利用者",
      5000000,
      1,
      updated,
      updated,
    );
    sql.exec(
      "INSERT INTO applications VALUES(?,?,?,?,?,?,?,?,?,?)",
      "app-1",
      "user-1",
      "sato-shinjuku",
      5000000,
      "screening",
      null,
      updated,
      0,
      null,
      "request-1",
    );
  };
  return { db, alarms, sql, center, seed };
}
test(
  "実通知adapterの再試行は同じキーと宛先を使い、結果の保存と分離する",
  { concurrency: false },
  async (t) => {
    const h = harness();
    const id = "U" + "0".repeat(32);
    h.seed(id);
    let attempt = 0;
    const sent: any[] = [];
    t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
      assert.equal(url, "https://api.line.me/v2/bot/message/push");
      sent.push({ body: JSON.parse(init.body), headers: init.headers });
      return new Response("{}", {
        status: ++attempt === 1 ? 500 : 200,
        headers: { "x-line-request-id": "fake-request" },
      });
    });
    await h.center.alarm();
    let result = h.db.prepare("SELECT * FROM applications").get()!;
    assert.equal(result.status, "approved");
    assert.equal(result.amount, 500000);
    assert.equal(
      h.db.prepare("SELECT status FROM outbox").get()!.status,
      "retrying",
    );
    h.sql.exec("UPDATE outbox SET next_attempt=0");
    await h.center.alarm();
    assert.equal(
      h.db.prepare("SELECT status FROM outbox").get()!.status,
      "accepted",
    );
    assert.equal(sent.length, 2);
    assert.equal(
      sent[0].headers["X-Line-Retry-Key"],
      sent[1].headers["X-Line-Retry-Key"],
    );
    assert.equal(sent[0].body.to, id);
    assert.match(sent[0].body.messages[0].text, /500,000円/);
    assert.doesNotMatch(sent[0].body.messages[0].text, /5,000,000/);
    assert.match(sent[0].body.messages[0].text, /liff.line.me/);
    h.db.close();
  },
);
test("リハーサルはLINEへ一切通信しない", { concurrency: false }, async (t) => {
  const h = harness();
  h.seed("sample-one");
  t.mock.method(globalThis, "fetch", async () => {
    assert.fail("リハーサルで外部通信は禁止");
  });
  await h.center.alarm();
  assert.equal(
    h.db.prepare("SELECT status FROM outbox").get()!.status,
    "simulated",
  );
  h.db.close();
});
test(
  "7日を超えた検証データは通知せず削除する",
  { concurrency: false },
  async (t) => {
    const h = harness();
    h.seed("U" + "1".repeat(32), 8);
    t.mock.method(globalThis, "fetch", async () => {
      assert.fail("期限切れデータの通知は禁止");
    });
    await h.center.alarm();
    assert.equal(h.db.prepare("SELECT count(*) AS n FROM users").get()!.n, 0);
    assert.equal(
      h.db.prepare("SELECT count(*) AS n FROM applications").get()!.n,
      0,
    );
    h.db.close();
  },
);
