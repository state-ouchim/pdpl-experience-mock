// サーバー（Worker）の記録を使う進行役。リハーサルと、LINE実機のLIFFで使う。
import {
  defaultDemo, newFlow, sanitizeDemo, type Demo, type Flow, type FlowEvent,
} from "./machine.ts";
import type { Driver, StoreInfo } from "./phone.ts";

export type Notice = { talk_id: string; status: string; accepted_at: string | null };
type Data = Record<string, any>;

export class ServerDriver implements Driver {
  private f: Flow = newFlow();
  notices: Notice[] = [];
  storeId: string | null = null;
  private cb: () => void = () => {};
  private timer: number | undefined;
  private hasFlow = false;
  constructor(
    public stores: StoreInfo[],
    public simulated: boolean,
    private prefix: string,
    private creds: () => Data,
  ) {}
  flow() { return this.f; }
  onChange(cb: () => void) { this.cb = cb; }
  async call(path: string, body?: Data): Promise<Data> {
    const r = await fetch(this.prefix + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error || "接続できませんでした。"), { status: r.status });
    return data;
  }
  private take(d: Data) {
    this.hasFlow = !!d.flow;
    this.storeId = d.storeId ?? null;
    this.notices = d.notifications ?? [];
    this.f = d.flow ?? newFlow(this.f.demo);
  }
  async load() {
    try { this.take(await this.call("/flow/state")); } catch (e) {
      if ((e as Data).status !== 401) throw e;
    }
  }
  private ms = 2000;
  startPolling(ms = this.ms) {
    this.ms = ms;
    clearInterval(this.timer);
    this.timer = window.setInterval(async () => {
      if (document.hidden) return;
      const before = JSON.stringify([this.f, this.notices]);
      try { await this.load(); } catch { return; }
      if (JSON.stringify([this.f, this.notices]) !== before) this.cb();
    }, ms);
  }
  async friendAdd(entry: string) {
    await this.call("/friendship", this.creds());
    void entry;
    if (!this.timer) this.startPolling();
  }
  async submit(entry: string, form: Record<string, string>) {
    this.take(await this.call("/flow/start", { ...this.creds(), entry, form, demo: this.f.demo }));
  }
  async event(ev: FlowEvent) {
    this.take(await this.call("/flow/event", { event: ev, demo: this.f.demo }));
  }
  async setDemo(p: Partial<Demo>) {
    this.f = { ...this.f, demo: sanitizeDemo({ ...this.f.demo, ...p }) };
    if (this.hasFlow) this.take(await this.call("/flow/event", { demo: this.f.demo }));
  }
  async reset() {
    if (this.hasFlow) this.take(await this.call("/flow/event", { reset: true }));
    else this.f = newFlow(defaultDemo());
    this.f = newFlow(this.f.demo);
  }
}
