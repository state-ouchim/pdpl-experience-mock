import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./harness.ts";

const base = "https://demo.invalid/api/rehearsal/";
async function req(h: ReturnType<typeof harness>, path: string, method: string, body?: any, cookie = "") {
  const r = await h.center.fetch(
    new Request(base + path, {
      method,
      headers: cookie ? { Cookie: cookie } : {},
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
  return { status: r.status, data: (await r.json()) as any, cookie: (r.headers.get("Set-Cookie") || "").split(";")[0] };
}
const start = (h: ReturnType<typeof harness>, extra: any = {}, person = "sample-one") =>
  req(h, "flow/start", "POST", {
    person, friend: true, entry: "sato-shinjuku-demo",
    form: { 年収: "500", 勝手な項目: "x" }, ...extra,
  });
const due = (h: ReturnType<typeof harness>) => h.db.exec("UPDATE flows SET due=0 WHERE due IS NOT NULL");

test("リハーサル：申込から口座振替登録の手前まで、順番どおりにしか進まない。LINEには通信しない", async (t) => {
  const fetched: any[] = [];
  t.mock.method(globalThis, "fetch", async (...a: any[]) => { fetched.push(a); return new Response("{}"); });
  const h = harness();
  const s = await start(h);
  assert.equal(s.status, 200);
  assert.equal(s.data.flow.step, "applied");
  assert.deepEqual(s.data.flow.form, { 年収: "500" });
  const ck = s.cookie;
  assert.equal((await req(h, "flow/event", "POST", { event: "merchant_invoice" }, ck)).status, 409, "審査の前に請求は作れない");
  due(h); await h.center.alarm();
  let st = await req(h, "flow/state", "GET", undefined, ck);
  assert.equal(st.data.flow.step, "result");
  assert.deepEqual(st.data.notifications.map((n: any) => [n.talk_id, n.status]), [["line-talk-01", "simulated"]]);
  for (const ev of ["merchant_invoice", "merchant_evidence", "merchant_amount", "merchant_confirm"])
    assert.equal((await req(h, "flow/event", "POST", { event: ev }, ck)).status, 200, ev);
  st = await req(h, "flow/state", "GET", undefined, ck);
  assert.equal(st.data.flow.step, "ready");
  assert.equal(st.data.notifications.at(-1).talk_id, "line-talk-04");
  assert.equal((await req(h, "flow/event", "POST", { event: "contract_submit" }, ck)).data.flow.step, "contracting");
  due(h); await h.center.alarm();
  st = await req(h, "flow/state", "GET", undefined, ck);
  assert.equal(st.data.flow.step, "contracted");
  assert.equal(st.data.notifications.at(-1).talk_id, "line-talk-06");
  assert.equal(fetched.length, 0, "リハーサルはLINEへ一切通信しない");
  const payload = JSON.parse(h.db.prepare("SELECT payload FROM talk_outbox WHERE talk_id='line-talk-06'").get()!.payload);
  assert.equal(payload.type, "flex");
  assert.equal(payload.contents.footer.contents.length, 2);
});

test("分岐は体験用の切り替えで決まる：保留・確定額超過・2回目NG・やり直し", async () => {
  const h = harness();
  const hold = await start(h, { demo: { screening: "hold" } });
  due(h); await h.center.alarm();
  assert.equal((await req(h, "flow/state", "GET", undefined, hold.cookie)).data.flow.step, "hold");
  assert.equal((await req(h, "flow/event", "POST", { event: "merchant_invoice" }, hold.cookie)).status, 409);
  const reset = await req(h, "flow/event", "POST", { reset: true }, hold.cookie);
  assert.equal(reset.data.flow, null);
  assert.equal(h.count("talk_outbox"), 0);
  const again = await start(h, { demo: { amount: "over", second: "ng" } });
  assert.equal(again.status, 200);
  due(h); await h.center.alarm();
  for (const ev of ["merchant_invoice", "merchant_evidence", "merchant_amount"])
    await req(h, "flow/event", "POST", { event: ev }, again.cookie);
  let st = await req(h, "flow/state", "GET", undefined, again.cookie);
  assert.equal(st.data.flow.step, "amount_ng");
  assert.equal(st.data.notifications.length, 1, "NGのときに手続き再開のトークは作らない");
  await req(h, "flow/event", "POST", { event: "reapply" }, again.cookie);
  const second = await start(h, { demo: { amount: "ok", second: "ng" } });
  assert.equal(second.status, 200, "申し込み直しができる");
  due(h); await h.center.alarm();
  for (const ev of ["merchant_invoice", "merchant_evidence", "merchant_amount", "merchant_confirm", "contract_submit"])
    await req(h, "flow/event", "POST", { event: ev }, second.cookie);
  due(h); await h.center.alarm();
  st = await req(h, "flow/state", "GET", undefined, second.cookie);
  assert.equal(st.data.flow.step, "contract_ng");
  assert.equal(st.data.notifications.at(-1).talk_id, "line-talk-05");
});

test("認証・入力のチェック：未認証、友だち未追加、別店舗コード、二重申込、利用者ごとの分離", async () => {
  const h = harness();
  assert.equal((await req(h, "flow/state", "GET")).status, 401);
  assert.equal((await start(h, { friend: false })).status, 409);
  assert.equal((await start(h, { entry: "unknown" })).status, 400);
  assert.equal(h.count("users"), 0, "失敗した申込では利用者を作らない");
  const a = await start(h);
  assert.equal((await start(h)).status, 409, "申込済みのまま、もう一度は申し込めない");
  const b = await start(h, {}, "sample-two");
  assert.equal(b.status, 200);
  assert.notEqual(a.cookie, b.cookie);
  const other = await req(h, "flow/state", "GET", undefined, b.cookie);
  assert.equal(other.data.flow.step, "applied");
  assert.equal(h.count("flows"), 2);
  assert.equal((await req(h, "flow/event", "POST", { event: "screening_done" }, a.cookie)).status, 400, "時間で進む操作は画面から起こせない");
  assert.equal((await req(h, "flow/event", "POST", { event: "bogus" }, a.cookie)).status, 400);
  const user = h.db.prepare("SELECT id FROM users LIMIT 1").get()!;
  assert.ok(user.id);
});

test("実LINE：トーク通知はFlex（本文とボタン）で、同じ再送キー・宛先で送り、結果の保存と分離する", async (t) => {
  const h = harness();
  const lineId = "U" + "1".repeat(32);
  const now = new Date().toISOString();
  h.db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?)").run("u1", lineId, "架空", null, 1, now, now);
  const user = h.db.prepare("SELECT * FROM users WHERE id='u1'").get()!;
  const { apply, newFlow } = await import("../src/flow/machine.ts");
  const f0 = apply(newFlow(), "submit", {});
  const f1 = apply(f0, "screening_done");
  h.center.saveFlow("u1", "sato-shinjuku", f1, null);
  h.center.enqueueTalks(user, f1.talks, f1);
  let n = 0;
  const sent: any[] = [];
  t.mock.method(globalThis, "fetch", async (url: any, init: any) => {
    assert.equal(url, "https://api.line.me/v2/bot/message/push");
    sent.push({ body: JSON.parse(init.body), headers: init.headers });
    return new Response("{}", { status: ++n === 1 ? 500 : 200, headers: { "x-line-request-id": "req-1" } });
  });
  await h.center.alarm();
  assert.equal(h.db.prepare("SELECT status FROM talk_outbox").get()!.status, "retrying");
  h.db.exec("UPDATE talk_outbox SET next_attempt=0");
  await h.center.alarm();
  assert.equal(h.db.prepare("SELECT status FROM talk_outbox").get()!.status, "accepted");
  assert.equal(sent.length, 2);
  assert.equal(sent[0].headers["X-Line-Retry-Key"], sent[1].headers["X-Line-Retry-Key"]);
  assert.equal(sent[0].body.to, lineId);
  assert.equal(sent[0].body.messages[0].type, "flex");
  assert.match(sent[0].body.messages[0].contents.footer.contents[0].action.uri, /^https:\/\/liff\.line\.me\/.+\?s=line-liff-06$/);
  assert.equal(h.db.prepare("SELECT step FROM flows").get()!.step, "result", "通知が失敗しても流れの状態は残る");
});

test("利用者を削除すると、流れの記録と通知予定も消える", async () => {
  const h = harness({ DEPLOYMENT_ENV: "development", ADMIN_PASSWORD: "pw" });
  await start(h);
  assert.equal(h.count("flows"), 1);
  const login = await req(h, "admin/login", "POST", { password: "pw" });
  const uid = h.db.prepare("SELECT id FROM users").get()!.id;
  const del = await req(h, "admin/users/delete", "POST", { userId: uid, confirm: true }, "pdpl_admin=" + login.cookie.split("=")[1]);
  assert.equal(del.status, 200);
  assert.equal(h.count("flows"), 0);
  assert.equal(h.count("talk_outbox"), 0);
});
