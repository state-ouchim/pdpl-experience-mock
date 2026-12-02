// 申込から口座振替登録までの流れの状態遷移。ブラウザ単体版・リハーサル・Workerで同じものを使う。
// 資料に書かれた順番だけを持つ。時間（審査結果が出るまで等）は呼び出し側が決める。

export type Screening = "ok" | "hold" | "ng";
export type Second = "ok" | "ng";
export type AmountJudge = "ok" | "over";
export type Demo = {
  screening: Screening; // 申込時の審査結果（体験用の切り替え）
  second: Second; // 契約時の審査（2回目）の結果（体験用の切り替え）
  amount: AmountJudge; // 確定額が事前審査でOKの額を超えるか（体験用の切り替え）
  resume: boolean; // 手続き再開画面（line-liff-10）を挟むか。資料では未決
};
export const defaultDemo = (): Demo => ({
  screening: "ok",
  second: "ok",
  amount: "ok",
  resume: false,
});

export type Step =
  | "new" // 申込前
  | "applied" // 申込済み・審査中（line-liff-05）
  | "result" // 審査OK。トーク通知済み（line-talk-01）
  | "hold" // 保留（line-talk-02）
  | "rejected" // 審査NG（利用できない）
  | "invoice" // 加盟店が請求作成（paysys-03）
  | "evidence" // エビデンスアップロード（paysys-04）
  | "amount_ok" // 金額確定OK（paysys-05）
  | "amount_ng" // 確定額が事前審査OKの額を超えてNG（paysys-07）
  | "ready" // 購入確定。手続き再開のトーク通知済み（line-talk-04）
  | "contracting" // 契約申込済み・最終の審査中（line-liff-13）
  | "contracted" // 契約成立（line-talk-06）
  | "contract_ng"; // 2回目NG（line-talk-05）

export type TalkId =
  | "line-talk-01"
  | "line-talk-02"
  | "line-talk-04"
  | "line-talk-05"
  | "line-talk-06";
export type Talk = { id: TalkId; variant?: "ng"; seq: number };

export type Flow = {
  step: Step;
  form: Record<string, string>;
  demo: Demo;
  talks: Talk[];
};

export type FlowEvent =
  | "submit"
  | "screening_done"
  | "merchant_invoice"
  | "merchant_evidence"
  | "merchant_amount"
  | "merchant_confirm"
  | "reapply"
  | "contract_submit"
  | "second_done";

// 時間で進むイベント（システムが起こす）
export const timedEvents: Record<Step, FlowEvent | null> = {
  new: null,
  applied: "screening_done",
  result: null,
  hold: null,
  rejected: null,
  invoice: null,
  evidence: null,
  amount_ok: null,
  amount_ng: null,
  ready: null,
  contracting: "second_done",
  contracted: null,
  contract_ng: null,
};

const allowed: Record<FlowEvent, Step[]> = {
  submit: ["new"],
  screening_done: ["applied"],
  merchant_invoice: ["result"],
  merchant_evidence: ["invoice"],
  merchant_amount: ["evidence"],
  merchant_confirm: ["amount_ok"],
  reapply: ["amount_ng"],
  contract_submit: ["ready"],
  second_done: ["contracting"],
};

export const newFlow = (demo: Demo = defaultDemo()): Flow => ({
  step: "new",
  form: {},
  demo,
  talks: [],
});

export class FlowError extends Error {}

export function apply(
  flow: Flow,
  event: FlowEvent,
  form?: Record<string, string>,
): Flow {
  if (!allowed[event].includes(flow.step))
    throw new FlowError("いまは、この操作はできません。");
  const next: Flow = JSON.parse(JSON.stringify(flow));
  const talk = (id: TalkId, variant?: "ng") =>
    next.talks.push({ id, variant, seq: next.talks.length + 1 });
  switch (event) {
    case "submit":
      next.form = form ?? {};
      next.step = "applied";
      break;
    case "screening_done":
      if (flow.demo.screening === "ok") {
        talk("line-talk-01");
        next.step = "result";
      } else if (flow.demo.screening === "hold") {
        talk("line-talk-02");
        next.step = "hold";
      } else {
        talk("line-talk-01", "ng");
        next.step = "rejected";
      }
      break;
    case "merchant_invoice":
      next.step = "invoice";
      break;
    case "merchant_evidence":
      next.step = "evidence";
      break;
    case "merchant_amount":
      next.step = flow.demo.amount === "over" ? "amount_ng" : "amount_ok";
      break;
    case "merchant_confirm":
      talk("line-talk-04");
      next.step = "ready";
      break;
    case "reapply":
      next.step = "new";
      break;
    case "contract_submit":
      next.step = "contracting";
      break;
    case "second_done":
      if (flow.demo.second === "ok") {
        talk("line-talk-06");
        next.step = "contracted";
      } else {
        talk("line-talk-05");
        next.step = "contract_ng";
      }
      break;
  }
  return next;
}

