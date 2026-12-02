// サーバーなしで動く、ブラウザの中だけの進行役。
import {
  apply, defaultDemo, newFlow, sanitizeForm, timedEvents,
  type Demo, type Flow, type FlowEvent,
} from "./machine.ts";
import type { Driver, StoreInfo } from "./phone.ts";

export const DELAY_MS = 3000;

export class LocalDriver implements Driver {
  simulated = true;
  private f: Flow = newFlow();
  private cb: () => void = () => {};
  private timer: number | undefined;
  constructor(public stores: StoreInfo[], private delay = DELAY_MS) {}
  flow() { return this.f; }
  onChange(cb: () => void) { this.cb = cb; }
  private set(f: Flow) {
    this.f = f;
    clearTimeout(this.timer);
    const ev = timedEvents[f.step];
    if (ev)
      this.timer = window.setTimeout(() => {
        this.f = apply(this.f, ev);
        this.set(this.f);
        this.cb();
      }, this.delay);
  }
  async friendAdd() {}
  async submit(_entry: string, form: Record<string, string>) {
    this.set(apply(this.f, "submit", sanitizeForm(form)));
  }
  async event(ev: FlowEvent) { this.set(apply(this.f, ev)); }
  async setDemo(p: Partial<Demo>) { this.f = { ...this.f, demo: { ...this.f.demo, ...p } }; }
  async reset() {
    clearTimeout(this.timer);
    this.f = newFlow(defaultDemo());
  }
}
