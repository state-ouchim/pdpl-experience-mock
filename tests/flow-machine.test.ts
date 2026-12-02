import test from "node:test";
import assert from "node:assert/strict";
import {
  apply, canOpen, defaultDemo, newFlow, homeScreen, merchantNext, timedEvents,
  sanitizeDemo, sanitizeForm, FlowError, type Flow, type FlowEvent,
} from "../src/flow/machine.ts";
import { talkMessage, talkBody, talkButtons, NONE_BODY } from "../src/flow/messages.ts";
import { SCREENS } from "../src/flow/screens.ts";

const run = (flow: Flow, ...events: FlowEvent[]) => events.reduce((f, e) => apply(f, e), flow);

test("正常系：申込から契約成立までの順番とトーク通知", () => {
  let f = apply(newFlow(), "submit", { 年収: "1" });
  assert.equal(f.step, "applied");
  f = run(f, "screening_done");
  assert.deepEqual(f.talks.map((t) => t.id), ["line-talk-01"]);
  f = run(f, "merchant_invoice", "merchant_evidence", "merchant_amount", "merchant_confirm");
  assert.equal(f.step, "ready");
  assert.deepEqual(f.talks.map((t) => t.id), ["line-talk-01", "line-talk-04"]);
  f = run(f, "contract_submit");
  assert.equal(f.step, "contracting");
  f = run(f, "second_done");
  assert.equal(f.step, "contracted");
  assert.equal(f.talks.at(-1)!.id, "line-talk-06");
});

test("分岐：保留・利用できない・確定額超過・2回目NG（実画面版にあるものだけ）", () => {
  const hold = run(apply(newFlow({ ...defaultDemo(), screening: "hold" }), "submit", {}), "screening_done");
  assert.equal(hold.step, "hold");
  assert.equal(hold.talks[0].id, "line-talk-02");
  assert.throws(() => apply(hold, "merchant_invoice"), FlowError, "保留では物件確定に進めない");
  const ng = run(apply(newFlow({ ...defaultDemo(), screening: "ng" }), "submit", {}), "screening_done");
  assert.equal(ng.step, "rejected");
  assert.equal(ng.talks[0].variant, "ng");
  const over = run(apply(newFlow({ ...defaultDemo(), amount: "over" }), "submit", {}),
    "screening_done", "merchant_invoice", "merchant_evidence", "merchant_amount");
  assert.equal(over.step, "amount_ng");
  assert.equal(over.talks.length, 1, "NGのときは手続き再開のトークを送らない");
  assert.equal(apply(over, "reapply").step, "new");
  const second = run(apply(newFlow({ ...defaultDemo(), second: "ng" }), "submit", {}),
    "screening_done", "merchant_invoice", "merchant_evidence", "merchant_amount", "merchant_confirm",
    "contract_submit", "second_done");
  assert.equal(second.step, "contract_ng");
  assert.equal(second.talks.at(-1)!.id, "line-talk-05");
});

test("順番を飛ばす操作・同じ操作の繰り返しはできない。元の状態は変わらない", () => {
  const f = apply(newFlow(), "submit", {});
  for (const e of ["merchant_invoice", "merchant_confirm", "contract_submit", "second_done", "reapply", "submit"] as FlowEvent[])
    assert.throws(() => apply(f, e), FlowError, e);
  assert.equal(f.step, "applied");
  assert.equal(f.talks.length, 0);
});

test("時間で進むのは審査結果と契約時の審査だけ", () => {
  assert.deepEqual(
    Object.entries(timedEvents).filter(([, v]) => v).map(([k, v]) => [k, v]),
    [["applied", "screening_done"], ["contracting", "second_done"]],
  );
});

test("開ける画面は状態で決まる。トークのボタンの先は、その時点で開ける", () => {
  assert.equal(canOpen("applied", "line-liff-05"), true);
  assert.equal(canOpen("applied", "line-liff-06"), false);
  assert.equal(canOpen("result", "line-liff-12"), false);
  assert.equal(canOpen("ready", "line-liff-12"), true);
  assert.equal(canOpen("contracted", "line-liff-16"), true);
  assert.equal(canOpen("contract_ng", "line-liff-16"), false);
  assert.equal(homeScreen("ready"), "line-liff-12");
  assert.equal(homeScreen("ready", true), "line-liff-10");
  for (const [step, m] of Object.entries(merchantNext)) assert.ok(SCREENS[m!.screen], step);
});

test("入力は資料にある項目名だけ受け取り、長さを切る", () => {
  assert.deepEqual(sanitizeForm({ 年収: "x".repeat(200), 勝手な項目: "1", 生年月日: 5 }), { 年収: "x".repeat(60) });
  assert.deepEqual(sanitizeDemo({ screening: "bad", second: "ng", resume: "yes" }), { ...defaultDemo(), second: "ng" });
});

test("トーク通知の本文はRev.9の文言のまま。資料にない本文は『資料に記載なし』、根拠は出さない", () => {
  const liff = (s: string) => `https://liff.line.me/TEST/?s=${s}`;
  const t1 = { id: "line-talk-01", seq: 1 } as const;
  const b = talkBody(t1);
  assert.equal(b.title, "349,200円・24回払いのお申込みを承認しました");
  assert.equal(b.example, true);
  const m: any = talkMessage(t1, defaultDemo(), liff);
  assert.equal(m.type, "flex");
  assert.ok(m.altText.length > 0 && m.altText.length <= 400);
  assert.equal(m.contents.footer.contents[0].action.uri, liff("line-liff-06"));
  assert.equal(m.contents.footer.contents[0].action.label, "審査結果を見る");
  const ng: any = talkMessage({ id: "line-talk-01", variant: "ng", seq: 1 }, defaultDemo(), liff);
  assert.ok(JSON.stringify(ng).includes(NONE_BODY));
  assert.ok(!JSON.stringify(ng).includes("349,200"), "NGの通知に承認の金額を入れない");
  const t5: any = talkMessage({ id: "line-talk-05", seq: 1 }, defaultDemo(), liff);
  assert.equal(t5.contents.footer, undefined);
  assert.equal(talkButtons({ id: "line-talk-06", seq: 1 }, defaultDemo()).length, 2);
  assert.equal(talkButtons({ id: "line-talk-04", seq: 1 }, { ...defaultDemo(), resume: true })[0].screen, "line-liff-10");
  for (const id of ["line-talk-01", "line-talk-02", "line-talk-04", "line-talk-05", "line-talk-06"] as const) {
    const j = JSON.stringify(talkMessage({ id, seq: 1 }, defaultDemo(), liff));
    assert.ok(!j.includes("根拠"), id);
    for (const btn of (talkMessage({ id, seq: 1 }, defaultDemo(), liff) as any).contents.footer?.contents ?? []) {
      assert.ok(btn.action.label.length <= 40);
      assert.match(btn.action.uri, /^https:\/\//);
    }
  }
});

test("画面のデータに、画面一覧の画面名・搭載システムが入っている", () => {
  assert.equal(SCREENS["line-liff-06"].title, "審査結果確認画面");
  assert.equal(SCREENS["line-talk-06"].sys, "LINE（トーク通知）");
  assert.equal(SCREENS["paydesign-01"].sys, "決済システム");
});
