import liff from "@line/liff";
import QRCode from "qrcode";
import { config, stores, liffUrl } from "./config.ts";
import "./style.css";
import { bootFlow } from "./flow/boot.ts";

type Data = Record<string, any>;
const root = document.querySelector<HTMLDivElement>("#app")!;
const pagePath = location.pathname.replace(/\/$/, "") || "/";
const rehearsal = pagePath === "/rehearsal";
const center = pagePath === "/center";
let centerMode = "live";
let state: Data | null = null,
  adminState: Data | null = null,
  busy = false,
  ready = false,
  error = "",
  selectedApp = "",
  timer: number | undefined;
let entry = "",
  income = "500",
  person = "sample-one",
  friend = false,
  requestKey = crypto.randomUUID();
let adminPass = "";
let feedback = "";
const e = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const amount = (v: number) => v.toLocaleString("ja-JP");
const time = (v: string) =>
  new Date(v).toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const storeOf = (id: string) => stores.find((s) => s.id === id);
const nameOf = (id: string) => {
  const s = storeOf(id);
  return s ? `${s.merchant} ${s.name}` : "店舗不明";
};
const label: Record<string, string> = {
  screening: "審査中",
  approved: "審査完了",
  pending: "通知待ち",
  retrying: "再送待ち",
  accepted: "LINE API受付済み",
  failed: "通知失敗",
  simulated: "通知プレビュー",
  configuration_required: "通知設定待ち",
};
function prefix() {
  return rehearsal || (center && centerMode === "rehearsal")
    ? "/api/rehearsal"
    : "/api";
}
async function api(path: string, body?: Data) {
  const response = await fetch(prefix() + path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(data.error || "接続できませんでした。"), {
      status: response.status,
    });
  return data;
}
const badge = (text: string, kind = "") =>
  `<span class="badge ${kind}">${e(text)}</span>`;
