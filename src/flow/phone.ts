// スマホ型の枠の中に、LINEのトーク画面とLIFF画面を並べて、申込から口座振替登録までを体験する画面。
import { SCREENS } from "./screens.ts";
import {
  type Demo, type Flow, type FlowEvent, type Step,
  merchantNext, homeScreen, canOpen,
} from "./machine.ts";
import {
  esc, NONE, type Ctx, idTag, liffBody, friendSheet, docModal, talkCard,
  referenceTalk, richMenu, menuModal, merchantWindow, flowSteps,
} from "./ui.ts";

export type StoreInfo = { code: string; name: string };
export interface Driver {
  stores: StoreInfo[];
  simulated: boolean;
  flow(): Flow;
  friendAdd(entry: string): Promise<void>;
  submit(entry: string, form: Record<string, string>): Promise<void>;
  event(ev: FlowEvent): Promise<void>;
  setDemo(p: Partial<Demo>): Promise<void>;
  reset(): Promise<void>;
  refresh?(): Promise<void>;
  onChange(cb: () => void): void;
}

const REFERENCE = ["line-liff-17", "line-liff-18"];
type Ui = {
  qr: string;
  friended: boolean;
  overlay: string; // LIFF画面のID（空ならトーク画面）
  sheet: boolean;
  modal: { kind: "doc" | "menu"; label: string } | null;
  form: Record<string, string>;
  checked: Record<string, boolean>;
  viewed: Record<string, boolean>;
  tab6: "" | "ok" | "hold" | "ng";
  plan: string;
  menuAlt: boolean;
  extra: string[]; // 参考のトーク通知
  err: string;
  acceptedAt: string;
};
const freshUi = (): Ui => ({
  qr: "", friended: false, overlay: "", sheet: false, modal: null, form: {},
  checked: {}, viewed: {}, tab6: "", plan: "", menuAlt: false, extra: [], err: "",
  acceptedAt: "",
});

