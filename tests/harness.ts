import { DatabaseSync } from "node:sqlite";
import { DemoCenter } from "../worker.ts";
export function harness(overrides: Record<string, string> = {}) {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...params: any[]) {
      if (query.includes("CREATE TABLE")) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows };
    },
  };
  const center = new DemoCenter(
    {
      storage: {
        sql,
        setAlarm: async () => {},
        transactionSync(fn: () => any) {
          db.exec("BEGIN");
          try {
            const value = fn();
            db.exec("COMMIT");
            return value;
          } catch (e) {
            db.exec("ROLLBACK");
            throw e;
          }
        },
      },
    } as any,
    { LINE_CHANNEL_ACCESS_TOKEN: "fake-for-test", LINE_CHANNEL_SECRET: "test-secret", ...overrides } as any,
  );
  async function call(path: string, body: any, live = false) {
    const response = await center.fetch(
      new Request(
        "https://demo.invalid/api/" + (live ? "" : "rehearsal/") + path,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      ),
    );
    return {
      status: response.status,
      data: (await response.json()) as any,
      cookie: response.headers.get("Set-Cookie"),
    };
  }
  const count = (table: string) =>
    db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
  return { db, call, count, center };
}