function shell(title: string, subtitle: string, content: string) {
  root.innerHTML = `<header><a href="/" class="brand"><span class="brand-mark">P</span><span>PDPL <small>EXPERIENCE DEMO</small></span></a><nav><a href="/" ${pagePath === "/" ? 'aria-current="page"' : ""}>店舗QR</a><a href="/center" ${center ? 'aria-current="page"' : ""}>センター</a></nav></header><main class="${center ? "wide" : ""}"><div class="page-title"><div><p class="eyebrow">${center ? "CENTER CONSOLE" : rehearsal ? "REHEARSAL" : "LINE × CENTER"}</p><h1>${title}</h1><p class="sub">${subtitle}</p></div>${badge(rehearsal || centerMode === "rehearsal" ? "リハーサル" : "開発用デモ", "neutral")}</div><div class="notice">架空の店舗・テスト年収による検証です。実際の審査・借入れ・契約は発生しません。</div>${error ? `<div role="alert" class="error">${e(error)}</div>` : ""}${feedback ? `<div role="status" class="success-notice">${e(feedback)}</div>` : ""}${content}<footer>ペイメントフォー PDPL｜通信と体験を確認する試作品</footer></main>`;
  bind();
}
function landing() {
  shell(
    "店舗のQRひとつで、申込へ。",
    "友だち追加から口座振替の登録まで、同じ画面とLINEのトークで進められます。",
    `<section id="store-qr"><h2>診断する店舗のQRを読み取る</h2><p>LINEで店舗の画面を開き、未追加の場合はサブウィンドウで友だち追加します。そのまま、申込から口座振替の登録までの画面（資料に書かれている画面）に進めます。</p><p class="muted">友だち追加時にLINEユーザーIDをPDPLへ登録します。店舗・入力内容・申込は、申込を送信した時点で保存します。検証データは最終登録・診断から7日後に削除します。</p><div class="store-grid">${stores.map((s, i) => `<article class="store-card ${s.color}"><div class="store-top"><span class="store-icon">${i === 0 ? "A" : "B"}</span><span>架空の加盟店 ${i + 1}</span></div><h2>${s.merchant}<span>${s.name}</span></h2><div class="qr" id="qr-${s.id}" role="img" aria-label="${s.merchant} ${s.name}の店舗QR"></div><p class="qr-caption">友だち追加・診断に使う店舗専用QR</p>${config.liffId ? `<a class="button" href="${liffUrl("?entry=" + s.code)}">LINEで店舗の診断フォームを開く ↗</a>` : badge("LINE接続を設定中")}<a class="text-link" href="/rehearsal?entry=${s.code}">PCでリハーサルする（トークも画面も見られる）→</a></article>`).join("")}</div></section><section class="panel intro"><h2>定例で見せる3つの画面</h2><div class="steps"><div><b>01</b><h3>利用者のスマートフォン</h3><p>店舗QR → 友だち追加 → 規約・同意 → 入力 → 申込 → LINEで結果を受信 → 契約 → 口座振替の登録</p></div><div><b>02</b><h3>センターの確認画面</h3><p>友だち登録した利用者と、診断まで進んだ利用者を確認</p></div><div><b>03</b><h3>別店舗での申込</h3><p>別店舗のQRだけを読み取り、店舗ごとの審査結果を確認</p></div></div><a class="button secondary" href="/center">センターを開く →</a></section><p class="muted scope">実際につなぐ：LINE認証・DB保存・Messaging API通知<br>模擬処理：杯王の審査・Paysysの加盟店の操作（体験用の切り替えで決めた結果を、約3秒後に返す／ボタンで代わりに進める）</p>`,
  );
  const codes = [
    ...stores.map((s) => ({
      id: "qr-" + s.id,
      url: liffUrl("?entry=" + s.code),
    })),
  ];
  for (const code of codes) {
    const target = document.getElementById(code.id)!;
    if (!code.url) {
      target.textContent = "QR発行準備中";
      continue;
    }
    QRCode.toString(code.url, {
      type: "svg",
      margin: 2,
      errorCorrectionLevel: "M",
    })
      .then((svg) => {
        target.innerHTML = svg;
      })
      .catch(() => {
        target.textContent = "QRを表示できません。リンクから開いてください。";
      });
  }
}
function userRender() {
  const store = stores.find((s) => s.code === entry);
  const applications = state?.applications ?? [];
  const result = applications.find((a: Data) => a.id === selectedApp);
  let content = "";
  if (!ready)
    content =
      '<section class="panel loading"><div class="spinner"></div><h2>LINEとの接続を準備しています</h2><p>そのままお待ちください。</p></section>';
  else if (!state) {
    content = `<section class="panel user-panel"><h2>接続を確認してください</h2><p>店舗QRから診断フォームを開きます。接続できなかった場合は画面を開き直してください。</p><button id="retryConnection">接続をやり直す</button><a class="text-link" href="/">QRの案内へ戻る</a></section>`;
  } else if (result) {
    content = `<section class="panel result"><p class="eyebrow">APPLICATION ${e(result.id.slice(0, 8))}</p><h2>${e(nameOf(result.store_id))}</h2>${badge(label[result.status], result.status === "approved" ? "success" : "pending")}<div class="result-amount">${result.status === "approved" ? `<small>利用可能額（テスト結果）</small><strong>${amount(result.amount)}<span>円</span></strong>` : '<div class="spinner"></div><h3>利用可能額を診断しています</h3><p>約3秒で完了します。画面を閉じても処理は続きます。</p>'}</div>${result.status === "approved" ? `<p>杯王スタブから返された固定の結果です。<br>実際の利用・借入れはできません。</p><p class="muted">${e(label[result.notification] || "通知準備中")}${result.notification === "accepted" ? "（端末への配信・既読は未確認）" : ""}</p>` : ""}<dl class="detail"><div><dt>診断時の検証用年収</dt><dd>${amount(result.income / 10000)}万円</dd></div><div><dt>診断受付日時</dt><dd>${time(result.created_at)}</dd></div></dl><button class="secondary" id="allResults">すべての診断結果を見る</button></section>`;
  } else {
    content = `<div class="user-bar"><span>${e(state.user.name)} さん</span>${badge(state.user.friend ? "友だち追加済み" : "友だち確認待ち", state.user.friend ? "success" : "pending")}</div>`;
    if (store) {
      content += `<section class="panel user-panel"><div class="store-context"><small>今回の診断店舗</small><h2>${store.merchant} ${store.name}</h2><p>この店舗で利用可能額を調べ、物件探しの参考にできます。</p></div>${!state.user.friend ? `<h2>友だち追加して診断へ進む</h2><p>友だち追加時にLINEユーザーIDをPDPLへ登録します。年収や診断はまだ保存しません。</p>${rehearsal ? '<button id="friendAdd">友だち追加を再現する</button>' : friendshipAvailable() ? '<button class="line" id="friendAdd">友だち追加・ブロック解除</button>' : `<p>この環境では友だち追加のサブウィンドウを利用できません。LINEでこの店舗の画面を開いてください。</p><a class="button line" href="${liffUrl("?entry=" + encodeURIComponent(entry))}">LINEで開く</a><a class="text-link" href="${config.friendUrl}" target="_blank" rel="noopener">公式アカウントから追加する ↗</a>`}<button class="secondary" id="refreshFriend">友だち状態を再確認する</button><p class="muted">サブウィンドウを閉じるとこの画面に戻ります。追加しなかった場合も、後からやり直せます。</p>` : `<h2>利用可能額を診断する</h2><p>年収は架空の値でお試しください。どの値でも結果は50万円です。</p><p class="muted">友だち登録済みの利用者に、送信時にLINEの表示名・店舗・検証用年収を追加保存します。検証データは最後の診断から7日後に削除します。</p><form id="applicationForm"><label for="income">検証用の年収</label><div class="income"><input id="income" type="number" inputmode="numeric" min="0" max="10000" step="1" value="${e(income)}" required><span>万円</span></div><div class="notification-preview"><small>${rehearsal ? "通知のプレビュー（実送信なし）" : "このLINEアカウントに届く通知"}</small><p>【PDPL 検証用】<br>${store.merchant} ${store.name}の模擬審査が完了しました。<br>利用可能額：500,000円（固定のテスト結果）<br>実際のお借入れ・契約は発生しません。<br>申込番号・結果確認リンク</p></div><label class="check"><input id="consent" type="checkbox" required>LINEの表示名・ユーザーID・店舗・検証用年収の保存と、このLINEアカウントへの上記の結果通知に同意します。</label><button type="submit" ${busy ? "disabled" : ""}>${busy ? "送信中…" : "診断する（テスト）"}</button></form>`}</section>`;
    }
    if (!entry)
      content += `<section class="panel"><div class="section-heading"><h2>あなたの診断結果</h2><span>${applications.length}件</span></div><p class="muted">店舗ごとの申込を残します。別店舗の結果で上書きされません。</p>${applications.length ? `<div class="application-list">${applications.map((a: Data) => `<button class="application-item" data-result="${e(a.id)}"><div><strong>${e(nameOf(a.store_id))}</strong><small>${time(a.created_at)} · ${e(a.id.slice(0, 8))}</small></div><div>${badge(label[a.status], a.status === "approved" ? "success" : "pending")}<b>${a.status === "approved" ? amount(a.amount) + "円" : "結果待ち"} →</b></div></button>`).join("")}</div><p class="muted">各申込の金額を合算して利用できることを示すものではありません。</p>` : '<div class="empty">まだ申込はありません。<br>店舗のQRから模擬審査を始められます。</div>'}</section>`;
    if (entry)
      content += `<button class="secondary" id="allResults">過去の診断結果を見る</button>`;
    if (rehearsal)
      content += `<section class="panel"><h2>別の店舗でも試す</h2><div class="inline-actions">${stores.map((s) => `<a class="button secondary" href="/rehearsal?entry=${s.code}">${s.merchant} ${s.name} →</a>`).join("")}</div></section>`;
  }
  if (rehearsal && ready && state)
    content += `<details class="panel rehearsal-settings"><summary>リハーサルの設定</summary><label>架空の利用者<select id="person"><option value="sample-one" ${person === "sample-one" ? "selected" : ""}>三野輪（架空デモ）</option><option value="sample-two" ${person === "sample-two" ? "selected" : ""}>田中（架空デモ）</option></select></label><label class="check"><input id="initialFriend" type="checkbox" ${friend ? "checked" : ""}>友だち追加済み</label><p class="muted">設定変更時に模擬認証をやり直します。実際のLINEには送信しません。</p></details>`;
  shell(
    rehearsal ? "極度額診断のリハーサル" : "利用可能額を調べる",
    rehearsal
      ? "LINEを使わず、年収入力から利用可能額の確認まで体験できます。"
      : "物件探しの前に、店舗ごとの診断結果を確認できます。",
    content,
  );
}
function centerRender() {
  if (!adminState) {
    shell(
      "センターの確認画面",
      "診断受付・結果通知と、それぞれの通信を時系列で確認します。",
      `<section class="panel login-panel"><h2>センターログイン</h2><p>利用者情報を扱うため、管理者パスワードが必要です。</p><form id="adminLogin"><label>管理者パスワード<input id="password" type="password" autocomplete="current-password" required></label><button ${busy ? "disabled" : ""}>${busy ? "確認中…" : "センターを開く"}</button></form></section>`,
    );
    return;
  }
  const d = adminState;
  const uname = (id: string) =>
    d.users.find((u: Data) => u.id === id)?.display_name ?? "利用者";
  const content = `<div class="toolbar"><div class="segmented"><button id="modeLive" class="${centerMode === "live" ? "active" : ""}">実LINEの検証</button><button id="modeRehearsal" class="${centerMode === "rehearsal" ? "active" : ""}">リハーサル</button></div><div class="inline-actions"><span class="live-dot">3秒ごとに更新</span>${centerMode === "rehearsal" ? '<button class="text-button" id="resetRehearsal">リハーサルを初期化</button>' : ""}<button class="text-button" id="adminLogout">ログアウト</button></div></div><div class="metrics"><article><span>登録利用者</span><strong>${d.users.length}<small>人</small></strong></article><article><span>診断した利用者</span><strong>${new Set(d.applications.map((a: Data) => a.user_id)).size}<small>人</small></strong></article><article><span>申込</span><strong>${d.applications.length}<small>件</small></strong></article><article><span>審査完了</span><strong>${d.applications.filter((a: Data) => a.status === "approved").length}<small>件</small></strong></article></div><div class="center-columns"><section class="panel"><div class="section-heading"><h2>利用者と店舗</h2>${badge("DBに保存", "success")}</div><p class="muted">友だち追加時に利用者を登録し、診断送信時に店舗を紐付けます。</p>${d.canDeleteUsers ? `<p class="muted">再検証：LIFFを閉じる → LINEでブロック → 利用者を削除 → ブロック解除。削除してもLINEの友だち状態は変わりません。</p>` : ""}${d.users.length ? `<div class="registrations">${d.users.map((u: Data) => { const visits = d.visits.filter((v: Data) => v.user_id === u.id); const apps = d.applications.filter((a: Data) => a.user_id === u.id); return `<article><div class="avatar">${e(String(u.display_name).slice(0, 1))}</div><div class="registration-info"><strong>${e(u.display_name)} · ${e(u.id.slice(0, 8))}</strong><p>${u.friend ? "友だち追加済み" : "ブロック中／未追加"} · ${apps.length ? `診断 ${apps.length}件` : "診断未実施"}</p><p>${visits.length ? visits.map((v: Data) => e(nameOf(v.store_id))).join(" / ") : "店舗未登録"}</p><small>登録 ${time(u.created_at)}</small></div>${d.canDeleteUsers ? `<button class="text-button delete-user" data-delete-user="${e(u.id)}" aria-label="${e(u.display_name)}（${e(u.id.slice(0, 8))}）を削除" title="利用者を削除"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg></button>` : ""}</article>`; }).join("")}</div>` : '<div class="empty">友だち追加すると利用者が表示されます。</div>'}</section><section class="panel"><div class="section-heading"><h2>接続状況</h2>${badge(centerMode === "live" ? "実接続" : "模擬接続", "neutral")}</div><div class="connection-row"><span>LINE認証・友だち確認</span>${badge(centerMode === "live" ? "LINE API" : "スタブ")}</div><div class="connection-row"><span>友だち登録Webhook</span>${badge(centerMode === "rehearsal" ? "スタブ" : d.webhookConfigured ? "署名検証あり" : "設定待ち")}</div><div class="connection-row"><span>センター</span>${badge("SQLite DB", "success")}</div><div class="connection-row"><span>杯王</span>${badge("3秒後・50万円固定", "pending")}</div><div class="connection-row"><span>Paysys連携</span>${badge("未接続・送信なし", "neutral")}</div><div class="connection-row"><span>プッシュ通知</span>${badge(centerMode === "rehearsal" ? "プレビューのみ" : d.pushConfigured ? "Messaging API" : "設定待ち", d.pushConfigured ? "success" : "pending")}</div><p class="muted">友だち登録だけでは診断・通知は始まりません。以前の試作の記録も含みます。</p><p class="muted">「API受付済み」は端末への配信や既読を保証しません。</p></section></div><section class="panel"><h2>診断受付と結果</h2>${
    d.applications.length
      ? `<div class="table-wrap"><table><thead><tr><th>申込番号・日時</th><th>利用者 / 店舗</th><th>検証用年収</th><th>審査</th><th>利用可能額</th><th>結果通知</th></tr></thead><tbody>${d.applications
          .map((a: Data) => {
            const out = d.outbox.find((o: Data) => o.application_id === a.id);
            return `<tr><td><code>${e(a.id.slice(0, 8))}</code><small>${time(a.created_at)}</small></td><td><strong>${e(uname(a.user_id))}</strong><small>${e(nameOf(a.store_id))}</small></td><td>${amount(a.income / 10000)}万円</td><td>${badge(label[a.status], a.status === "approved" ? "success" : "pending")}</td><td>${a.amount ? amount(a.amount) + "円" : "—"}</td><td>${out ? badge(label[out.status] || out.status, out.status === "accepted" ? "success" : "neutral") : "—"}</td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : '<div class="empty">診断フォームを送信すると表示されます。</div>'
  }</section><section class="panel"><div class="section-heading"><h2>通信タイムライン</h2><span>新しい順</span></div><p class="muted">時刻・送信元・送信先・内容を、同じ申込番号で追えます。</p>${d.events.length ? `<ol class="timeline">${d.events.map((t: Data) => `<li><div class="event-time">${time(t.at)}<small>${t.application_id ? e(t.application_id.slice(0, 8)) : "友だち登録 / 認証"}</small></div><div class="event-main"><div class="route">${badge(t.source)}<span>→</span>${badge(t.destination)}</div><h3>${e(t.action)}</h3><p>${e(uname(t.user_id))} · ${e(t.detail)}</p></div></li>`).join("")}</ol>` : '<div class="empty">操作に合わせて通信が記録されます。</div>'}</section>${d.outbox.length ? `<section class="panel"><h2>通知内容</h2><div class="notification-grid">${d.outbox.map((o: Data) => `<article><strong>${e(uname(o.user_id))}</strong>${badge(label[o.status] || o.status)}<pre>${e(o.text)}</pre></article>`).join("")}</div></section>` : ""}`;
  shell(
    "センターの確認画面",
    "利用者の操作が、センターの記録に変わる様子を確認します。",
    content,
  );
}
async function action(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  error = "";
  feedback = "";
  try {
    await fn();
  } catch (err) {
    error = (err as Error).message;
  } finally {
    busy = false;
    render();
  }
}
function render() {
  center ? centerRender() : pagePath === "/" ? landing() : userRender();
}
function credentials() {
  if (rehearsal) return { person, friend };
  return {
    idToken: liff.getIDToken() || "",
    accessToken: liff.getAccessToken() || "",
  };
}
function friendshipAvailable() {
  return liff.isInClient() && liff.isApiAvailable("requestFriendship");
}
async function loginUser() {
  clearInterval(timer);
  let name =
    person === "sample-one" ? "三野輪（架空デモ）" : "田中（架空デモ）";
  if (!rehearsal) {
    if (!liff.isLoggedIn()) {
      liff.login({ redirectUri: config.origin + "/app" + location.search });
      return;
    }
    name = liff.getDecodedIDToken()?.name || "LINE利用者";
    friend = (await liff.getFriendship()).friendFlag;
  } else {
    sessionStorage.setItem("pdpl-demo-person", person);
    sessionStorage.setItem("pdpl-demo-friend", String(friend));
  }
  if (entry && !selectedApp) {
    // Register only verified friends; no store/income/application is created here.
    state = friend ? await api("/friendship", credentials()) : {
      user: { id: null, name, friend, income: null },
      applications: [],
      visits: [],
    };
  } else {
    state = await api("/session", credentials());
    if (state?.user.id) startPolling();
  }
}
async function loadAdmin() {
  adminState = await api("/admin/state");
}
function bind() {
  document.getElementById("person")?.addEventListener("change", (ev) =>
    action(async () => {
      person = (ev.target as HTMLSelectElement).value;
      selectedApp = "";
      income = "500";
      requestKey = crypto.randomUUID();
      history.replaceState(
        {},
        "",
        location.pathname +
          (entry ? "?entry=" + encodeURIComponent(entry) : ""),
      );
      await loginUser();
    }),
  );
  document.getElementById("initialFriend")?.addEventListener("change", (ev) =>
    action(async () => {
      friend = (ev.target as HTMLInputElement).checked;
      await loginUser();
    }),
  );
  document
    .getElementById("retryConnection")
    ?.addEventListener("click", () => location.reload());
  document
    .getElementById("income")
    ?.addEventListener(
      "input",
      (ev) => (income = (ev.target as HTMLInputElement).value),
    );
  document.getElementById("friendAdd")?.addEventListener("click", () =>
    action(async () => {
      if (rehearsal) friend = true;
      else {
        if (!friendshipAvailable()) throw new Error("LINEでこの店舗の画面を開いてください。");
        try { await liff.requestFriendship(); }
        catch (err) {
          await loginUser();
          if (!state?.user.friend) throw new Error((err as Data).code === "UNAUTHORIZED" ? "友だち追加は完了していません。もう一度お試しください。" : "友だち追加を確認できません。再確認するか、時間をおいてお試しください。");
          return;
        }
      }
      await loginUser();
      if (!state?.user.friend) error = "友だち追加は完了していません。追加すると診断へ進めます。";
    }),
  );
  document
    .getElementById("refreshFriend")
    ?.addEventListener("click", () => action(loginUser));
  document.getElementById("allResults")?.addEventListener("click", () =>
    action(async () => {
      selectedApp = "";
      entry = "";
      history.replaceState({}, "", location.pathname);
      await loginUser();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>("[data-result]").forEach(
    (el) =>
      (el.onclick = () => {
        selectedApp = el.dataset.result!;
        history.replaceState(
          {},
          "",
          location.pathname + "?result=" + selectedApp,
        );
        render();
      }),
  );
  document
    .getElementById("applicationForm")
    ?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      action(async () => {
        const n = Number(income);
        if (income.trim() === "" || !Number.isInteger(n) || n < 0 || n > 10000)
          throw new Error("年収は0〜10,000万円の整数で入力してください。");
        const consent = (document.getElementById("consent") as HTMLInputElement)
          .checked;
        const data = await api("/application", {
          ...credentials(),
          entry,
          income: n,
          requestKey,
          consent,
          notificationConsent: consent,
        });
        state = data;
        startPolling();
        selectedApp = data.applicationId;
        requestKey = crypto.randomUUID();
        history.replaceState(
          {},
          "",
          location.pathname + "?result=" + selectedApp,
        );
      });
    });
  document.getElementById("adminLogin")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    adminPass = (document.getElementById("password") as HTMLInputElement).value;
    action(async () => {
      await api("/admin/login", { password: adminPass });
      await loadAdmin();
      adminPass = "";
      startPolling();
    });
  });
  for (const [id, mode] of [
    ["modeLive", "live"],
    ["modeRehearsal", "rehearsal"],
  ])
    document.getElementById(id)?.addEventListener("click", () =>
      action(async () => {
        centerMode = mode;
        try {
          await loadAdmin();
        } catch (err) {
          adminState = null;
          throw err;
        }
      }),
    );
  document.querySelectorAll<HTMLButtonElement>("[data-delete-user]").forEach(el => {
    el.onclick = () => {
      const user = adminState?.users.find((u: Data) => u.id === el.dataset.deleteUser);
      if (!user || busy) return;
      const count = adminState!.applications.filter((a: Data) => a.user_id === user.id).length;
      const mode = centerMode === "live" ? "実LINEの検証" : "リハーサル";
      if (!confirm(`${mode}の「${user.display_name}（${user.id.slice(0, 8)}）」を削除しますか？\n\n診断${count}件、店舗との紐付け、通知予定・履歴、ログイン状態も削除します。元に戻せません。\nLINEの友だち状態と受信済みメッセージは残ります。`)) return;
      action(async () => {
        await api("/admin/users/delete", { userId: user.id, confirm: true });
        feedback = `${user.display_name}（${user.id.slice(0, 8)}）を削除しました。`;
        await loadAdmin();
      });
    };
  });
  document.getElementById("resetRehearsal")?.addEventListener("click", () => {
    if (
      confirm(
        "リハーサルの架空データを削除し、最初から始めますか？実LINEのデータは変わりません。",
      )
    )
      action(async () => {
        await api("/admin/reset", {});
        await loadAdmin();
      });
  });
  document.getElementById("adminLogout")?.addEventListener("click", () =>
    action(async () => {
      await api("/admin/logout", {});
      adminState = null;
      clearInterval(timer);
    }),
  );
}
function startPolling() {
  clearInterval(timer);
  timer = window.setInterval(async () => {
    if (busy || document.hidden) return;
    try {
      if (center && adminState) {
        const before = JSON.stringify(adminState);
        await loadAdmin();
        if (JSON.stringify(adminState) !== before) centerRender();
      } else if (state?.user.id) {
        const next = await api("/me");
        const changed =
          JSON.stringify(next.applications) !==
          JSON.stringify(state.applications);
        state = next;
        if (changed) userRender();
      }
    } catch (err) {
      if ((err as Data).status === 401) {
        clearInterval(timer);
        state = null;
        adminState = null;
        error = "セッションの有効期限が切れました。ログインし直してください。";
        render();
      }
    }
  }, 3000);
}
async function init() {
  if (pagePath === "/") {
    landing();
    return;
  }
  if (center) {
    try {
      await loadAdmin();
      startPolling();
    } catch {}
    centerRender();
    return;
  }
  if (!["/app", "/rehearsal"].includes(pagePath)) {
    error = "ページが見つかりません。店舗QRから開き直してください。";
    ready = true;
    userRender();
    return;
  }
  if (!rehearsal) {
    userRender();
    if (!config.liffId) {
      error = "LINEの接続設定中です。";
      ready = true;
      userRender();
      return;
    }
    try {
      await liff.init({
        liffId: config.liffId,
        withLoginOnExternalBrowser: true,
      });
    } catch {
      error = "LINEの初期化に失敗しました。QRから開き直してください。";
      ready = true;
      userRender();
      return;
    }
  }
  const params = new URLSearchParams(location.search);
  entry = params.get("entry") || "";
  selectedApp = params.get("result") || "";
  if (entry && !stores.some((s) => s.code === entry)) {
    error = "店舗コードが見つかりません。正しいQRから開き直してください。";
    ready = true;
    userRender();
    return;
  }
  // 申込から口座振替登録までの流れ。従来の年収入力の画面は ?legacy=1 で開ける。
  if (!params.get("legacy") && !selectedApp) {
    try {
      await bootFlow(root, rehearsal, entry);
    } catch (err) {
      error = (err as Error).message;
      ready = true;
      userRender();
    }
    return;
  }
  // Rehearsal starts before friendship so the early user registration can be observed.
  if (rehearsal) {
    person =
      sessionStorage.getItem("pdpl-demo-person") === "sample-two"
        ? "sample-two"
        : "sample-one";
    friend = sessionStorage.getItem("pdpl-demo-friend") === "true";
  }
  try {
    await loginUser();
  } catch (err) {
    error = (err as Error).message;
  } finally {
    ready = true;
    userRender();
  }
}
init();
