export const config = {
  origin: "https://pdpl-center-dev.smartchat-labo.workers.dev",
  liffId: "2011597856-B6RF0WjX",
  loginChannelId: "2011597856",
  messagingChannelId: "2011597822",
  officialAccount: "@502pmfnq",
  friendUrl: "https://line.me/R/ti/p/%40502pmfnq",
  screeningDelayMs: 3000,
  resultAmount: 500000,
};
export const stores = [
  {
    id: "sato-shinjuku",
    merchantId: "sato",
    merchant: "佐藤不動産",
    name: "新宿店",
    code: "sato-shinjuku-demo",
    color: "green",
  },
  {
    id: "takahashi-shibuya",
    merchantId: "takahashi",
    merchant: "高橋不動産",
    name: "渋谷店",
    code: "takahashi-shibuya-demo",
    color: "orange",
  },
] as const;
export const liffUrl = (params = "") =>
  config.liffId ? `https://liff.line.me/${config.liffId}/${params}` : "";
