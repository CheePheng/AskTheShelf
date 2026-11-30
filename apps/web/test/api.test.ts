import { ItemIndex } from "@shelf/core";
import { describe, expect, it } from "vitest";
import { catalog } from "../../../packages/core/test/fixture.js";
import type { AskResponse, SqlResponse } from "../src/api-types.js";
import { type ApiDeps, handleApi, type MeterApi } from "../worker/api.js";
import { type MeterConfig, MeterStore } from "../worker/meter-store.js";
import { memorySql } from "./sqlite.js";

const cfg: MeterConfig = {
  dailyCap: 200,
  callReserve: 60,
  visitorCallsPerDay: 2,
  reservationTtlMs: 60_000,
  planTtlMs: 86_400_000,
  live: true,
};

function setup(
  replies: (string | Error)[],
  opts: { rate?: boolean; config?: Partial<MeterConfig> } = {},
) {
  const store = new MeterStore(memorySql());
  const c = { ...cfg, ...opts.config };
  const meter: MeterApi = {
    status: async (network) =>
      store.status(await store.visitor(network, Date.now()), Date.now(), c),
    reserve: async ({ network, recorder }) =>
      store.reserve({ visitor: await store.visitor(network, Date.now()), recorder }, Date.now(), c),
    settle: async ({ id, neurons, network }) => {
      store.settle({ id, neurons }, Date.now());
      return store.status(await store.visitor(network, Date.now()), Date.now(), c);
    },
    cachedPlan: async (key) => store.cachedPlan(key, Date.now(), c),
    rememberPlan: async (key, value) => store.rememberPlan(key, value, Date.now()),
  };
  const calls: unknown[] = [];
  let i = 0;
  const deps: ApiDeps = {
    meter,
    ai: async (_model, input) => {
      calls.push(input);
      const r = replies[i++] ?? "";
      if (r instanceof Error) throw r;
      return { response: r, usage: { prompt_tokens: 2000, completion_tokens: 60 } };
    },
    catalog: async () => catalog,
    index: async () => new ItemIndex(catalog),
    network: "203.0.113",
    recorderKey: "secret",
    rateLimit: async () => opts.rate ?? true,
    aiTimeoutMs: 1000,
  };
  return { deps, calls, store };
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://shelf.test/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const EGGS_JB = '{"type":"price","items":[1110],"state":"Johor","district":"Johor Bahru"}';
const neurons = (2000 * 9091 + 60 * 27273) / 1e6;

describe("POST /api/ask", () => {
  it("turns a question into a checked plan and meters the call", async () => {
    const { deps } = setup([EGGS_JB]);
    const res = await handleApi(
      post("ask", { question: "How much are eggs in JB?" }),
      ["ask"],
      deps,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as AskResponse;
    expect(body.plan).toMatchObject({
      type: "price",
      items: [1110],
      place: { district: "Johor Bahru" },
    });
    expect(body).toMatchObject({ cached: false, attempts: 1, model: { key: "gemma-4" } });
    expect(body.neurons).toBeCloseTo(neurons, 3);
    expect(body.meter?.spent).toBeCloseTo(neurons, 1);
    expect(body.meter?.visitorCallsLeft).toBe(1);
  });

  it("answers the same question again from the cache, at no cost", async () => {
    const { deps, calls } = setup([EGGS_JB]);
    await handleApi(post("ask", { question: "How much are eggs in JB?" }), ["ask"], deps);
    const res = await handleApi(
      post("ask", { question: "how much are EGGS in jb" }),
      ["ask"],
      deps,
    );
    const body = (await res.json()) as AskResponse;
    expect(body).toMatchObject({ cached: true, meter: null, question: "how much are EGGS in jb" });
    expect(body.plan?.items).toEqual([1110]);
    expect(calls).toHaveLength(1);
  });

  it("lets the recorder skip the cache", async () => {
    const { deps, calls } = setup([EGGS_JB, EGGS_JB]);
    await handleApi(post("ask", { question: "eggs in JB" }), ["ask"], deps);
    const res = await handleApi(
      post("ask", { question: "eggs in JB", fresh: true }, { "x-shelf-recorder": "secret" }),
      ["ask"],
      deps,
    );
    expect(((await res.json()) as AskResponse).cached).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("returns the reasons when no plan came out, and doesn't cache that", async () => {
    const { deps, calls } = setup(["not json", "still not json", EGGS_JB]);
    const body = (await (
      await handleApi(post("ask", { question: "eggs?" }), ["ask"], deps)
    ).json()) as AskResponse;
    expect(body.plan).toBeNull();
    expect(body.errors).toEqual(["The reply has no JSON object."]);
    await handleApi(post("ask", { question: "eggs?" }), ["ask"], deps);
    expect(calls).toHaveLength(3);
  });

  it("checks the request", async () => {
    const { deps } = setup([]);
    expect((await handleApi(post("ask", "{"), ["ask"], deps)).status).toBe(400);
    expect((await handleApi(post("ask", { question: " " }), ["ask"], deps)).status).toBe(400);
    const long = await handleApi(post("ask", { question: "x".repeat(201) }), ["ask"], deps);
    expect(long.status).toBe(400);
    expect(await long.json()).toMatchObject({ error: { code: "too_long" } });
  });

  it("limits visitors, bursts and the day", async () => {
    const { deps } = setup([EGGS_JB, EGGS_JB, EGGS_JB]);
    for (const q of ["a eggs", "b eggs"]) {
      expect((await handleApi(post("ask", { question: q }), ["ask"], deps)).status).toBe(200);
    }
    const third = await handleApi(post("ask", { question: "c eggs" }), ["ask"], deps);
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ error: { code: "visitor_limit" } });

    const busy = setup([EGGS_JB], { rate: false });
    const res = await handleApi(post("ask", { question: "eggs" }), ["ask"], busy.deps);
    expect(await res.json()).toMatchObject({ error: { code: "rate_limited" } });

    const capped = setup([EGGS_JB], { config: { dailyCap: 50 } });
    const r2 = await handleApi(post("ask", { question: "eggs" }), ["ask"], capped.deps);
    expect(await r2.json()).toMatchObject({ error: { code: "cap_reached" } });
  });

  it("says when the account's allowance is used up", async () => {
    const { deps } = setup([new Error("4006: you have used up your daily free allocation")]);
    const res = await handleApi(post("ask", { question: "eggs" }), ["ask"], deps);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "allowance_used" } });
  });
});

describe("POST /api/sql", () => {
  it("is only for the recorder", async () => {
    const { deps } = setup(["SELECT 1"]);
    expect((await handleApi(post("sql", { question: "eggs" }), ["sql"], deps)).status).toBe(403);
    const res = await handleApi(
      post("sql", { question: "eggs" }, { "x-shelf-recorder": "secret" }),
      ["sql"],
      deps,
    );
    const body = (await res.json()) as SqlResponse;
    expect(body.sql).toBe("SELECT 1");
    expect(body.neurons).toBeCloseTo(neurons, 3);
  });
});

describe("GET /api/status", () => {
  it("reports the allowance and the model", async () => {
    const { deps } = setup([]);
    const res = await handleApi(new Request("https://shelf.test/api/status"), ["status"], deps);
    expect(await res.json()).toMatchObject({
      live: { dailyCap: 200, available: 200, visitorCallsLeft: 2 },
      model: { key: "gemma-4" },
    });
  });
});
