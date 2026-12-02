import { AppError } from "./domain.ts";

// Verify the original bytes before parsing; never log/store the raw event body.
export async function readWebhook(request: Request, secret?: string) {
  if (!secret) throw new AppError(503, "Webhookの接続設定中です。");
  const raw = await request.arrayBuffer();
  if (raw.byteLength > 256000) throw new AppError(413, "Webhookが大きすぎます。");
  const signature = request.headers.get("x-line-signature") || "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(signature))
    throw new AppError(401, "Webhookの署名が不正です。");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "HMAC", key, Uint8Array.from(atob(signature), c => c.charCodeAt(0)), raw,
  );
  if (!valid) throw new AppError(401, "Webhookの署名が不正です。");
  let body;
  try { body = JSON.parse(new TextDecoder().decode(raw)); }
  catch { throw new AppError(400, "Webhookの形式が不正です。"); }
  if (!body || !Array.isArray(body.events))
    throw new AppError(400, "Webhookの形式が不正です。");
  return body.events.filter((event: any) => event && ["follow", "unfollow"].includes(event.type)).map((event: any) => {
    if (event.source?.type !== "user" || !/^U[a-f0-9]{32}$/.test(event.source?.userId || "") ||
      typeof event.webhookEventId !== "string" || !event.webhookEventId || event.webhookEventId.length > 128 ||
      !Number.isSafeInteger(event.timestamp) || event.timestamp < 0 || event.timestamp > Date.now() + 60000)
      throw new AppError(400, "Webhookイベントが不正です。");
    return { id: event.webhookEventId as string, lineId: event.source.userId as string,
      at: event.timestamp as number, friend: event.type === "follow" };
  });
}
