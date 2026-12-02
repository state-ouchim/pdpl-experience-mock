// 画面の描画（HTML文字列）。ブラウザ単体版・リハーサル・LIFFで同じものを使う。
// styleの直書きはしない（Workerの CSP は style-src 'self'）。
import { SCREENS, type Block } from "./screens.ts";
import type { Demo, Talk } from "./machine.ts";

export const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const br = (v: string) => esc(v).replace(/\n/g, "<br>");

export const NONE = "資料に記載なし";
export const EXAMPLE = {
  amount: "349,200円",
  times: "24回",
}; // Rev.9の審査結果トークの例の値

export type Ctx = {
  form: Record<string, string>;
  store: string; // 店舗名（架空）
  demo: Demo;
  checked: Record<string, boolean>;
  viewed: Record<string, boolean>;
  tab6?: "ok" | "hold" | "ng";
  plan?: string;
  acceptedAt?: string;
};

export const idTag = (id: string) => `<span class="idtag">${esc(id)}</span>`;

const dbtn = (label: string, act = "", arg = "") =>
  `<button class="b-dbtn" ${act ? `data-act="${act}" data-arg="${esc(arg)}"` : ""}>〈${esc(label)}〉<small>ボタンがあることだけ資料にあり、文言は${NONE}</small></button>`;

function none(l: string) {
  return `<div class="b-none">${esc(l)}</div>`;
}
function lines(text: string) {
  const [head, ...rest] = text.split("\n");
  return { head, rest };
}

// 表示欄の値。資料にある値だけ入れ、ほかは「資料に記載なし」
function dispValue(sid: string, label: string, ctx: Ctx): string {
  if (sid === "line-liff-06") {
    if (label === "利用できる金額") return `${EXAMPLE.amount}<em>例</em>`;
    if (label === "支払回数") return `${EXAMPLE.times}<em>例</em>`;
    if (label === "有効期限") return "承認日から3か月";
  }
  if (sid === "line-liff-01" && label === "店舗名") return esc(ctx.store);
  if (sid === "line-liff-05" && label === "店舗") return esc(ctx.store);
  if (sid === "line-liff-05" && label === "受付日時") return esc(ctx.acceptedAt || "");
  if (sid === "line-liff-04" && label === "店舗") return esc(ctx.store);
  if (sid === "line-liff-12" && label === "加盟店名") return esc(ctx.store.split(" ")[0] || "");
  if (sid === "line-liff-12" && label === "2回目以降（×23）") return `<span class="none">${NONE}</span>`;
  return `<span class="none">${NONE}</span>`;
}

