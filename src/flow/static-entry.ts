import "./flow.css";
import { PhoneApp } from "./phone.ts";
import { LocalDriver } from "./local.ts";

const root = document.getElementById("app")!;
const stores = [
  { code: "sato-shinjuku-demo", name: "佐藤不動産 新宿店" },
  { code: "takahashi-shibuya-demo", name: "高橋不動産 渋谷店" },
];
new PhoneApp(root, new LocalDriver(stores));
