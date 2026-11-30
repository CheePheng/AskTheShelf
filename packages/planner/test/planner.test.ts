import { ItemIndex } from "@shelf/core";
import { describe, expect, it } from "vitest";
import { catalog } from "../../core/test/fixture.js";
import {
  buildContext,
  buildSqlContext,
  findModel,
  type ModelRunner,
  parseReply,
  parseSql,
  planQuestion,
  systemPrompt,
} from "../src/index.js";

const index = new ItemIndex(catalog);
const model = findModel("gemma-4")!;

function runner(replies: string[]): { run: ModelRunner; calls: string[][] } {
  const calls: string[][] = [];
  let i = 0;
  const run: ModelRunner = async (_m, input) => {
    calls.push(input.messages.map((m) => m.content));
    return { text: replies[i++] ?? "", usage: { prompt_tokens: 1000, completion_tokens: 50 } };
  };
  return { run, calls };
}

describe("buildContext", () => {
  it("lists the matching items and the places code found", () => {
    const c = buildContext("How much are eggs in JB?", catalog, index);
    expect(c.offered[0]).toBe(1110);
    expect(c.message).toContain("1110 | Chicken eggs, grade B | 30 eggs | Eggs | 9 shops");
    expect(c.message).toContain('"jb" = district "Johor Bahru", state "Johor"');
    expect(c.message).not.toContain("States and their districts");
    expect(c.message.endsWith("Question: How much are eggs in JB?")).toBe(true);
  });

  it("gives shop counts for the states named, so the model can pick an item sold there", () => {
    const c = buildContext("eggs in Penang or Sarawak?", catalog, index);
    expect(c.message).toContain(
      "1110 | Chicken eggs, grade B | 30 eggs | Eggs | 9 shops (Penang 2, Sarawak 1)",
    );
  });

  it("dates the worked examples by the latest data", () => {
    expect(systemPrompt(catalog)).toContain('"from":"2026-01"');
  });

  it("lists every district when it found no place, and words that matched nothing", () => {
    const c = buildContext("petrol price in Kampar", catalog, index);
    expect(c.message).toContain("States and their districts:");
    expect(c.message).toContain("Pulau Pinang (Penang): Timur Laut");
    expect(c.message).toContain("Words in the question that match no item: petrol, kampar");
    expect(c.message).toContain("(none)");
  });

  it("gives the SQL baseline the categories as stored", () => {
    const c = buildSqlContext("Which vegetables got dearer?", catalog, index);
    expect(c.message).toContain("'SAYUR-SAYURAN' (Vegetables)");
  });
});

describe("planQuestion", () => {
  it("checks the model's plan", async () => {
    const { run } = runner([
      '{"type":"price","items":[1110],"state":"Johor","district":"Johor Bahru"}',
    ]);
    const r = await planQuestion("How much are eggs in JB?", catalog, index, model, run);
    expect(r.plan).toMatchObject({
      type: "price",
      items: [1110],
      place: { district: "Johor Bahru" },
    });
    expect(r.attempts).toBe(1);
    expect(r.neurons).toBeCloseTo((1000 * 9091 + 50 * 27273) / 1e6, 6);
  });

  it("retries once with the reasons, then gives up", async () => {
    const { run, calls } = runner([
      '{"type":"price","items":[4242]}',
      '```json\n{"type":"price","items":[1110]}\n```',
    ]);
    const r = await planQuestion("How much are eggs?", catalog, index, model, run);
    expect(r.attempts).toBe(2);
    expect(r.plan?.items).toEqual([1110]);
    expect(calls[1]!.at(-1)).toContain("Item 4242 wasn't in the list of items.");

    const bad = runner(["no idea", "still no idea"]);
    const r2 = await planQuestion("How much are eggs?", catalog, index, model, bad.run);
    expect(r2.plan).toBeNull();
    expect(r2.errors).toEqual(["The reply has no JSON object."]);
  });

  it("only offers items the search found", async () => {
    const { run } = runner(['{"type":"price","items":[918]}', '{"type":"price","items":[918]}']);
    const r = await planQuestion("How much are eggs?", catalog, index, model, run);
    expect(r.plan).toBeNull();
    expect(r.errors).toEqual(["Item 918 wasn't in the list of items."]);
  });
});

describe("parsing", () => {
  it("finds the JSON object or the query", () => {
    expect(parseReply('Here: {"type":"off_topic"} done')).toEqual({
      ok: true,
      value: { type: "off_topic" },
    });
    expect(parseSql("```sql\nSELECT 1;\n```")).toBe("SELECT 1");
    expect(parseSql("WITH x AS (SELECT 1) SELECT * FROM x")).toBe(
      "WITH x AS (SELECT 1) SELECT * FROM x",
    );
    expect(parseSql("DROP TABLE prices")).toBeNull();
  });
});
