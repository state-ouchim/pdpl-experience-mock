// LINE実機のLIFF：画面だけを出す。トーク（本文・ボタン）は、LINEの本物のトークに届く。
import { SCREENS } from "./screens.ts";
import {
  canOpen, homeScreen, merchantNext, type Demo, type FlowEvent,
} from "./machine.ts";
import { type Ctx, esc, NONE, docModal, liffBody, merchantWindow } from "./ui.ts";
import type { ServerDriver } from "./server-driver.ts";

export type LiffIO = {
  entry: string; // 店舗コード（QRから）
  friend: boolean;
  requestFriendship(): Promise<boolean>; // 友だち追加の画面を出し、追加済みか返す
  closeWindow(): void;
  startScreen: string | null; // トークのボタンから開いた画面（?s=）
  storeName(code: string): string;
  friendUrl: string;
};

const NOTICE: Record<string, string> = {
  simulated: "プレビュー", pending: "送信待ち", retrying: "再送待ち",
  accepted: "LINEのAPIが受付済み（端末への配信・既読は未確認）", failed: "失敗",
  configuration_required: "通知の設定待ち",
};

export class LiffApp {
  screen = "";
  private form: Record<string, string> = {};
  private checked: Record<string, boolean> = {};
  private viewed: Record<string, boolean> = {};
  private tab6: "" | "ok" | "hold" | "ng" = "";
  private plan = "";
  private modal = "";
  private err = "";
  private acceptedAt = "";
  private friend: boolean;
  private entry: string;
  constructor(private root: HTMLElement, private d: ServerDriver, private io: LiffIO) {
    this.friend = io.friend;
    this.entry = io.entry;
    d.onChange(() => this.render());
    root.addEventListener("click", (e) => this.click(e));
    root.addEventListener("input", (e) => this.input(e));
    root.addEventListener("change", (e) => this.input(e));
    this.screen = this.pick();
    this.render();
  }
  private pick(): string {
    const f = this.d.flow();
    if (f.step === "new") {
      if (!this.entry && !this.d.storeId) return "";
      return this.friend ? (f.talks.length ? "line-liff-03" : "line-liff-02") : "line-liff-01";
    }
    const want = this.io.startScreen;
    if (want && canOpen(f.step, want)) return want;
    return homeScreen(f.step, f.demo.resume);
  }
  private store() {
    const code = this.entry || this.d.stores.find((s) => s.code && this.d.storeId && s.code.startsWith(this.d.storeId))?.code || "";
    return this.io.storeName(code);
  }
  private ctx(): Ctx {
    return {
      form: this.form, store: this.store(), demo: this.d.flow().demo, checked: this.checked,
      viewed: this.viewed,
      tab6: this.tab6 || (this.d.flow().step === "rejected" ? "ng" : this.d.flow().step === "hold" ? "hold" : "ok"), plan: this.plan, acceptedAt: this.acceptedAt,
    };
  }
  private input(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.dataset.field === "plan") this.plan = t.value;
    else if (t.dataset.field) this.form[t.dataset.field] = t.value;
    if (t.dataset.chk) { this.checked[t.dataset.chk] = t.checked; this.gate(); }
  }
  private gate() {
    this.root.querySelectorAll<HTMLButtonElement>("button[data-gate]").forEach((b) => {
      const sid = b.dataset.gate!;
      const need = SCREENS[sid].blocks.filter((x) => x.k === "lk").length;
      const seen = Object.keys(this.viewed).filter((k) => k.startsWith(sid + ":")).length;
      b.disabled = !(this.checked[sid + ":chk"] && seen >= need);
    });
  }
  private async click(e: Event) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el) return;
    this.err = "";
    try { await this.act(el.dataset.act!, el.dataset.arg ?? ""); }
    catch (err) { this.err = (err as Error).message; }
    this.render();
  }
  private async act(act: string, arg: string) {
    switch (act) {
      case "friend-open": {
        const ok = await this.io.requestFriendship();
        if (!ok) throw new Error("友だち追加は完了していません。もう一度お試しください。");
        await this.d.friendAdd(this.entry);
        this.friend = true;
        this.screen = "line-liff-02";
        break;
      }
      case "goto": this.screen = arg; break;
      case "close": this.io.closeWindow(); break;
      case "tab6": this.tab6 = arg as typeof this.tab6; break;
      case "doc": this.viewed[arg] = true; this.modal = arg.split(":")[1]; break;
      case "doc-close": this.modal = ""; break;
      case "submit": {
        this.acceptedAt = new Date().toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        await this.d.submit(this.entry, this.form);
        this.screen = "line-liff-05";
        break;
      }
      case "contract":
        await this.d.event("contract_submit");
        this.screen = "line-liff-13";
        break;
      case "reapply":
        await this.d.event("reapply");
        this.checked = {};
        this.screen = "line-liff-03";
        break;
      case "ev": await this.d.event(arg as FlowEvent); break;
      case "open": this.screen = arg; break;
      case "demo": {
        const [k, v] = arg.split("=");
        await this.d.setDemo({ [k]: k === "resume" ? v === "1" : v } as Partial<Demo>);
        break;
      }
      case "reset":
        await this.d.reset();
        this.form = {}; this.checked = {}; this.plan = "";
        this.screen = this.friend ? "line-liff-02" : "line-liff-01";
        break;
    }
    window.scrollTo(0, 0);
  }
  private xp(): string {
    const f = this.d.flow(), step = f.step, D = f.demo;
    const btn = (label: string, act: string, arg = "", main = false) =>
      `<button class="cp-btn${main ? " main" : ""}" data-act="${act}" data-arg="${esc(arg)}">${esc(label)}</button>`;
    const sw = (label: string, key: string, opts: [string, string][], cur: string) =>
      `<div class="cp-sw"><span>${label}</span>${opts.map(([v, l]) => `<button class="${cur === v ? "on" : ""}" data-act="demo" data-arg="${key}=${v}">${l}</button>`).join("")}</div>`;
    let hint = "";
    if (step === "applied") hint = "審査中です。結果は、LINEのトークに届きます（約3秒）。LINEのトーク画面に戻ってください。";
    else if (step === "contracting") hint = "最終の審査中です。結果は、LINEのトークに届きます（約3秒）。";
    else if (step === "hold") hint = "保留のままです。期限は決めずに待ち、物件確定には進めません。";
    else if (step === "rejected") hint = "審査結果は「利用できない」です。この先の流れは" + NONE + "。";
    else if (step === "contract_ng") hint = "2回目の審査がNGです。契約しません。ほかの支払方法には切り替えません。";
    else if (step === "ready") hint = "LINEのトークに届いた「支払い内容の確認のご案内」のボタンから続きを開きます。";
    else if (step === "contracted") hint = "LINEのトークに届いた「契約成立のお知らせ」のボタンから、書面の確認と口座振替の登録に進みます。";
    let merchant = "";
    const next = merchantNext[step];
    if (next) merchant = merchantWindow(next.screen, this.ctx()) + btn(next.label, "ev", next.ev, true);
    else if (step === "amount_ng")
      merchant = merchantWindow("paysys-07", this.ctx()) + btn("利用者が再申し込み画面（line-liff-11）を開く", "open", "line-liff-11");
    const notes = SCREENS[this.screen]?.notes ?? [];
    const sws =
      sw("申込時の審査結果", "screening", [["ok", "OK"], ["hold", "保留"], ["ng", "利用できない"]], D.screening) +
      sw("確定額の判定", "amount", [["ok", "OK"], ["over", "事前審査OKの額を超える"]], D.amount) +
      sw("契約時の審査（2回目）", "second", [["ok", "OK"], ["ng", "NG"]], D.second) +
      sw("手続き再開画面（line-liff-10）を挟む（資料では未決）", "resume", [["0", "挟まない"], ["1", "挟む"]], D.resume ? "1" : "0");
    const notices = this.d.notices.length
      ? `<ul>${this.d.notices.map((n) => `<li><code>${esc(n.talk_id)}</code> ${esc(NOTICE[n.status] ?? n.status)}</li>`).join("")}</ul>`
      : "<p class=\"none\">まだ送っていません</p>";
    return `<details class="xp" open><summary>体験用の操作（モック用。資料にはない機能）</summary>${hint ? `<p class="cp-guide">${esc(hint)}</p>` : ""}${merchant ? `<h4>加盟店の操作（体験のため、ボタンで代わりに進めます）</h4>${merchant}` : ""}<h4>分岐の切り替え</h4>${sws}<h4>LINEのトーク通知</h4>${notices}${notes.length ? `<h4>この画面の注記（実画面版の注記）</h4><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}${btn("最初からやり直す", "reset")}</details>`;
  }
  render() {
    let body: string;
    if (!this.screen) {
      body = `<div class="liff-page"><h2 class="liff-title">店舗のQRから開いてください</h2><p class="b-para">店舗のQRコードを読み取ると、申込の画面が開きます。</p></div>`;
    } else if (this.screen === "paydesign-01") {
      const s = SCREENS["paydesign-01"];
      body = `<div class="liff-page"><span class="idtag">paydesign-01</span><h2 class="liff-title">${esc(s.title)}</h2><div class="b-none">画面の項目・文言は${NONE}</div><div class="end-box"><b>申込から口座振替登録まで、体験はここまでです。</b><p>この画面は決済システム側の画面で、PDPLでは作りません。口座登録のあと、どの画面に戻るかは${NONE}。</p></div></div>`;
    } else body = liffBody(this.screen, this.ctx());
    this.root.innerHTML = `<div class="liffonly">${body}${this.err ? `<div class="toast static">${esc(this.err)}</div>` : ""}${this.xp()}${this.modal ? docModal(this.modal) : ""}</div>`;
    this.gate();
  }
}
