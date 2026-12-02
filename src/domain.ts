import { config, stores } from "./config.ts";
export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function incomeYen(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 10000
  )
    throw new AppError(400, "年収は0〜10,000万円の整数で入力してください。");
  return value * 10000;
}
export function entryStore(code: unknown) {
  const store = stores.find((s) => s.code === code);
  if (!store)
    throw new AppError(400, "店舗のQRコードをもう一度読み取ってください。");
  return store;
}
export function notificationText(
  storeName: string,
  applicationId: string,
  resultUrl: string,
) {
  return `【PDPL 検証用】\n${storeName}の模擬審査が完了しました。\n利用可能額：${config.resultAmount.toLocaleString("ja-JP")}円（固定のテスト結果）\n実際のお借入れ・契約は発生しません。\n申込番号：${applicationId.slice(0, 8)}\n結果を確認する\n${resultUrl}`;
}
export function sameOwner(owner: string, requester: string) {
  if (owner !== requester) throw new AppError(404, "申込が見つかりません。");
}
