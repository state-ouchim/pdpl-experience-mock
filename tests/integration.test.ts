import test from "node:test";
import assert from "node:assert/strict";
const origin = process.env.CENTER_TEST_ORIGIN;
test(
  "永続センター：友だち未追加・2店舗・所有権・重複防止・自動審査・通知プレビュー",
  { skip: !origin },
  async () => {
    const base = origin + "/api/rehearsal";
    let cookie = "";
    async function call(path: string, body?: unknown, session = cookie) {
      const r = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          Origin: origin!,
          "Content-Type": "application/json",
          Cookie: session,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const c = r.headers.get("Set-Cookie");
      if (c) cookie = c.split(";")[0];
      return { status: r.status, data: await r.json() };
    }
    assert.equal((await call("/me")).status, 401);
    assert.equal((await call("/session", { person: "not-real" })).status, 400);
    let response = await call("/session", {
      person: "sample-one",
      friend: false,
      entry: "sato-shinjuku-demo",
    });
    assert.equal(response.status, 200);
    const initialCount = response.data.applications.length;
    const initialVisits = response.data.visits.length;
    const revisited = await call("/session", {
      person: "sample-one",
      friend: false,
      entry: "sato-shinjuku-demo",
    });
    assert.equal(revisited.data.applications.length, initialCount);
    assert.equal(revisited.data.visits.length, initialVisits);
    assert.equal(
      (await call("/session", { person: "sample-one", entry: "invalid-store" }))
        .status,
      400,
    );
    const key = crypto.randomUUID();
    const request = {
      entry: "sato-shinjuku-demo",
      person: "sample-one",
      friend: true,
      income: 500,
      requestKey: key,
      consent: true,
      notificationConsent: true,
    };
    assert.equal(
      (await call("/application", { ...request, friend: false })).status,
      409,
    );
    assert.equal(
      (
        await call("/session", {
          person: "sample-one",
          friend: true,
          entry: "sato-shinjuku-demo",
        })
      ).status,
      200,
    );
    assert.equal(
      (await call("/application", { ...request, consent: false })).status,
      400,
    );
    response = await call("/application", request);
    assert.equal(response.status, 200);
    const user1 = response.data.user.id;
    const first = response.data.applicationId;
    assert.equal(
      (await call("/application", request)).data.applicationId,
      first,
    );
    assert.equal(
      (await call("/application", { ...request, income: 700 })).status,
      409,
    );
    assert.equal(
      (
        await call("/application", {
          ...request,
          income: -1,
          requestKey: crypto.randomUUID(),
        })
      ).status,
      400,
    );
    response = await call("/session", {
      person: "sample-one",
      friend: true,
      entry: "takahashi-shibuya-demo",
    });
    assert.equal(response.data.user.id, user1);
    const second = (
      await call("/application", {
        ...request,
        entry: "takahashi-shibuya-demo",
        income: 700,
        requestKey: crypto.randomUUID(),
      })
    ).data.applicationId;
    assert.ok(second);
    assert.notEqual(first, second);
    const firstSession = cookie;
    await call("/application", {
      ...request,
      person: "sample-two",
      requestKey: crypto.randomUUID(),
    });
    assert.equal((await call("/result?id=" + first)).status, 404);
    await new Promise((resolve) => setTimeout(resolve, 10000));
    const one = await call("/result?id=" + first, undefined, firstSession);
    assert.equal(one.data.application.amount, 500000);
    assert.equal(one.data.application.income, 5000000);
    assert.equal(one.data.application.store_id, "sato-shinjuku");
    const two = await call("/result?id=" + second, undefined, firstSession);
    assert.equal(two.data.application.amount, 500000);
    assert.equal(two.data.application.income, 7000000);
    assert.equal(two.data.application.store_id, "takahashi-shibuya");
    const saved = await call("/me", undefined, firstSession);
    assert.equal(
      saved.data.applications.find((a: any) => a.id === first).notification,
      "simulated",
    );
    assert.equal(saved.data.user.income, 7000000);
    assert.equal((await call("/admin/state")).status, 401);
    const live = await fetch(origin + "/api/me", {
      headers: { Cookie: firstSession },
    });
    assert.equal(live.status, 401);
    const forged = await fetch(origin + "/api/session", {
      method: "POST",
      headers: { Origin: origin!, "Content-Type": "application/json" },
      body: JSON.stringify({
        person: "sample-one",
        friend: true,
      }),
    });
    assert.equal(forged.status, 401);
    const csrf = await fetch(base + "/session", {
      method: "POST",
      headers: {
        Origin: "https://example.invalid",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ person: "sample-one" }),
    });
    assert.equal(csrf.status, 403);
  },
);
