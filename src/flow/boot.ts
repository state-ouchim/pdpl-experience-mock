// /app（LINE実機のLIFF）と /rehearsal（PCだけで試す）で、申込から口座振替登録までの流れを始める。
import liff from "@line/liff";
import { config, stores } from "../config.ts";
import "./flow.css";
import { PhoneApp } from "./phone.ts";
import { ServerDriver } from "./server-driver.ts";
import { LiffApp } from "./liffpage.ts";

export async function bootFlow(root: HTMLElement, rehearsal: boolean, entry: string) {
  root.className = "flowapp";
  const infos = stores.map((s) => ({ code: s.code, name: `${s.merchant} ${s.name}` }));
  const nameOf = (code: string) => infos.find((s) => s.code === code)?.name ?? "";
  const creds = () =>
    rehearsal
      ? { person: "sample-one", friend: true }
      : { idToken: liff.getIDToken() || "", accessToken: liff.getAccessToken() || "" };
  const driver = new ServerDriver(infos, rehearsal, rehearsal ? "/api/rehearsal" : "/api", creds);
  const params = new URLSearchParams(location.search);
  if (rehearsal && params.get("view") === "liff") {
    // PCで、LINE実機のLIFFと同じ画面（トークなし）を確かめる。LINEには通信しない
    await driver.load();
    let friend = driver.flow().step !== "new" || driver.flow().talks.length > 0;
    new LiffApp(root, driver, {
      entry: entry || infos[0].code,
      friend,
      startScreen: params.get("s"),
      storeName: nameOf,
      friendUrl: config.friendUrl,
      closeWindow: () => { throw new Error("LINEの画面を閉じる操作です（PCのリハーサルでは閉じません）。"); },
      requestFriendship: async () => { friend = true; return true; },
    });
    driver.startPolling(3000);
    return;
  }
  if (rehearsal) {
    await driver.load();
    const app = new PhoneApp(root, driver);
    if (entry && driver.flow().step === "new") app.scan(entry);
    if (driver.flow().step !== "new" || driver.flow().talks.length) driver.startPolling();
    return;
  }
  if (!liff.isLoggedIn()) {
    liff.login({ redirectUri: config.origin + "/app" + location.search });
    return;
  }
  const friend = (await liff.getFriendship()).friendFlag;
  // 友だちのときだけ利用者を作る（店舗・申込は、申込を送るまで保存しない）
  if (entry && friend) await driver.call("/friendship", creds());
  else await driver.call("/session", { ...creds(), entry: entry || undefined });
  await driver.load();
  new LiffApp(root, driver, {
    entry,
    friend,
    startScreen: params.get("s"),
    storeName: nameOf,
    friendUrl: config.friendUrl,
    closeWindow: () => (liff.isInClient() ? liff.closeWindow() : window.close()),
    requestFriendship: async () => {
      if (!liff.isInClient() || !liff.isApiAvailable("requestFriendship"))
        throw new Error("LINEでこの店舗の画面を開いてください。");
      try { await liff.requestFriendship(); } catch { /* 閉じた場合も、追加済みか確かめる */ }
      return (await liff.getFriendship()).friendFlag;
    },
  });
  driver.startPolling(3000);
}