export function sanitizeDemo(v: unknown, base: Demo = defaultDemo()): Demo {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const pick = <T extends string>(x: unknown, list: T[], d: T): T =>
    list.includes(x as T) ? (x as T) : d;
  return {
    screening: pick(o.screening, ["ok", "hold", "ng"], base.screening),
    second: pick(o.second, ["ok", "ng"], base.second),
    amount: pick(o.amount, ["ok", "over"], base.amount),
    resume: typeof o.resume === "boolean" ? o.resume : base.resume,
  };
}

// 入力欄（資料にある項目名だけ）
export const formFields = [
  "氏名（フリガナ）",
  "生年月日",
  "携帯電話番号",
  "郵便番号",
  "年収",
  "勤務形態",
  "勤務先名",
  "世帯人数",
  "初期費用の金額",
  "支払回数",
  "希望の家賃",
] as const;
export function sanitizeForm(v: unknown): Record<string, string> {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of formFields)
    if (typeof o[k] === "string" && o[k]) out[k] = (o[k] as string).slice(0, 60);
  return out;
}

// 開ける画面（LIFF）。トークのボタンから開く画面は、その時点の状態で開けるものだけ。
export const talkTarget: Record<string, string[]> = {
  "line-talk-01": ["line-liff-06"],
  "line-talk-02": ["line-liff-08"],
  "line-talk-04": ["line-liff-12"],
  "line-talk-05": [],
  "line-talk-06": ["line-liff-15", "line-liff-16"],
};

const afterResult: Step[] = [
  "result", "invoice", "evidence", "amount_ok", "amount_ng", "ready",
  "contracting", "contracted", "contract_ng",
];
export function canOpen(step: Step, screen: string): boolean {
  switch (screen) {
    case "line-liff-01": case "line-liff-02": case "line-liff-03":
    case "line-liff-04":
      return step === "new";
    case "line-liff-05": return step === "applied";
    case "line-liff-06":
      return step === "rejected" || afterResult.includes(step);
    case "line-liff-08": return step === "hold";
    case "line-liff-10": case "line-liff-12": case "line-liff-14":
      return step === "ready";
    case "line-liff-11": return step === "amount_ng";
    case "line-liff-13": return step === "contracting";
    case "line-liff-15": case "line-pdf-01": case "line-liff-16":
      return step === "contracted";
    case "paydesign-01": return step === "contracted";
    default: return false;
  }
}

// その状態でいま表示する画面（LIFFを開いたときの初期位置）
export function homeScreen(step: Step, resume = false): string {
  switch (step) {
    case "new": return "line-liff-02";
    case "applied": return "line-liff-05";
    case "result": case "rejected": return "line-liff-06";
    case "hold": return "line-liff-08";
    case "invoice": case "evidence": case "amount_ok": return "line-liff-06";
    case "amount_ng": return "line-liff-11";
    case "ready": return resume ? "line-liff-10" : "line-liff-12";
    case "contracting": return "line-liff-13";
    case "contracted": return "line-liff-16";
    case "contract_ng": return "line-liff-06";
  }
}

export const merchantNext: Partial<Record<Step, { ev: FlowEvent; screen: string; label: string }>> = {
  result: { ev: "merchant_invoice", screen: "paysys-03", label: "加盟店が審査を選んで請求を作成する（paysys-03）" },
  invoice: { ev: "merchant_evidence", screen: "paysys-04", label: "加盟店がエビデンスをアップロードする（paysys-04）" },
  evidence: { ev: "merchant_amount", screen: "paysys-05", label: "物件の金額を確定する（paysys-05）" },
  amount_ok: { ev: "merchant_confirm", screen: "paysys-06", label: "契約を確定する（paysys-06）" },
};