function renderBlocks(sid: string, ctx: Ctx, blocks: Block[]): string {
  let html = "";
  for (const b of blocks) {
    switch (b.k) {
      case "para":
        html += `<p class="b-para">${br(b.l!)}</p>`;
        break;
      case "sh":
        html += `<h3 class="b-sh">${esc(b.l)}</h3>`;
        break;
      case "fld":
        if (sid === "line-liff-12") {
          html += `<label class="b-fld"><span>${esc(b.l)}</span><select data-field="plan"><option value="">選択してください</option><option value="24回（例）"${ctx.plan ? " selected" : ""}>24回（例）</option></select><small>選べる回数の一覧は${NONE}（選べる回数は加盟店ごと、最大36回）</small></label>`;
        } else
          html += `<label class="b-fld"><span>${esc(b.l)}</span><input data-field="${esc(b.l)}" value="${esc(ctx.form[b.l!] || "")}" autocomplete="off"></label>`;
        break;
      case "disp": {
        if (sid === "line-liff-04" && b.l === "入力した内容") {
          const ent = Object.entries(ctx.form);
          html += `<div class="b-disp col"><span>${esc(b.l)}</span>${
            ent.length
              ? `<dl class="b-kv">${ent.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`
              : `<b class="none">（入力なし）</b>`
          }</div>`;
        } else if (sid === "line-liff-15" && b.l === "契約書面（PDF）") {
          html += `<div class="b-disp"><span>${esc(b.l)}</span><button class="b-link" data-act="goto" data-arg="line-pdf-01">開く（line-pdf-01）</button></div>`;
        } else if (sid === "line-liff-03") {
          html += `<div class="b-disp col"><span>${esc(b.l)}</span><b class="none">${esc(b.x!)}（値は${NONE}）</b></div>`;
        } else
          html += `<div class="b-disp"><span>${esc(b.l)}</span><b>${dispValue(sid, b.l!, ctx)}</b></div>`;
        break;
      }
      case "chk": {
        const id = sid + ":chk";
        html += `<label class="b-chk"><input type="checkbox" data-chk="${id}"${ctx.checked[id] ? " checked" : ""}><span>${esc(b.l)}</span></label>`;
        break;
      }
      case "lk": {
        const id = sid + ":" + b.l;
        html += `<button class="b-lk${ctx.viewed[id] ? " seen" : ""}" data-act="doc" data-arg="${esc(id)}">${esc(b.l)}</button>`;
        break;
      }
      case "btn": {
        const [act, arg, need] = buttonAction(sid, b.l!);
        html += `<button class="b-btn" data-act="${act}" data-arg="${esc(arg)}"${need === "gate" ? ` data-gate="${sid}"` : ""}>${esc(b.l)}</button>`;
        break;
      }
      case "dbtn": {
        const [act, arg] = buttonAction(sid, b.l!);
        html += dbtn(b.l!, act === "none" ? "" : act, arg);
        break;
      }
      case "tabs":
        break; // 画面ごとに個別
      case "ls":
        html += `<ul class="b-ls">${b.items!.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
        break;
      case "none":
        html += none(b.l!);
        break;
    }
  }
  return html;
}

// [action, arg, 'gate'?]
export function buttonAction(sid: string, label: string): [string, string, string?] {
  switch (sid) {
    case "line-liff-01":
      return ["friend-open", ""];
    case "line-liff-02":
      return ["goto", "line-liff-03", "gate"];
    case "line-liff-03":
      return ["goto", "line-liff-04"];
    case "line-liff-04":
      return ["submit", ""];
    case "line-liff-05":
      return ["close", ""];
    case "line-liff-12":
      return ["goto", "line-liff-14"];
    case "line-liff-14":
      return ["contract", ""];
    case "line-liff-16":
      return ["goto", "paydesign-01"];
  }
  void label;
  return ["none", ""];
}

// 画面の下に出す「体験用」ボタン（資料にボタン名がない画面の次への進み方）
export function experienceButtons(sid: string, demo: Demo): string {
  const btn = (label: string, act: string, arg: string) =>
    `<button class="exp-btn" data-act="${act}" data-arg="${arg}">体験用：${esc(label)}</button>`;
  switch (sid) {
    case "line-liff-10":
      return btn("回数選択の画面（line-liff-12）へ進む", "goto", "line-liff-12");
    case "line-liff-11":
      return btn("申込の入力画面（line-liff-03）へ戻る。戻り先は" + NONE, "reapply", "");
    default:
      void demo;
      return "";
  }
}

export function liffBody(sid: string, ctx: Ctx): string {
  const s = SCREENS[sid];
  if (!s) return none("この画面は" + NONE);
  let inner = "";
  if (sid === "line-liff-01") {
    const blocks = s.blocks.slice(
      0,
      s.blocks.findIndex((b) => b.k === "sh"),
    );
    inner = renderBlocks(sid, ctx, blocks);
  } else if (sid === "line-liff-06") {
    const t = ctx.tab6 || "ok";
    const tabs: [string, string][] = [
      ["ok", "OK"],
      ["hold", "確認中"],
      ["ng", "利用できない"],
    ];
    inner = `<div class="b-tabs">${tabs.map(([k, l]) => `<button data-act="tab6" data-arg="${k}" class="${t === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    if (t === "ok")
      inner += renderBlocks(sid, ctx, s.blocks.filter((b) => b.k === "disp"));
    else inner += none("表示する文言・項目は" + NONE);
  } else if (sid === "line-liff-08") {
    inner = `<div class="b-tabs"><button class="on">確認中</button></div>` + none("表示する文言・項目は" + NONE);
  } else if (sid === "line-liff-12") {
    inner = renderBlocks(sid, ctx, s.blocks);
  } else {
    inner = renderBlocks(sid, ctx, s.blocks);
  }
  return `<div class="liff-page">${idTag(sid)}<h2 class="liff-title">${esc(s.title)}</h2>${inner}${experienceButtons(sid, ctx.demo)}</div>`;
}

export function friendSheet(): string {
  const s = SCREENS["line-liff-01"];
  const i = s.blocks.findIndex((b) => b.k === "sh");
  const rest = s.blocks.slice(i + 1);
  return `<div class="sheet"><div class="sheet-head">${esc(s.blocks[i].l)}</div>${rest
    .map((b) =>
      b.k === "para"
        ? `<p class="sheet-name">${esc(b.l)}</p>`
        : `<button class="sheet-btn ${b.l === "追加する" ? "go" : ""}" data-act="${b.l === "追加する" ? "friend-add" : "friend-cancel"}">${esc(b.l)}</button>`,
    )
    .join("")}</div>`;
}

export function docModal(label: string): string {
  return `<div class="modal"><div class="modal-box"><h3>${esc(label)}</h3><p class="none">全文の中身は${NONE}</p><button class="b-btn" data-act="doc-close">閉じる</button></div></div>`;
}

// トーク通知（吹き出し＋ボタン）
export function talkCard(t: Talk, demo: Demo): string {
  const s = SCREENS[t.id];
  const isNg = t.variant === "ng";
  let body = "";
  let buttons = "";
  const bub = s.blocks.find((b) => b.k === "bub");
  const ex = bub && /\d{3},\d{3}円/.test(bub.l!);
  if (bub && !isNg) {
    const { head, rest } = lines(bub.l!);
    body = `<div class="bub">${rest.length ? `<div class="bub-h">${esc(head)}</div>` : ""}${
      rest.length
        ? `<div class="bub-t">${esc(rest[0])}</div>${rest.slice(1).map((r) => `<p>${esc(r)}</p>`).join("")}`
        : `<p>${esc(head)}</p>`
    }</div>${ex ? `<div class="bub-ex">数字は例</div>` : ""}`;
  } else {
    body = `<div class="bub none">お知らせの本文は${NONE}</div>`;
  }
  const open = (label: string, target: string) =>
    `<button class="bub-btn" data-act="open" data-arg="${target}">${esc(label)}</button>`;
  if (t.id === "line-talk-01") buttons = open("審査結果を見る", "line-liff-06");
  else if (t.id === "line-talk-02")
    buttons = `<button class="bub-btn dashed" data-act="open" data-arg="line-liff-08">〈ボタン〉<small>文言は${NONE}</small></button>`;
  else if (t.id === "line-talk-04")
    buttons = open("契約条件を確認して手続きに進む", demo.resume ? "line-liff-10" : "line-liff-12");
  else if (t.id === "line-talk-06")
    buttons =
      open("契約内容・書面を見る", "line-liff-15") +
      open("お支払い口座を登録する", "line-liff-16");
  return `<div class="msg"><div class="msg-name">LINE公式アカウント</div>${body}${buttons ? `<div class="bub-btns">${buttons}</div>` : ""}${idTag(t.id)}</div>`;
}

// 契約後（参考）のトーク通知。本文は資料に記載なし
export function referenceTalk(id: string): string {
  const s = SCREENS[id];
  let h = "";
  for (const b of s.blocks) {
    if (b.k === "sh") h += `<div class="bub-h">${esc(b.l)}</div>`;
    else if (b.k === "ls") h += `<ul class="b-ls">${b.items!.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
    else if (b.k === "none") h += `<p class="none">${esc(b.l)}</p>`;
  }
  const btns = s.blocks
    .filter((b) => b.k === "dbtn")
    .map(
      (b) =>
        `<button class="bub-btn dashed" data-act="open" data-arg="line-liff-17">〈${esc(b.l)}〉<small>文言は${NONE}</small></button>`,
    )
    .join("");
  return `<div class="msg"><div class="msg-name">LINE公式アカウント</div><div class="bub">${h}</div>${btns ? `<div class="bub-btns">${btns}</div>` : ""}${idTag(id)}</div>`;
}

// リッチメニュー（トーク画面の下）
export function richMenu(kind: "pre" | "post" | "alt"): string {
  const s = SCREENS["line-rich-01"];
  const rms = s.blocks.filter((b) => b.k === "rm");
  const cellBtn = (key: string, label: string, ph = false) =>
    `<button class="rm-cell ${ph ? "ph" : ""}" data-act="menu" data-arg="${esc(label)}">${esc(label)}</button>`;
  if (kind === "pre" || kind === "alt") {
    const rm = kind === "pre" ? rms[0] : rms[2];
    return `<div class="rm rm-3">${rm.cells!.map((c) => cellBtn(c[0], c[1])).join("")}</div>${rm.cap ? `<div class="rm-cap">${esc(rm.cap)}</div>` : ""}`;
  }
  const rm = rms[1];
  const c = Object.fromEntries(rm.cells!.map((x) => [x[0], x]));
  return `<div class="rm rm-after">${cellBtn("doc", c.doc[1], true)}${cellBtn("acct", c.acct[1])}${cellBtn("faq", c.faq[1])}${cellBtn("inq", c.inq[1])}<div class="rm-wide">${cellBtn("pay", c.pay[1])}</div></div>`;
}

export function menuModal(label: string): string {
  return `<div class="modal"><div class="modal-box"><h3>${esc(label)}</h3><p class="none">リンク先（共通LIFF：line-liff-22〜26、07）の画面の中は${NONE}</p><button class="b-btn" data-act="doc-close">閉じる</button></div></div>`;
}

// 加盟店（Paysys）の画面。中身が資料にない画面は作り込まない
export function merchantWindow(sid: string, ctx: Ctx): string {
  const s = SCREENS[sid];
  if (!s) return "";
  const body = renderBlocks(sid, ctx, s.blocks);
  return `<div class="mwin"><div class="mwin-bar"><span class="mwin-dots"><i></i><i></i><i></i></span><span class="mwin-title">PaySys（加盟店の管理画面）</span>${idTag(sid)}</div><div class="mwin-body"><h3 class="mwin-h">${esc(s.title)}</h3>${body}</div></div>`;
}

export const flowSteps: { id: string; label: string }[] = [
  { id: "line-liff-01", label: "申込入口・友だち追加" },
  { id: "line-liff-02", label: "規約・同意" },
  { id: "line-liff-03", label: "ユーザー情報入力" },
  { id: "line-liff-04", label: "入力内容の確認" },
  { id: "line-liff-05", label: "申込時審査受付完了" },
  { id: "line-talk-01", label: "審査結果のお知らせ（保留は line-talk-02・line-liff-08）" },
  { id: "line-liff-06", label: "審査結果確認" },
  { id: "paysys-03", label: "（加盟店）請求作成" },
  { id: "paysys-04", label: "（加盟店）エビデンスのアップロード" },
  { id: "paysys-05", label: "（加盟店）金額確定" },
  { id: "paysys-06", label: "（加盟店）契約確定" },
  { id: "line-talk-04", label: "支払い内容の確認のご案内" },
  { id: "line-liff-12", label: "最終支払いパターン確認" },
  { id: "line-liff-14", label: "契約合意" },
  { id: "line-liff-13", label: "契約申し込み完了（最終の審査中）" },
  { id: "line-talk-06", label: "契約成立のお知らせ（NGは line-talk-05）" },
  { id: "line-liff-16", label: "口座振替申し込み" },
  { id: "paydesign-01", label: "ネット口座振替受付サービス" },
];

