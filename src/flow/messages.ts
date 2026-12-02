// トーク通知（本文とボタンだけ。ファイルは付けない）。LINE Messaging API の Flex Message にする。
// 本文は、実画面版（Rev.9の文言）のまま。資料にない本文は「資料に記載なし」と出す。
import { SCREENS } from "./screens.ts";
import { talkTarget, type Demo, type Talk } from "./machine.ts";

export const NONE_BODY = "お知らせの本文は資料に記載なし";
type Button = { label: string; screen: string };

export function talkButtons(t: Talk, demo: Demo): Button[] {
  switch (t.id) {
    case "line-talk-01": return [{ label: "審査結果を見る", screen: "line-liff-06" }];
    case "line-talk-02": return [{ label: "ボタン", screen: "line-liff-08" }]; // 文言は資料に記載なし
    case "line-talk-04":
      return [{ label: "契約条件を確認して手続きに進む", screen: demo.resume ? "line-liff-10" : "line-liff-12" }];
    case "line-talk-06":
      return [
        { label: "契約内容・書面を見る", screen: "line-liff-15" },
        { label: "お支払い口座を登録する", screen: "line-liff-16" },
      ];
    default: return [];
  }
}

export function talkBody(t: Talk): { head?: string; title?: string; paras: string[]; example: boolean } {
  const bub = SCREENS[t.id].blocks.find((b) => b.k === "bub");
  if (!bub || t.variant === "ng") return { paras: [NONE_BODY], example: false };
  const [head, ...rest] = bub.l!.split("\n");
  const example = /\d{3},\d{3}円/.test(bub.l!);
  return rest.length
    ? { head, title: rest[0], paras: rest.slice(1), example }
    : { paras: [head], example };
}

export function talkMessage(t: Talk, demo: Demo, liffUrl: (screen: string) => string) {
  const b = talkBody(t);
  const text = (s: string, o: Record<string, unknown> = {}) => ({ type: "text", text: s, wrap: true, ...o });
  const body = [
    ...(b.head ? [text(b.head, { size: "xs", color: "#6b7280" })] : []),
    ...(b.title ? [text(b.title, { weight: "bold", size: "md" })] : []),
    ...b.paras.map((p) => text(p, { size: "sm", margin: "md" })),
    ...(b.example ? [text("数字は例", { size: "xs", color: "#9ca3af", margin: "md" })] : []),
  ];
  const buttons = talkButtons(t, demo);
  const altText = [b.head, b.title, ...b.paras].filter(Boolean).join(" ").slice(0, 400);
  return {
    type: "flex",
    altText,
    contents: {
      type: "bubble",
      body: { type: "box", layout: "vertical", contents: body },
      ...(buttons.length
        ? {
            footer: {
              type: "box", layout: "vertical", spacing: "sm",
              contents: buttons.map((x) => ({
                type: "button", style: "primary", color: "#06c755", height: "sm",
                action: { type: "uri", label: x.label.slice(0, 40), uri: liffUrl(x.screen) },
              })),
            },
          }
        : {}),
    },
  };
}

export const targetsOf = (t: Talk) => talkTarget[t.id] ?? [];
