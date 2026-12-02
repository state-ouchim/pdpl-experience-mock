import test from "node:test";
import assert from "node:assert/strict";
import {
  incomeYen,
  entryStore,
  sameOwner,
  notificationText,
} from "../src/domain.ts";

test("年収は万円から円へ変換し、不正値を拒否する", () => {
  assert.equal(incomeYen(500), 5000000);
  assert.equal(incomeYen(0), 0);
  for (const v of [-1, 1.5, NaN, Infinity, 10001, "500", null])
    assert.throws(() => incomeYen(v));
});
test("店舗は会社と対応し、任意の店舗コードを拒否する", () => {
  assert.equal(entryStore("sato-shinjuku-demo").merchantId, "sato");
  assert.equal(entryStore("takahashi-shibuya-demo").merchantId, "takahashi");
  assert.throws(() => entryStore("unknown"));
});
test("他人の申込は存在情報も返さない", () => {
  sameOwner("one", "one");
  assert.throws(() => sameOwner("one", "two"), { status: 404 });
});
test("通知は検証結果であることと店舗・結果URLを示す", () => {
  const text = notificationText(
    "佐藤不動産 新宿店",
    "12345678-1234-1234-1234-123456789012",
    "https://example.invalid/result",
  );
  assert.match(text, /500,000円/);
  assert.match(text, /固定のテスト結果/);
  assert.match(text, /実際のお借入れ・契約は発生しません/);
  assert.match(text, /佐藤不動産 新宿店/);
});
