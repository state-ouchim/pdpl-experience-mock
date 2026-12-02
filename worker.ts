import { config, stores, liffUrl } from "./src/config.ts";
import { readWebhook } from "./src/webhook.ts";
import {
  AppError,
  incomeYen,
  entryStore,
  notificationText,
  sameOwner,
} from "./src/domain.ts";

import {
  apply as flowApply, newFlow, sanitizeDemo, sanitizeForm, timedEvents,
  FlowError, type Flow, type FlowEvent, type Talk,
} from "./src/flow/machine.ts";
import { talkMessage } from "./src/flow/messages.ts";

type Row = Record<string, any>;
type SQL = {
  exec<T = Row>(query: string, ...bindings: any[]): { toArray(): T[] };
};
type Context = {
  storage: {
    sql: SQL;
    setAlarm(at: number): Promise<void>;
    transactionSync<T>(fn: () => T): T;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
};
type Env = {
  CENTER: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(r: Request): Promise<Response> };
  };
  ASSETS: { fetch(r: Request): Promise<Response> };
  ADMIN_PASSWORD?: string;
  LINE_CHANNEL_ACCESS_TOKEN?: string;
  LINE_CHANNEL_SECRET?: string;
  DEPLOYMENT_ENV?: string;
};
const clientEvents = [
  "merchant_invoice", "merchant_evidence", "merchant_amount",
  "merchant_confirm", "reapply", "contract_submit",
];
const json = (
  value: unknown,
  status = 200,
  extra: Record<string, string> = {},
) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
const digest = async (value: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  )
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
const cookie = (r: Request, name: string) =>
  r.headers
    .get("Cookie")
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + "="))
    ?.slice(name.length + 1) ?? "";
const iso = () => new Date().toISOString();
const safeId = (v: unknown) =>
  typeof v === "string" && /^[a-f0-9-]{36}$/.test(v);
async function lineJson(url: string, init: RequestInit) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
  if (!r.ok)
    throw new AppError(
      r.status === 400 || r.status === 401 ? 401 : 502,
      "LINEとの接続を確認できませんでした。画面を開き直してください。",
    );
  return r.json() as Promise<Row>;
}
async function verifyLine(idToken: unknown, accessToken: unknown) {
  if (
    typeof idToken !== "string" ||
    typeof accessToken !== "string" ||
    idToken.length > 8000 ||
    accessToken.length > 4000
  )
    throw new AppError(401, "LINEでログインしてください。");
  const id = await lineJson("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      id_token: idToken,
      client_id: config.loginChannelId,
    }),
  });
  const validity = await lineJson(
    "https://api.line.me/oauth2/v2.1/verify?access_token=" +
      encodeURIComponent(accessToken),
    {},
  );
  if (
    validity.client_id !== config.loginChannelId ||
    validity.expires_in <= 0 ||
    typeof id.sub !== "string" ||
    !/^U[a-f0-9]{32}$/.test(id.sub)
  )
    throw new AppError(401, "認証情報が一致しません。");
  const headers = { Authorization: "Bearer " + accessToken };
  const profile = await lineJson("https://api.line.me/v2/profile", { headers });
  if (profile.userId !== id.sub)
    throw new AppError(401, "認証情報が一致しません。");
  const friendship = await lineJson(
    "https://api.line.me/friendship/v1/status",
    { headers },
  );
  return {
    sub: id.sub,
    name: String(id.name || profile.displayName || "LINE利用者").slice(0, 100),
    friend: friendship.friendFlag === true,
  };
}