export class PhoneApp {
  ui = freshUi();
  private seenTalks = 0;
  constructor(private root: HTMLElement, private d: Driver) {
    d.onChange(() => this.onDriverChange());
    root.addEventListener("click", (e) => this.click(e));
    root.addEventListener("input", (e) => this.input(e));
    root.addEventListener("change", (e) => this.input(e));
    const f = d.flow();
    if (f.step !== "new" || f.talks.length) {
      // サーバーに途中の記録がある場合は、その続きから
      this.ui.qr = d.stores[0]?.code ?? "";
      this.ui.friended = true;
      this.ui.form = { ...f.form };
      this.seenTalks = f.talks.length;
    }
    this.render();
  }
  get flow() { return this.d.flow(); }
  // QRを読み取ったことにして、申込入口（line-liff-01）を開く
  scan(code: string) {
    this.ui.qr = code; this.ui.overlay = "line-liff-01"; this.render();
  }
  storeName() {
    const s = this.d.stores.find((x) => x.code === this.ui.qr);
    return s ? s.name : "";
  }
  ctx(): Ctx {
    return {
      form: this.ui.form, store: this.storeName(), demo: this.flow.demo,
      checked: this.ui.checked, viewed: this.ui.viewed,
      tab6: this.ui.tab6 || (this.flow.step === "rejected" ? "ng" : this.flow.step === "hold" ? "hold" : "ok"),
      plan: this.ui.plan, acceptedAt: this.ui.acceptedAt,
    };
  }
  private onDriverChange() {
    this.seenTalks = this.flow.talks.length;
    this.render();
  }
  private input(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.dataset.field === "plan") {
      this.ui.plan = t.value;
      return;
    }
    if (t.dataset.field) this.ui.form[t.dataset.field] = t.value;
    if (t.dataset.chk) {
      this.ui.checked[t.dataset.chk] = t.checked;
      this.updateGate();
    }
  }
  private updateGate() {
    this.root.querySelectorAll<HTMLButtonElement>("button[data-gate]").forEach((b) => {
      const sid = b.dataset.gate!;
      const need = SCREENS[sid].blocks.filter((x) => x.k === "lk").length;
      const seen = Object.keys(this.ui.viewed).filter((k) => k.startsWith(sid + ":")).length;
      b.disabled = !(this.ui.checked[sid + ":chk"] && seen >= need);
    });
  }
  private async click(e: Event) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el) return;
    const act = el.dataset.act!, arg = el.dataset.arg ?? "";
    this.ui.err = "";
    try {
      await this.act(act, arg);
    } catch (err) {
      this.ui.err = (err as Error).message;
      this.render();
    }
  }
  private async act(act: string, arg: string) {
    const u = this.ui, f = this.flow;
    switch (act) {
      case "qr":
        u.qr = arg; u.overlay = "line-liff-01"; u.sheet = false;
        break;
      case "friend-open": u.sheet = true; break;
      case "friend-cancel": u.sheet = false; break;
      case "friend-add":
        await this.d.friendAdd(u.qr);
        u.sheet = false; u.friended = true; u.overlay = "line-liff-02";
        break;
      case "goto": u.overlay = arg; break;
      case "open":
        u.tab6 = "";
        if (!canOpen(f.step, arg) && arg !== "line-liff-10")
          throw new Error("この画面は、いまの状態では開けません。");
        u.overlay = arg;
        break;
      case "close": u.overlay = ""; break;
      case "tab6": u.tab6 = arg as Ui["tab6"]; break;
      case "doc": u.viewed[arg] = true; u.modal = { kind: "doc", label: arg.split(":")[1] }; break;
      case "menu": u.modal = { kind: "menu", label: arg }; break;
      case "doc-close": u.modal = null; break;
      case "submit": {
        const now = new Date();
        u.acceptedAt = now.toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        await this.d.submit(u.qr, u.form);
        u.overlay = "line-liff-05";
        break;
      }
      case "contract":
        await this.d.event("contract_submit");
        u.overlay = "line-liff-13";
        break;
      case "reapply":
        await this.d.event("reapply");
        u.overlay = "line-liff-03";
        u.checked = {};
        break;
      case "ev": await this.d.event(arg as FlowEvent); break;
      case "demo": {
        const [k, v] = arg.split("=");
        if (k === "resume") await this.d.setDemo({ resume: v === "1" });
        else if (k === "menu") u.menuAlt = v === "alt";
        else await this.d.setDemo({ [k]: v } as Partial<Demo>);
        break;
      }
      case "ref": u.overlay = arg; break;
      case "ref-talk": if (!u.extra.includes(arg)) u.extra.push(arg); break;
      case "reset":
        await this.d.reset();
        this.ui = freshUi(); this.seenTalks = 0;
        break;
      case "none": break;
    }
    this.render();
    if (act === "friend-add" || act === "goto" || act === "open") {
      this.root.querySelector(".liff-scroll")?.scrollTo(0, 0);
    }
  }

  // ---- 描画 ----
  private chat(): string {
    const f = this.flow, u = this.ui;
    const msgs = f.talks.map((t) => talkCard(t, f.demo)).join("") +
      u.extra.map((id) => referenceTalk(id)).join("");
    const contracted = f.step === "contracted" || f.talks.some((t) => t.id === "line-talk-06");
    const kind = u.menuAlt ? "alt" : contracted ? "post" : "pre";
    const empty = !u.friended
      ? `<div class="chat-empty">LINEのトーク画面<br><small>友だち追加の前</small></div>`
      : msgs ? "" : `<div class="chat-empty"><small>お知らせはまだありません</small></div>`;
    return `<div class="chat"><div class="chat-head"><span class="back">‹</span><b>LINE公式アカウント</b><span class="chat-ico">≡</span></div><div class="chat-body">${empty}${msgs}</div>${
      u.friended
        ? `<div class="chat-bar"><span class="kbd">⌨</span><span>メニュー</span></div><div class="rm-wrap">${richMenu(kind)}${idTag("line-rich-01")}</div>`
        : ""
    }</div>`;
  }
  private liff(): string {
    const u = this.ui;
    let inner: string;
    if (u.overlay === "paydesign-01") {
      const s = SCREENS["paydesign-01"];
      inner = `<div class="liff-page">${idTag("paydesign-01")}<h2 class="liff-title">${esc(s.title)}</h2><div class="b-none">画面の項目・文言は${NONE}</div><div class="end-box"><b>申込から口座振替登録まで、体験はここまでです。</b><p>この画面は決済システム側の画面で、PDPLでは作りません。口座登録のあと、どの画面に戻るかは${NONE}。</p><button class="b-btn" data-act="reset">最初からやり直す</button></div></div>`;
    } else inner = liffBody(u.overlay, this.ctx());
    const s = SCREENS[u.overlay];
    return `<div class="liff"><div class="liff-bar"><button class="liff-x" data-act="close" aria-label="閉じる">✕</button><span class="liff-t"></span><span class="liff-dots">⋯</span></div><div class="liff-scroll">${inner}</div></div>`;
  }
  private qrCard(): string {
    return `<div class="qr-card"><b>店舗のQRコード</b><p>画面ではありません（紙など）。QR発行はpdpl-admin-03。読み取ると、LINEの中で画面（LIFF）が開きます。</p>${this.d.stores.map((s) => `<button class="qr-btn" data-act="qr" data-arg="${esc(s.code)}"><span class="qrbox">▦</span><span>${esc(s.name)}<small>架空の店舗</small></span></button>`).join("")}</div>`;
  }
  private panel(): string {
    const f = this.flow, u = this.ui, step: Step = this.flow.step;
    const cur = u.overlay || (f.talks.length ? f.talks[f.talks.length - 1].id : "");
    const s = cur ? SCREENS[cur] : null;
    const now = s
      ? `<div class="cp-now"><div class="cp-id">${esc(cur)}</div><div class="cp-t">${esc(s.title)}</div><div class="cp-m">${esc(s.sys)}　業務ID：${esc(s.bid)}${s.useProposed ? "　<em>用途は案</em>" : ""}</div></div>`
      : `<div class="cp-now"><div class="cp-id">LINEのトーク画面</div></div>`;
    let guide = "";
    const g = (t: string) => (guide += `<p class="cp-guide">${t}</p>`);
    const btn = (label: string, act: string, arg = "") =>
      `<button class="cp-btn" data-act="${act}" data-arg="${esc(arg)}">${esc(label)}</button>`;
    let merchant = "";
    const next = merchantNext[step];
    if (!u.qr) { guide += this.qrCard(); }
    else if (step === "new") {
      g(u.overlay ? "画面の案内に沿って進めます。" : "LIFFを開き直せます。");
      if (!u.overlay) guide += btn("申込の画面を開く（" + homeScreen("new") + "）", "goto", u.friended ? homeScreen("new") : "line-liff-01");
    } else if (step === "applied") g("審査中です。結果は、LINEのトークで知らされます（約3秒。画面の案内は「5分程度を目途」）。");
    else if (step === "hold") g("保留のままです。期限は決めずに待ち、物件確定には進めません。最初からやり直すと、別の結果も試せます。");
    else if (step === "rejected") g("審査結果は「利用できない」です。この先の流れは" + NONE + "。");
    else if (step === "amount_ng") {
      g("確定額が事前審査でOKの額を超えたためNGです。審査の番号を選んで申し込み直します。");
      merchant = merchantWindow("paysys-07", this.ctx());
      guide += btn("利用者が再申し込み画面（line-liff-11）を開く（開き方は" + NONE + "）", "open", "line-liff-11");
    } else if (step === "ready") g("LINEに届いた「支払い内容の確認のご案内」のボタンから開きます。");
    else if (step === "contracting") g("最終の審査中です（約3秒）。結果はLINEのトークで知らされます。");
    else if (step === "contract_ng") g("2回目の審査がNGです。契約しません。ほかの支払方法には切り替えません。");
    else if (step === "contracted") g("LINEに届いたお知らせのボタン「お支払い口座を登録する」から、口座振替の登録に進みます。");
    if (next) {
      g("加盟店の操作です。体験のため、ボタンで代わりに進めます。");
      merchant = merchantWindow(next.screen, this.ctx());
      merchant += `<button class="cp-btn main" data-act="ev" data-arg="${next.ev}">${esc(next.label)}</button>`;
    }
    const D = f.demo;
    const sw = (label: string, key: string, opts: [string, string][], cur: string) =>
      `<div class="cp-sw"><span>${label}</span>${opts.map(([v, l]) => `<button class="${cur === v ? "on" : ""}" data-act="demo" data-arg="${key}=${v}">${l}</button>`).join("")}</div>`;
    const sws =
      sw("申込時の審査結果", "screening", [["ok", "OK"], ["hold", "保留"], ["ng", "利用できない"]], D.screening) +
      sw("確定額の判定", "amount", [["ok", "OK"], ["over", "事前審査OKの額を超える"]], D.amount) +
      sw("契約時の審査（2回目）", "second", [["ok", "OK"], ["ng", "NG"]], D.second) +
      sw("手続き再開画面（line-liff-10）を挟む（資料では未決）", "resume", [["0", "挟まない"], ["1", "挟む"]], D.resume ? "1" : "0") +
      sw("リッチメニュー", "menu", [["rev9", "Rev.9の絵（契約前3・契約後4）"], ["alt", "別の案（3項目）"]], u.menuAlt ? "alt" : "rev9");
    const here = step;
    const doneIdx: Record<string, number> = {
      new: 3, applied: 4, result: 6, hold: 6, rejected: 6, invoice: 7, evidence: 8,
      amount_ok: 9, amount_ng: 9, ready: 11, contracting: 14, contracted: 16, contract_ng: 14,
    };
    let di = doneIdx[here] ?? 0;
    if (here === "new") {
      const k = flowSteps.findIndex((x) => x.id === u.overlay);
      di = k >= 0 ? k : u.qr ? 0 : -1;
    }
    const flowList = `<ol class="cp-flow">${flowSteps.map((x, i) => `<li class="${i <= di ? "done" : ""}"><code>${esc(x.id)}</code> ${esc(x.label)}</li>`).join("")}</ol>`;
    const notes = s && s.notes.length
      ? `<details class="cp-notes" open><summary>この画面の注記（実画面版の注記）</summary><ul>${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}${cur === "line-talk-04" ? "<li>ボタンの文言は2通り。この画面ではRev.9の文言を使い、もう1つは「内容を確認して進む」</li>" : ""}</ul></details>`
      : "";
    const ref = step === "contracted"
      ? `<div class="cp-sec"><h4>契約後の画面（参考。申込〜口座登録の範囲外）</h4>${btn("契約情報連携画面（line-liff-15）", "ref", "line-liff-15")}${btn("引き落とし状況確認画面（line-liff-17）", "ref", "line-liff-17")}${btn("バーチャル口座確認画面（line-liff-18）", "ref", "line-liff-18")}${btn("毎月のお知らせ（line-talk-08）を表示", "ref-talk", "line-talk-08")}${btn("引き落とし前のお知らせ（line-talk-07）を表示", "ref-talk", "line-talk-07")}</div>`
      : "";
    return `<aside class="panel-cp">${now}<div class="cp-sec"><h4>次にすること</h4>${guide}</div>${merchant ? `<div class="cp-sec"><h4>加盟店の操作</h4>${merchant}</div>` : ""}<div class="cp-sec"><h4>分岐の切り替え（体験用）</h4>${sws}</div>${ref}<div class="cp-sec"><h4>体験の流れ</h4>${flowList}</div>${notes}<div class="cp-sec">${btn("最初からやり直す", "reset")}</div></aside>`;
  }
  render() {
    const u = this.ui;
    this.root.innerHTML = `<div class="stage"><div class="phone"><div class="phone-notch"></div><div class="phone-screen">${this.chat()}${u.overlay ? this.liff() : ""}${u.sheet ? friendSheet() : ""}${u.modal ? (u.modal.kind === "doc" ? docModal(u.modal.label) : menuModal(u.modal.label)) : ""}${u.err ? `<div class="toast">${esc(u.err)}</div>` : ""}</div></div>${this.panel()}</div>`;
    const body = this.root.querySelector<HTMLElement>(".chat-body");
    if (body) body.scrollTop = body.scrollHeight;
    this.updateGate();
  }
}
