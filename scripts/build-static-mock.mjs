// ブラウザだけで動く1ファイルのHTMLを作る（サーバー不要。CSS・JS込み）
// 使い方：npm run build:mock -- <出力するHTMLのパス>
import { build } from "vite";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const out = resolve(process.argv[2] || "pdpl-flow-mock.html");
const dir = mkdtempSync(join(tmpdir(), "flowmock-"));
await build({
  configFile: false,
  logLevel: "warn",
  build: {
    outDir: dir,
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: resolve("src/flow/static-entry.ts"), formats: ["iife"], name: "FlowMock", fileName: () => "mock.js", cssFileName: "mock" },
    minify: true,
  },
});
const js = readFileSync(join(dir, "mock.js"), "utf8").replace(/<\/script/gi, "<\\/script");
const css = readFileSync(join(dir, "mock.css"), "utf8");
const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>PDPL 申込から口座振替登録まで 体験モック</title>
<style>html,body{margin:0;background:#eef1f5}${css}</style></head>
<body><header class="mock-head"><h1>PDPL 申込から口座振替登録まで 体験モック</h1><p>資料に書かれている画面・文言だけで作った画面遷移の体験用です。資料にない所は「資料に記載なし」と出しています。数字（349,200円・24回払いなど）は例です。実際の審査・契約は行いません。</p></header>
<div id="app" class="flowapp"></div><script>${js}</script></body></html>`;
writeFileSync(out, html);
console.log("wrote", out, html.length, "bytes");