export class DemoCenter {
  private sql: SQL;
  private ctx: Context;
  private env: Env;
  private sendingUsers = new Set<string>();
  constructor(ctx: Context, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql
      .exec(`CREATE TABLE IF NOT EXISTS merchants(id TEXT PRIMARY KEY,name TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS stores(id TEXT PRIMARY KEY,merchant_id TEXT NOT NULL,name TEXT NOT NULL,entry_code TEXT UNIQUE NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,line_id TEXT UNIQUE NOT NULL,display_name TEXT NOT NULL,annual_income INTEGER,friend INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS visits(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,store_id TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(user_id,store_id));
  CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,store_id TEXT NOT NULL,income INTEGER NOT NULL,status TEXT NOT NULL,amount INTEGER,created_at TEXT NOT NULL,due INTEGER NOT NULL,completed_at TEXT,request_key TEXT NOT NULL,UNIQUE(user_id,request_key));
  CREATE TABLE IF NOT EXISTS outbox(application_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,text TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,retry_key TEXT NOT NULL,next_attempt INTEGER NOT NULL,request_id TEXT,accepted_at TEXT);
  CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,user_id TEXT,application_id TEXT,source TEXT NOT NULL,destination TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS admin_attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,until_ms INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS webhook_events(id TEXT PRIMARY KEY,received_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS friendship_states(line_id TEXT PRIMARY KEY,friend INTEGER NOT NULL,observed_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS user_deletions(line_hash TEXT PRIMARY KEY,deleted_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS flows(user_id TEXT PRIMARY KEY,store_id TEXT NOT NULL,step TEXT NOT NULL,form TEXT NOT NULL,demo TEXT NOT NULL,talks TEXT NOT NULL,due INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS talk_outbox(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,talk_id TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,retry_key TEXT NOT NULL,next_attempt INTEGER NOT NULL,request_id TEXT,accepted_at TEXT,created_at TEXT NOT NULL);`);
    for (const s of stores) {
      this.sql.exec(
        "INSERT OR IGNORE INTO merchants VALUES(?,?)",
        s.merchantId,
        s.merchant,
      );
      this.sql.exec(
        "INSERT OR IGNORE INTO stores VALUES(?,?,?,?)",
        s.id,
        s.merchantId,
        s.name,
        s.code,
      );
    }
  }
  rows(query: string, ...args: any[]): Row[] {
    return this.sql.exec(query, ...args).toArray();
  }
  one(query: string, ...args: any[]): Row | undefined {
    return this.rows(query, ...args)[0];
  }
  event(
    user: string | null,
    app: string | null,
    source: string,
    destination: string,
    action: string,
    detail: string,
  ) {
    this.sql.exec(
      "INSERT INTO events(at,user_id,application_id,source,destination,action,detail) VALUES(?,?,?,?,?,?,?)",
      iso(),
      user,
      app,
      source,
      destination,
      action,
      detail,
    );
  }
  sessionName(r: Request) {
    return new URL(r.url).pathname.startsWith("/api/rehearsal/")
      ? "pdpl_rehearsal"
      : "pdpl_user";
  }
  async user(r: Request) {
    const token = cookie(r, this.sessionName(r));
    const session = this.one(
      "SELECT user_id FROM sessions WHERE hash=? AND expires>?",
      await digest(token),
      Date.now(),
    );
    if (!session) throw new AppError(401, "LINEでログインしてください。");
    const user = this.one("SELECT * FROM users WHERE id=?", session.user_id);
    if (!user) throw new AppError(401, "ログインし直してください。");
    return user;
  }
  async admin(r: Request) {
    const [nonce, expires, signature] = cookie(r, "pdpl_admin").split(".");
    if (
      !this.env.ADMIN_PASSWORD ||
      !nonce ||
      Number(expires) < Date.now() ||
      !signature ||
      signature !== (await this.adminSignature(nonce + "." + expires))
    )
      throw new AppError(401, "センターの閲覧にはログインが必要です。");
  }
  async adminSignature(value: string) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(this.env.ADMIN_PASSWORD),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return Array.from(
      new Uint8Array(
        await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)),
      ),
    )
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("");
  }
  async makeSession(r: Request, userId: string, admin = false) {
    let token = crypto.randomUUID() + crypto.randomUUID();
    if (admin) {
      token = crypto.randomUUID() + "." + (Date.now() + 4 * 3600000);
      token += "." + (await this.adminSignature(token));
    }
    const hash = await digest(token);
    if (!admin && !this.one("SELECT id FROM users WHERE id=?", userId))
      throw new AppError(401, "利用者が削除されました。画面を開き直してください。");
    this.sql.exec(
      "INSERT INTO sessions VALUES(?,?,?)",
      hash,
      userId,
      Date.now() + 4 * 3600000,
    );
    return `${admin ? "pdpl_admin" : this.sessionName(r)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=14400${new URL(r.url).protocol === "https:" ? "; Secure" : ""}`;
  }
  projection(user: Row) {
    return {
      user: {
        id: user.id,
        name: user.display_name,
        friend: !!user.friend,
        income: user.annual_income,
      },
      applications: this.rows(
        "SELECT id,store_id,income,status,amount,created_at,completed_at FROM applications WHERE user_id=? ORDER BY created_at DESC",
        user.id,
      ).map((a) => ({
        ...a,
        notification:
          this.one("SELECT status FROM outbox WHERE application_id=?", a.id)
            ?.status ?? null,
      })),
      visits: this.rows(
        "SELECT store_id,created_at FROM visits WHERE user_id=?",
        user.id,
      ),
    };
  }
  async identity(b: Row, rehearsal: boolean) {
    if (!rehearsal) return verifyLine(b.idToken, b.accessToken);
    if (!["sample-one", "sample-two"].includes(b.person))
      throw new AppError(400, "デモ利用者を選んでください。");
    return {
      sub: b.person,
      name:
        b.person === "sample-one" ? "三野輪（架空デモ）" : "田中（架空デモ）",
      friend: b.friend === true,
    };
  }
  // Only use after verifying the webhook or LINE identity and friendship.
  ensureFriend(lineId: string, source: string) {
    let user = this.one("SELECT * FROM users WHERE line_id=?", lineId);
    if (!user) {
      const id = crypto.randomUUID(), now = iso();
      this.sql.exec("INSERT INTO users VALUES(?,?,?,?,?,?,?)", id, lineId, "LINE利用者", null, 1, now, now);
      user = this.one("SELECT * FROM users WHERE id=?", id)!;
      this.event(id, null, source, "センター", "友だち登録・利用者を作成", "LINEユーザーIDと内部利用者IDを紐付け。プロフィール・店舗・年収・診断は未登録。");
    }
    return user;
  }
  async webhook(r: Request) {
    const events = await readWebhook(r, this.env.LINE_CHANNEL_SECRET);
    const hashes = new Map(await Promise.all(events.map(async (event: { lineId: string }) => [event.lineId, await digest(event.lineId)] as const)));
    const cutoff = Date.now() - 7 * 86400000;
    if (events.length) await this.schedule(Date.now() + 7 * 86400000);
    this.ctx.storage.transactionSync(() => {
      for (const event of events) {
        if (event.at < cutoff || this.one("SELECT id FROM webhook_events WHERE id=?", event.id)) continue;
        this.sql.exec("INSERT INTO webhook_events VALUES(?,?)", event.id, Date.now());
        if (event.at <= (this.one("SELECT deleted_at FROM user_deletions WHERE line_hash=?", hashes.get(event.lineId))?.deleted_at ?? -1)) continue;
        const previous = this.one("SELECT * FROM friendship_states WHERE line_id=?", event.lineId);
        const user = event.friend
          ? this.ensureFriend(event.lineId, "LINE follow Webhook")
          : this.one("SELECT * FROM users WHERE line_id=?", event.lineId);
        // Redelivery order is not guaranteed. Do not restore an older state.
        if (!previous || event.at > previous.observed_at) {
          this.sql.exec("INSERT OR REPLACE INTO friendship_states VALUES(?,?,?)", event.lineId, Number(event.friend), event.at);
          if (user) {
            this.sql.exec("UPDATE users SET friend=?,updated_at=? WHERE id=?", Number(event.friend), iso(), user.id);
            this.event(user.id, null, "LINE Webhook", "センター", event.friend ? "友だち追加・ブロック解除を受信" : "ブロックを受信", "署名検証済み。店舗・診断は作成せず、メッセージ返信もしません。");
          }
        } else if (user) {
          this.sql.exec("UPDATE users SET friend=? WHERE id=?", previous.friend, user.id);
        }
      }
    });
    return json({ ok: true });
  }
  async fetch(r: Request) {
    const startedAt = Date.now();
    try {
      const u = new URL(r.url),
        rehearsal = u.pathname.startsWith("/api/rehearsal/"),
        path = u.pathname.replace("/api/rehearsal/", "/api/");
      if (path === "/api/line/webhook") {
        if (rehearsal || r.method !== "POST") throw new AppError(405, "Method not allowed");
        return await this.webhook(r);
      }
      let b: Row = {};
      if (r.method === "POST") {
        const text = await r.text();
        if (text.length > 16000)
          throw new AppError(413, "送信内容が大きすぎます。");
        try {
          b = JSON.parse(text);
        } catch {
          throw new AppError(400, "送信形式が不正です。");
        }
        if (!b || typeof b !== "object" || Array.isArray(b))
          throw new AppError(400, "送信形式が不正です。");
      }
      if (path === "/api/admin/login" && r.method === "POST") {
        const key = await digest(r.headers.get("CF-Connecting-IP") ?? "local");
        const prior = this.one("SELECT * FROM admin_attempts WHERE key=?", key);
        if (prior && prior.until_ms > Date.now() && prior.count >= 8)
          throw new AppError(429, "しばらく待ってからログインしてください。");
        if (
          !this.env.ADMIN_PASSWORD ||
          typeof b.password !== "string" ||
          (await digest(b.password)) !== (await digest(this.env.ADMIN_PASSWORD))
        ) {
          this.sql.exec(
            "INSERT OR REPLACE INTO admin_attempts VALUES(?,?,?)",
            key,
            prior && prior.until_ms > Date.now() ? prior.count + 1 : 1,
            prior && prior.until_ms > Date.now()
              ? prior.until_ms
              : Date.now() + 900000,
          );
          throw new AppError(401, "パスワードを確認してください。");
        }
        this.sql.exec("DELETE FROM admin_attempts WHERE key=?", key);
        return json({ ok: true }, 200, {
          "Set-Cookie": await this.makeSession(r, "admin", true),
        });
      }
      if (path === "/api/admin/state" && r.method === "GET") {
        await this.admin(r);
        return json({
          rehearsal,
          configured: !!config.liffId,
          pushConfigured: !!this.env.LINE_CHANNEL_ACCESS_TOKEN,
          webhookConfigured: !!this.env.LINE_CHANNEL_SECRET,
          canDeleteUsers: this.env.DEPLOYMENT_ENV === "development",
          stores,
          users: this.rows(
            "SELECT id,display_name,annual_income,friend,created_at,updated_at FROM users ORDER BY updated_at DESC",
          ),
          visits: this.rows("SELECT * FROM visits ORDER BY created_at DESC"),
          applications: this.rows(
            "SELECT * FROM applications ORDER BY created_at DESC",
          ),
          outbox: this.rows(
            "SELECT application_id,user_id,text,status,attempts,request_id,accepted_at FROM outbox",
          ),
          events: this.rows("SELECT * FROM events ORDER BY id DESC LIMIT 120"),
        });
      }
      if (path === "/api/admin/users/delete" && r.method === "POST") {
        await this.admin(r);
        if (this.env.DEPLOYMENT_ENV !== "development")
          throw new AppError(403, "利用者の削除は開発環境だけで利用できます。");
        if (!safeId(b.userId) || b.confirm !== true)
          throw new AppError(400, "削除する利用者と確認内容を確認してください。");
        const user = this.one("SELECT * FROM users WHERE id=?", b.userId);
        if (!user) throw new AppError(404, "利用者は既に削除されています。画面を更新してください。");
        const hash = await digest(user.line_id);
        await this.schedule(Date.now() + 7 * 86400000);
        this.ctx.storage.transactionSync(() => {
          if (this.sendingUsers.has(user.id))
            throw new AppError(409, "通知を送信中です。送信処理の終了後に削除してください。");
          this.sql.exec("INSERT OR REPLACE INTO user_deletions VALUES(?,?)", hash, Date.now());
          for (const table of ["visits", "applications", "outbox", "events", "sessions", "flows", "talk_outbox"])
            this.sql.exec("DELETE FROM " + table + " WHERE user_id=?", user.id);
          this.sql.exec("DELETE FROM friendship_states WHERE line_id=?", user.line_id);
          this.sql.exec("DELETE FROM users WHERE id=?", user.id);
        });
        return json({ ok: true });
      }
      if (path === "/api/admin/reset" && r.method === "POST") {
        await this.admin(r);
        if (!rehearsal)
          throw new AppError(403, "実LINEの記録はこの操作で削除できません。");
        this.ctx.storage.transactionSync(() => {
          for (const table of [
            "users",
            "visits",
            "applications",
            "outbox",
            "flows",
            "talk_outbox",
            "events",
            "sessions",
            "webhook_events",
            "friendship_states",
            "user_deletions",
          ])
            this.sql.exec("DELETE FROM " + table);
        });
        return json({ ok: true });
      }
      if (path === "/api/admin/logout" && r.method === "POST") {
        this.sql.exec(
          "DELETE FROM sessions WHERE hash=?",
          await digest(cookie(r, "pdpl_admin")),
        );
        return json({ ok: true }, 200, {
          "Set-Cookie":
            "pdpl_admin=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        });
      }
      if (path === "/api/friendship" && r.method === "POST") {
        const identity = await this.identity(b, rehearsal);
        const hash = await digest(identity.sub);
        if (!identity.friend) throw new AppError(409, "友だち追加が確認できません。追加後に再確認してください。");
        await this.schedule(Date.now() + 7 * 86400000);
        const user = this.ctx.storage.transactionSync(() => {
          this.checkDeletion(hash, startedAt);
          const user = this.ensureFriend(identity.sub, rehearsal ? "友だち追加スタブ" : "LINE友だち確認（補完）");
          this.sql.exec("INSERT OR REPLACE INTO friendship_states VALUES(?,?,?)", identity.sub, 1, Date.now());
          this.sql.exec("UPDATE users SET friend=1 WHERE id=?", user.id);
          return this.one("SELECT * FROM users WHERE id=?", user.id)!;
        });
        return json(this.projection(user), 200, { "Set-Cookie": await this.makeSession(r, user.id) });
      }
      if (path === "/api/session" && r.method === "POST") {
        // Results-only authentication: never register a user or a store here.
        const identity = await this.identity(b, rehearsal);
        if (b.entry) entryStore(b.entry);
        const user = this.one(
          "SELECT * FROM users WHERE line_id=?",
          identity.sub,
        );
        return json(
          user
            ? this.projection({ ...user, friend: identity.friend })
            : {
                user: {
                  id: null,
                  name: identity.name,
                  friend: identity.friend,
                  income: null,
                },
                applications: [],
                visits: [],
              },
          200,
          {
            "Set-Cookie": user
              ? await this.makeSession(r, user.id)
              : `${this.sessionName(r)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
          },
        );
      }
      if (path === "/api/me" && r.method === "GET")
        return json(this.projection(await this.user(r)));
      if (path === "/api/application" && r.method === "POST") {
        const store = entryStore(b.entry);
        const income = incomeYen(b.income);
        if (b.consent !== true || b.notificationConsent !== true)
          throw new AppError(400, "検証・結果通知に同意してください。");
        if (!safeId(b.requestKey))
          throw new AppError(400, "送信識別子が不正です。");
        // Authenticate this submission, not a potentially stale cookie identity.
        const identity = await this.identity(b, rehearsal);
        if (!identity.friend)
          throw new AppError(409, "友だち追加後、状態を再確認してください。");
        if (!rehearsal && !this.env.LINE_CHANNEL_ACCESS_TOKEN)
          throw new AppError(
            503,
            "LINE通知の接続設定中です。診断はまだ保存されていません。",
          );
        const hash = await digest(identity.sub);
        const now = iso(),
          due = Date.now() + config.screeningDelayMs;
        await this.schedule(due);
        // Re-read after await and persist atomically, including concurrent retries.
        const accepted = this.ctx.storage.transactionSync(() => {
          this.checkDeletion(hash, startedAt);
          let user = this.one(
            "SELECT * FROM users WHERE line_id=?",
            identity.sub,
          );
          if (user) {
            const existing = this.one(
              "SELECT * FROM applications WHERE user_id=? AND request_key=?",
              user.id,
              b.requestKey,
            );
            if (existing) {
              if (existing.store_id !== store.id || existing.income !== income)
                throw new AppError(409, "同じ送信番号で内容を変更できません。");
              return { user, id: existing.id };
            }
            if (
              this.one(
                "SELECT count(*) AS n FROM applications WHERE user_id=? AND created_at>?",
                user.id,
                new Date(Date.now() - 3600000).toISOString(),
              )!.n >= 10
            )
              throw new AppError(
                429,
                "検証の診断回数上限です。1時間後にお試しください。",
              );
          }
          if (!user) user = this.ensureFriend(identity.sub, rehearsal ? "友だち追加スタブ" : "LINE友だち確認（補完）");
          this.sql.exec(
            "UPDATE users SET display_name=?,friend=1,annual_income=?,updated_at=? WHERE id=?",
            identity.name, income, now, user.id,
          );
          this.sql.exec("INSERT OR REPLACE INTO friendship_states VALUES(?,?,?)", identity.sub, 1, Date.now());
          this.sql.exec(
            "INSERT OR IGNORE INTO visits VALUES(?,?,?,?)",
            crypto.randomUUID(),
            user.id,
            store.id,
            now,
          );
          const id = crypto.randomUUID();
          this.sql.exec(
            "INSERT INTO applications VALUES(?,?,?,?,?,?,?,?,?,?)",
            id,
            user.id,
            store.id,
            income,
            "screening",
            null,
            now,
            due,
            null,
            b.requestKey,
          );
          this.event(
            user.id,
            id,
            "LIFF",
            "センター",
            "診断フォームを受付",
            `${store.merchant} ${store.name}／店舗コード・年収・同意・認証情報を同時送信。認証トークンは保存しません。`,
          );
          this.event(
            user.id,
            id,
            "センター",
            rehearsal ? "LINE認証スタブ" : "LINE",
            "本人・友だち状態を検証",
            "フォーム送信時の認証情報を検証済み。利用者に店舗・診断を紐付け。",
          );
          this.event(
            user.id,
            id,
            "センター",
            "DB",
            "診断受付ID・入力情報を保存",
            `${store.merchant} ${store.name}／検証用年収 ${income.toLocaleString("ja-JP")}円`,
          );
          this.event(
            user.id,
            id,
            "センター",
            "杯王スタブ",
            "極度額診断を依頼",
            "診断受付ID・店舗ID・検証用年収。LINEユーザーID・認証トークンは杯王へ渡しません。",
          );
          return {
            user: this.one("SELECT * FROM users WHERE id=?", user.id)!,
            id,
          };
        });
        return json(
          { applicationId: accepted.id, ...this.projection(accepted.user) },
          200,
          { "Set-Cookie": await this.makeSession(r, accepted.user.id) },
        );
      }
      if (path === "/api/flow/start" && r.method === "POST") {
        // 申込（line-liff-04の「この内容で申し込む」）。本人・友だち状態を検証してから保存する。
        const store = entryStore(b.entry);
        const identity = await this.identity(b, rehearsal);
        if (!identity.friend)
          throw new AppError(409, "友だち追加後、状態を再確認してください。");
        if (!rehearsal && !this.env.LINE_CHANNEL_ACCESS_TOKEN)
          throw new AppError(503, "LINE通知の接続設定中です。申込はまだ保存されていません。");
        const form = sanitizeForm(b.form);
        const hash = await digest(identity.sub);
        const due = Date.now() + config.screeningDelayMs;
        await this.schedule(due);
        const user = this.ctx.storage.transactionSync(() => {
          this.checkDeletion(hash, startedAt);
          const user = this.ensureFriend(identity.sub, rehearsal ? "友だち追加スタブ" : "LINE友だち確認（補完）");
          this.sql.exec("UPDATE users SET display_name=?,friend=1,updated_at=? WHERE id=?", identity.name, iso(), user.id);
          this.sql.exec("INSERT OR REPLACE INTO friendship_states VALUES(?,?,?)", identity.sub, 1, Date.now());
          this.sql.exec("INSERT OR IGNORE INTO visits VALUES(?,?,?,?)", crypto.randomUUID(), user.id, store.id, iso());
          const cur = this.flowOf(user.id);
          if (cur && cur.flow.step !== "new")
            throw new AppError(409, "すでに申込済みです。最初からやり直すときは「最初からやり直す」を押してください。");
          const base = cur?.flow ?? newFlow();
          const flow = flowApply({ ...base, demo: sanitizeDemo(b.demo, base.demo) }, "submit", form);
          this.saveFlow(user.id, store.id, flow, due);
          this.event(user.id, null, "LIFF", "センター", "申込を受付（line-liff-04）",
            `${store.merchant} ${store.name}／入力項目 ${Object.keys(form).length}件・認証トークンは保存しません。`);
          this.event(user.id, null, "センター", "杯王スタブ", "審査を依頼",
            `体験用の結果：${({ ok: "OK", hold: "保留", ng: "利用できない" } as Record<string, string>)[flow.demo.screening]}。杯王・Paysysには接続していません。`);
          return this.one("SELECT * FROM users WHERE id=?", user.id)!;
        });
        return json(this.flowView(user.id), 200, { "Set-Cookie": await this.makeSession(r, user.id) });
      }
      if (path === "/api/flow/state" && r.method === "GET") {
        const user = await this.user(r);
        return json(this.flowView(user.id));
      }
      if (path === "/api/flow/event" && r.method === "POST") {
        const user = await this.user(r);
        if (b.reset === true) {
          this.ctx.storage.transactionSync(() => {
            this.sql.exec("DELETE FROM flows WHERE user_id=?", user.id);
            this.sql.exec("DELETE FROM talk_outbox WHERE user_id=?", user.id);
            this.event(user.id, null, "体験用", "センター", "最初からやり直し", "申込の記録と通知予定を消しました。");
          });
          return json(this.flowView(user.id));
        }
        const cur = this.flowOf(user.id);
        if (!cur) throw new AppError(404, "申込が見つかりません。");
        let flow = cur.flow;
        if (b.demo !== undefined) flow = { ...flow, demo: sanitizeDemo(b.demo, flow.demo) };
        let due: number | null = cur.due;
        let fresh: Talk[] = [];
        if (b.event !== undefined) {
          if (!clientEvents.includes(b.event))
            throw new AppError(400, "この操作は利用できません。");
          const before = flow.talks.length;
          try {
            flow = flowApply(flow, b.event as FlowEvent);
          } catch (err) {
            if (err instanceof FlowError) throw new AppError(409, err.message);
            throw err;
          }
          fresh = flow.talks.slice(before);
          due = timedEvents[flow.step] ? Date.now() + config.screeningDelayMs : null;
        }
        if (due) await this.schedule(due);
        this.ctx.storage.transactionSync(() => {
          this.saveFlow(user.id, cur.storeId, flow, due);
          if (b.event !== undefined)
            this.event(user.id, null, "体験用", "センター", "操作：" + b.event, "加盟店の操作・契約の操作を、ボタンで代わりに行いました。");
          this.enqueueTalks(user, fresh, flow);
        });
        await this.schedule();
        return json(this.flowView(user.id));
      }
      if (path === "/api/result" && r.method === "GET") {
        const user = await this.user(r);
        const app = this.one(
          "SELECT id,user_id,store_id,income,status,amount,created_at,completed_at FROM applications WHERE id=?",
          u.searchParams.get("id"),
        );
        if (!app) throw new AppError(404, "申込が見つかりません。");
        sameOwner(app.user_id, user.id);
        return json({ application: app });
      }
      throw new AppError(404, "ページが見つかりません。");
    } catch (e) {
      return json(
        {
          error:
            e instanceof AppError
              ? e.message
              : "処理できませんでした。時間をおいて再度お試しください。",
        },
        e instanceof AppError ? e.status : 500,
      );
    }
  }
  flowOf(userId: string): { flow: Flow; storeId: string; due: number | null } | undefined {
    const row = this.one("SELECT * FROM flows WHERE user_id=?", userId);
    if (!row) return undefined;
    return {
      storeId: row.store_id,
      due: row.due,
      flow: {
        step: row.step,
        form: JSON.parse(row.form),
        demo: JSON.parse(row.demo),
        talks: JSON.parse(row.talks),
      },
    };
  }
  saveFlow(userId: string, storeId: string, flow: Flow, due: number | null) {
    const now = iso();
    this.sql.exec(
      "INSERT INTO flows VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET store_id=excluded.store_id,step=excluded.step,form=excluded.form,demo=excluded.demo,talks=excluded.talks,due=excluded.due,updated_at=excluded.updated_at",
      userId, storeId, flow.step, JSON.stringify(flow.form), JSON.stringify(flow.demo),
      JSON.stringify(flow.talks), due, now, now,
    );
  }
  flowView(userId: string) {
    const cur = this.flowOf(userId);
    if (!cur) return { flow: null, storeId: null, notifications: [] };
    return {
      flow: cur.flow,
      storeId: cur.storeId,
      notifications: this.rows("SELECT talk_id,status,accepted_at FROM talk_outbox WHERE user_id=? ORDER BY created_at,rowid", userId),
    };
  }
  // トーク通知を送る予定に積む。リハーサルのユーザーは実際には送らない。
  enqueueTalks(user: Row, talks: Talk[], flow: Flow) {
    const rehearsal = String(user.line_id).startsWith("sample-");
    for (const t of talks) {
      const message = talkMessage(t, flow.demo, (screen) => liffUrl(`?s=${screen}`));
      this.sql.exec(
        "INSERT INTO talk_outbox(id,user_id,talk_id,payload,status,retry_key,next_attempt,created_at) VALUES(?,?,?,?,?,?,?,?)",
        crypto.randomUUID(), user.id, t.id, JSON.stringify(message),
        rehearsal ? "simulated" : "pending", crypto.randomUUID(), Date.now(), iso(),
      );
      this.event(user.id, null, "センター", rehearsal ? "LINE通知スタブ" : "LINE Messaging API",
        rehearsal ? "トーク通知のプレビューを生成：" + t.id : "トーク通知を送信予定：" + t.id,
        rehearsal ? "リハーサルのため実際のLINEには送信しません。" : "本文とボタンだけ。ファイルは付けません。");
    }
  }
  async schedule(at?: number) {
    const pending = this.one(
      "SELECT MIN(due) AS due FROM applications WHERE status='screening'",
    )?.due;
    const notify = this.one(
      "SELECT MIN(next_attempt) AS due FROM outbox WHERE status IN ('pending','retrying')",
    )?.due;
    const flowDue = this.one("SELECT MIN(due) AS due FROM flows WHERE due IS NOT NULL")?.due;
    const talkDue = this.one(
      "SELECT MIN(next_attempt) AS due FROM talk_outbox WHERE status IN ('pending','retrying')",
    )?.due;
    const oldest = this.one(
      "SELECT MIN(updated_at) AS updated FROM users",
    )?.updated;
    const cleanup = oldest ? Date.parse(oldest) + 7 * 86400000 : undefined;
    const webhookCleanup = this.one("SELECT MIN(received_at) AS at FROM webhook_events")?.at;
    const friendshipCleanup = this.one("SELECT MIN(observed_at) AS at FROM friendship_states")?.at;
    const deletionCleanup = this.one("SELECT MIN(deleted_at) AS at FROM user_deletions")?.at;
    const times = [at, pending, notify, flowDue, talkDue, cleanup,
      deletionCleanup == null ? undefined : deletionCleanup + 7 * 86400000,
      webhookCleanup == null ? undefined : webhookCleanup + 7 * 86400000,
      friendshipCleanup == null ? undefined : friendshipCleanup + 7 * 86400000].filter(
      (v): v is number => typeof v === "number",
    );
    if (times.length)
      await this.ctx.storage.setAlarm(
        Math.max(Date.now() + 100, Math.min(...times)),
      );
  }
  async alarm() {
    const expired = this.rows(
      "SELECT id FROM users WHERE updated_at<?",
      new Date(Date.now() - 7 * 86400000).toISOString(),
    );
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM webhook_events WHERE received_at<?", Date.now() - 7 * 86400000);
      this.sql.exec("DELETE FROM friendship_states WHERE observed_at<?", Date.now() - 7 * 86400000);
      this.sql.exec("DELETE FROM user_deletions WHERE deleted_at<?", Date.now() - 7 * 86400000);
      for (const user of expired) {
        for (const table of [
          "visits",
          "applications",
          "outbox",
          "events",
          "sessions",
          "flows",
          "talk_outbox",
        ])
          this.sql.exec("DELETE FROM " + table + " WHERE user_id=?", user.id);
        this.sql.exec("DELETE FROM users WHERE id=?", user.id);
      }
    });
    const due = this.rows(
      "SELECT * FROM applications WHERE status='screening' AND due<=?",
      Date.now(),
    );
    for (const app of due) {
      const store = stores.find((s) => s.id === app.store_id)!;
      const user = this.one("SELECT * FROM users WHERE id=?", app.user_id)!;
      const rehearsal = user.line_id.startsWith("sample-");
      const resultUrl = rehearsal
        ? `${config.origin}/rehearsal?result=${app.id}`
        : liffUrl(`?result=${app.id}`);
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          "UPDATE applications SET status='approved',amount=?,completed_at=? WHERE id=? AND status='screening'",
          config.resultAmount,
          iso(),
          app.id,
        );
        this.event(
          app.user_id,
          app.id,
          "杯王スタブ",
          "センター",
          "模擬審査結果を受信",
          "承認・利用可能額500,000円（固定値）。実際の審査はしていません。",
        );
        this.sql.exec(
          "INSERT OR IGNORE INTO outbox(application_id,user_id,text,status,retry_key,next_attempt) VALUES(?,?,?,?,?,?)",
          app.id,
          app.user_id,
          notificationText(
            store.merchant + " " + store.name,
            app.id,
            resultUrl,
          ),
          rehearsal ? "simulated" : "pending",
          crypto.randomUUID(),
          Date.now(),
        );
        if (rehearsal)
          this.event(
            app.user_id,
            app.id,
            "センター",
            "LINE通知スタブ",
            "通知プレビューを生成",
            "リハーサルのため実際のLINEには送信しません。",
          );
      });
    }
    for (const out of this.rows(
      "SELECT * FROM outbox WHERE status IN ('pending','retrying') AND next_attempt<=?",
      Date.now(),
    )) {
      // A previous send may have yielded while another user was deleted.
      if (!this.one("SELECT application_id FROM outbox WHERE application_id=?", out.application_id)) continue;
      if (!this.env.LINE_CHANNEL_ACCESS_TOKEN) {
        this.sql.exec(
          "UPDATE outbox SET status='configuration_required' WHERE application_id=?",
          out.application_id,
        );
        continue;
      }
      const user = this.one("SELECT * FROM users WHERE id=?", out.user_id)!;
      if (!/^U[a-f0-9]{32}$/.test(user.line_id)) {
        this.sql.exec(
          "UPDATE outbox SET status='failed' WHERE application_id=?",
          out.application_id,
        );
        continue;
      }
      // Persist retry key and next attempt before contacting LINE, including uncertain timeouts.
      const attempt = out.attempts + 1;
      const next = Date.now() + Math.min(300000, 10000 * 2 ** attempt);
      this.sql.exec(
        "UPDATE outbox SET status='retrying',attempts=?,next_attempt=? WHERE application_id=?",
        attempt,
        next,
        out.application_id,
      );
      this.sendingUsers.add(out.user_id);
      try {
        await this.schedule();
        const response = await fetch(
          "https://api.line.me/v2/bot/message/push",
          {
            method: "POST",
            headers: {
              Authorization: "Bearer " + this.env.LINE_CHANNEL_ACCESS_TOKEN,
              "Content-Type": "application/json",
              "X-Line-Retry-Key": out.retry_key,
            },
            body: JSON.stringify({
              to: user.line_id,
              messages: [{ type: "text", text: out.text }],
            }),
            signal: AbortSignal.timeout(12000),
          },
        );
        const accepted =
          response.ok ||
          (response.status === 409 &&
            !!response.headers.get("x-line-accepted-request-id"));
        if (accepted) {
          this.sql.exec(
            "UPDATE outbox SET status='accepted',accepted_at=?,request_id=? WHERE application_id=?",
            iso(),
            response.headers.get("x-line-accepted-request-id") ||
              response.headers.get("x-line-request-id"),
            out.application_id,
          );
          this.event(
            out.user_id,
            out.application_id,
            "センター",
            "LINE Messaging API",
            "プッシュ通知をAPIが受付",
            "HTTP " + response.status + "／端末への配信・既読は未確認",
          );
        } else if (
          attempt >= 5 ||
          (response.status < 500 && response.status !== 429)
        ) {
          this.sql.exec(
            "UPDATE outbox SET status='failed' WHERE application_id=?",
            out.application_id,
          );
          this.event(
            out.user_id,
            out.application_id,
            "LINE Messaging API",
            "センター",
            "通知受付に失敗",
            "HTTP " + response.status + "／審査結果は保存済み",
          );
        }
      } catch {
        if (attempt >= 5)
          this.sql.exec(
            "UPDATE outbox SET status='failed' WHERE application_id=?",
            out.application_id,
          );
        this.event(
          out.user_id,
          out.application_id,
          "センター",
          "LINE Messaging API",
          "通知の応答を確認できず",
          attempt >= 5
            ? "自動再試行終了。同じ申込の結果は保存済み。"
            : "同一の再試行キーで再送予定",
        );
      } finally {
        this.sendingUsers.delete(out.user_id);
      }
    }
    // 申込から口座振替登録までの流れ：時間で進む所（審査結果・契約時の審査）を進める
    for (const row of this.rows("SELECT user_id FROM flows WHERE due IS NOT NULL AND due<=?", Date.now())) {
      const cur = this.flowOf(row.user_id)!;
      const user = this.one("SELECT * FROM users WHERE id=?", row.user_id);
      const ev = timedEvents[cur.flow.step];
      if (!user || !ev) {
        this.sql.exec("UPDATE flows SET due=NULL WHERE user_id=?", row.user_id);
        continue;
      }
      this.ctx.storage.transactionSync(() => {
        const next = flowApply(cur.flow, ev);
        this.saveFlow(row.user_id, cur.storeId, next, null);
        this.event(row.user_id, null, "杯王スタブ", "センター",
          ev === "screening_done" ? "審査結果を受信（体験用の結果）" : "契約時の審査（2回目）の結果を受信（体験用の結果）",
          "杯王には接続していません。体験用の切り替えで決めた結果です。");
        this.enqueueTalks(user, next.talks.slice(cur.flow.talks.length), next);
      });
    }
    await this.sendTalks();
    this.sql.exec("DELETE FROM sessions WHERE expires<?", Date.now());
    this.sql.exec("DELETE FROM admin_attempts WHERE until_ms<?", Date.now());
    await this.schedule();
  }
  async sendTalks() {
    for (const out of this.rows(
      "SELECT * FROM talk_outbox WHERE status IN ('pending','retrying') AND next_attempt<=?",
      Date.now(),
    )) {
      if (!this.one("SELECT id FROM talk_outbox WHERE id=?", out.id)) continue;
      if (!this.env.LINE_CHANNEL_ACCESS_TOKEN) {
        this.sql.exec("UPDATE talk_outbox SET status='configuration_required' WHERE id=?", out.id);
        continue;
      }
      const user = this.one("SELECT * FROM users WHERE id=?", out.user_id);
      if (!user || !/^U[a-f0-9]{32}$/.test(user.line_id)) {
        this.sql.exec("UPDATE talk_outbox SET status='failed' WHERE id=?", out.id);
        continue;
      }
      // 再送キーと次の試行時刻を、LINEに送る前に保存する（応答が分からないときも同じキーで再送）
      const attempt = out.attempts + 1;
      this.sql.exec(
        "UPDATE talk_outbox SET status='retrying',attempts=?,next_attempt=? WHERE id=?",
        attempt, Date.now() + Math.min(300000, 10000 * 2 ** attempt), out.id,
      );
      this.sendingUsers.add(out.user_id);
      try {
        await this.schedule();
        const response = await fetch("https://api.line.me/v2/bot/message/push", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + this.env.LINE_CHANNEL_ACCESS_TOKEN,
            "Content-Type": "application/json",
            "X-Line-Retry-Key": out.retry_key,
          },
          body: JSON.stringify({ to: user.line_id, messages: [JSON.parse(out.payload)] }),
          signal: AbortSignal.timeout(12000),
        });
        const accepted =
          response.ok ||
          (response.status === 409 && !!response.headers.get("x-line-accepted-request-id"));
        if (accepted) {
          this.sql.exec(
            "UPDATE talk_outbox SET status='accepted',accepted_at=?,request_id=? WHERE id=?",
            iso(),
            response.headers.get("x-line-accepted-request-id") || response.headers.get("x-line-request-id"),
            out.id,
          );
          this.event(out.user_id, null, "センター", "LINE Messaging API", "トーク通知をAPIが受付：" + out.talk_id,
            "HTTP " + response.status + "／端末への配信・既読は未確認");
        } else if (attempt >= 5 || (response.status < 500 && response.status !== 429)) {
          this.sql.exec("UPDATE talk_outbox SET status='failed' WHERE id=?", out.id);
          this.event(out.user_id, null, "LINE Messaging API", "センター", "トーク通知の受付に失敗：" + out.talk_id,
            "HTTP " + response.status);
        }
      } catch {
        if (attempt >= 5) this.sql.exec("UPDATE talk_outbox SET status='failed' WHERE id=?", out.id);
        this.event(out.user_id, null, "センター", "LINE Messaging API", "トーク通知の応答を確認できず：" + out.talk_id,
          attempt >= 5 ? "自動再試行終了。" : "同一の再試行キーで再送予定");
      } finally {
        this.sendingUsers.delete(out.user_id);
      }
    }
  }
  checkDeletion(hash: string, startedAt: number) {
    if (startedAt <= (this.one("SELECT deleted_at FROM user_deletions WHERE line_hash=?", hash)?.deleted_at ?? -1))
      throw new AppError(409, "利用者が削除されました。画面を開き直してください。");
  }
}
export default {
  async fetch(r: Request, env: Env) {
    const url = new URL(r.url);
    if (url.pathname === "/api/config")
      return json({ liffId: config.liffId, stores });
    if (url.pathname.startsWith("/api/")) {
      if (!["GET", "POST"].includes(r.method))
        return json({ error: "Method not allowed" }, 405);
      const webhook = url.pathname === "/api/line/webhook";
      if (Number(r.headers.get("Content-Length") || 0) > (webhook ? 256000 : 16000))
        return json({ error: "送信内容が大きすぎます。" }, 413);
      if (
        r.method === "POST" && !webhook &&
        (r.headers.get("Origin") !== url.origin ||
          !r.headers.get("Content-Type")?.startsWith("application/json"))
      )
        return json({ error: "同じ画面から操作してください。" }, 403);
      const name = url.pathname.startsWith("/api/rehearsal/")
        ? "rehearsal"
        : "live";
      return env.CENTER.get(env.CENTER.idFromName(name)).fetch(r);
    }
    const asset = await env.ASSETS.fetch(r),
      headers = new Headers(asset.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Robots-Tag", "noindex,nofollow");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' https://static.line-scdn.net; connect-src 'self' https://*.line.me https://*.line-scdn.net; img-src 'self' data: https://*.line-scdn.net; style-src 'self'; frame-src https://access.line.me https://liff.line.me; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    return new Response(asset.body, { status: asset.status, headers });
  },
};
