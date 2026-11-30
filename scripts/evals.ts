/**
 * Runs the eval questions through the planner and through the SQL baseline, and works out each
 * answer's key figure. The Python scorer (`npm run evals:score`) then runs the SQL on DuckDB over
 * the raw survey data and writes the results.
 *
 *   npx tsx scripts/evals.ts --base http://localhost:5181 [--only <id prefix>] [--no-baseline]
 *
 * Model calls go through a running Worker with the recorder key (RECORDER_KEY, or the local
 * .dev.vars value), so they are metered like any other. Nothing here is hand-written: every
 * figure comes from a real model call or from the data.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Answer,
  checkPlan,
  type DataSource,
  execute,
  type Plan,
  planJson,
  planSql,
} from "../packages/core/src/index.js";
import { fileSource } from "../packages/core/src/node.js";
import { PROMPT_VERSION, SQL_PROMPT_VERSION } from "../packages/planner/src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export type Key =
  | { kind: "money" | "percent"; value: number }
  | { kind: "place"; value: string }
  | { kind: "text"; value: string }
  | { kind: "item"; value: number; name: string }
  | { kind: "none" };

interface Case {
  /** "holdout" cases are never used to tune the prompt. */
  set?: "holdout";
  /** For "places" questions about the most expensive places. */
  key?: "dearest";
  id: string;
  question: string;
  plan: Record<string, unknown>;
  alternatives?: Record<string, number[]>;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/**
 * The figures an answer stands or falls on: one, or several when places or kinds of shop tie on
 * price (sugar costs RM 2.85 at every kind of shop, so any of them is "the cheapest").
 */
export function keysOf(a: Answer, data: DataSource, which?: "dearest"): Key[] {
  const f = a.facts;
  const tied = (target: unknown, kind: "place" | "text") =>
    Object.entries(f)
      .filter(([k, v]) => k.startsWith("price_") && typeof v === "number" && v === target)
      .map(([k]) => ({ kind, value: k.slice("price_".length).split("|").at(-1)! }) as Key);
  if (a.type === "places") {
    const target = which === "dearest" ? f.dearest_price : f.cheapest_price;
    return typeof target === "number" ? tied(target, "place") : [];
  }
  if (a.type === "shop_types") {
    return typeof f.cheapest_price === "number" ? tied(f.cheapest_price, "text") : [];
  }
  const one = keyOf(a, data);
  return one ? [one] : [];
}

function keyOf(a: Answer, data: DataSource): Key | null {
  const f = a.facts;
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  switch (a.type) {
    case "price":
      return num(f.price) === null ? null : { kind: "money", value: f.price as number };
    case "trend":
      return num(f.change_pct) === null ? null : { kind: "percent", value: f.change_pct as number };
    case "cheapest":
    case "dearest":
      return num(f.top_price) === null ? null : { kind: "money", value: f.top_price as number };
    case "places":
    case "shop_types":
      return null;
    case "changes": {
      const code = num(f.top_item);
      if (code === null) return null;
      const item = data.catalog.items.find((i) => i.code === code);
      return { kind: "item", value: code, name: item?.ms ?? "" };
    }
    case "basket":
      return num(f.total) === null ? null : { kind: "money", value: f.total as number };
    case "not_covered":
    case "off_topic":
      return { kind: "none" };
  }
}

export function sameKey(a: Key | null, b: Key): boolean {
  if (!a || a.kind !== b.kind) return false;
  switch (b.kind) {
    case "money":
      return Math.abs((a as typeof b).value - b.value) < 0.006;
    case "percent":
      return Math.abs((a as typeof b).value - b.value) < 0.6;
    case "place":
    case "text":
      return (a as typeof b).value.toLowerCase() === b.value.toLowerCase();
    case "item":
      return (a as typeof b).value === b.value;
    case "none":
      return true;
  }
}

/** Every combination of accepted items, at most `cap` of them. */
function combos(items: number[], alternatives: Record<string, number[]>, cap = 64): number[][] {
  let out: number[][] = [[]];
  for (const code of items) {
    const options = [code, ...(alternatives[String(code)] ?? [])];
    out = out.flatMap((prefix) => options.map((o) => [...prefix, o])).slice(0, cap);
  }
  return out;
}

async function post(base: string, path: string, body: unknown, recorder: string) {
  const res = await fetch(`${base}/api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shelf-recorder": recorder },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const e = json.error as { code: string; message: string } | undefined;
    throw new Error(`${path} ${res.status} ${e?.code}: ${e?.message}`);
  }
  return json;
}

async function main() {
  const base = arg("base") ?? "http://localhost:5181";
  const only = arg("only");
  const set = arg("set");
  const noModel = process.argv.includes("--no-model");
  const withBaseline = !noModel && !process.argv.includes("--no-baseline");
  const recorder =
    process.env.RECORDER_KEY ??
    /RECORDER_KEY=(.*)/.exec(readFileSync(join(root, "apps/web/.dev.vars"), "utf8"))?.[1]?.trim() ??
    "";
  const data = await fileSource(join(root, "data"));
  const all = data.catalog.items.map((i) => i.code);
  const file = JSON.parse(readFileSync(join(root, "evals/cases.json"), "utf8")) as {
    cases: Case[];
  };
  const cases = file.cases.filter(
    (c) => (!only || c.id.startsWith(only)) && (!set || (c.set ?? "dev") === set),
  );

  // --resume <run>: keep that run's cases that went through, and run the rest again (same prompt
  // version only), for example after the Worker was restarted part way.
  const resumeFrom = arg("resume");
  const kept = new Map<string, Record<string, unknown>>();
  if (resumeFrom) {
    const prev = JSON.parse(readFileSync(resumeFrom, "utf8")) as {
      promptVersion: string;
      cases: Record<string, unknown>[];
    };
    if (prev.promptVersion !== PROMPT_VERSION) throw new Error("that run used another prompt");
    for (const row of prev.cases) {
      const p = row.planner as { error?: string };
      const b = row.baseline as { error?: string } | undefined;
      if (!p.error && !b?.error) kept.set(String(row.id), row);
    }
    console.log(`kept ${kept.size} cases from ${resumeFrom}`);
  }
  const results = [];
  let neurons = 0;
  for (const c of cases) {
    const old = kept.get(c.id);
    if (old) {
      neurons += Number((old.planner as { neurons?: number }).neurons ?? 0);
      neurons += Number((old.baseline as { neurons?: number } | undefined)?.neurons ?? 0);
      results.push(old);
      continue;
    }
    // The accepted answers, from the expected plan and its accepted items.
    // The SQL check uses the first accepted plan that has an answer (standard chicken isn't
    // sold in Kota Kinabalu, so there the "super" grade is the reference).
    const keys: Key[] = [];
    let reference: Plan | null = null;
    let first: Plan | null = null;
    const items = (c.plan.items as number[] | undefined) ?? [];
    for (const set of combos(items, c.alternatives ?? {})) {
      const checked = checkPlan({ ...c.plan, items: set }, { catalog: data.catalog, offered: all });
      if (!checked.ok)
        throw new Error(`${c.id}: the expected plan doesn't check: ${checked.errors}`);
      first ??= checked.plan;
      const found = keysOf(await execute(checked.plan, data), data, c.key);
      if (found.length) reference ??= checked.plan;
      for (const key of found) if (!keys.some((k) => sameKey(k, key))) keys.push(key);
    }
    reference ??= first;
    if (!reference) throw new Error(`${c.id}: no plan`);

    const row: Record<string, unknown> = {
      set: c.set ?? "dev",
      keyField: c.key ?? null,
      id: c.id,
      question: c.question,
      expectedType: reference.type,
      keys,
      reference: { plan: planJson(reference), sql: planSql(reference, data.catalog) },
    };

    if (noModel) {
      row.planner = { skipped: true, correct: false };
    } else
      try {
        const asked = await post(base, "ask", { question: c.question, fresh: true }, recorder);
        const plan = asked.plan as Plan | null;
        const answer = plan ? await execute(plan, data) : null;
        const found = answer ? keysOf(answer, data, c.key) : [];
        neurons += Number(asked.neurons ?? 0);
        row.planner = {
          plan: plan ? planJson(plan) : null,
          fixes: asked.fixes,
          errors: asked.errors,
          headline: answer?.headline ?? null,
          key: found[0] ?? null,
          correct:
            !!plan &&
            plan.type === reference.type &&
            found.some((f) => keys.some((k) => sameKey(f, k))),
          attempts: asked.attempts,
          neurons: asked.neurons,
          inputTokens: asked.inputTokens,
          outputTokens: asked.outputTokens,
          latencyMs: asked.latencyMs,
          replies: asked.replies,
        };
      } catch (err) {
        row.planner = { error: String(err), correct: false };
      }

    if (withBaseline) {
      try {
        const sql = await post(base, "sql", { question: c.question }, recorder);
        neurons += Number(sql.neurons ?? 0);
        row.baseline = {
          sql: sql.sql,
          reply: sql.reply,
          neurons: sql.neurons,
          inputTokens: sql.inputTokens,
          outputTokens: sql.outputTokens,
          latencyMs: sql.latencyMs,
        };
      } catch (err) {
        row.baseline = { error: String(err) };
      }
    }
    const p = row.planner as { correct: boolean };
    console.log(`${p.correct ? "right" : "WRONG"}  ${c.id}`);
    results.push(row);
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(":", "-");
  const out = join(root, "evals", "runs", `${stamp}${only || set ? `-${only ?? set}` : ""}.json`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        ranAt: new Date().toISOString(),
        model: "@cf/google/gemma-4-26b-a4b-it",
        promptVersion: PROMPT_VERSION,
        sqlPromptVersion: SQL_PROMPT_VERSION,
        dataLatest: data.catalog.latest,
        dataLatestDay: data.catalog.latestDay,
        subset: only ?? set ?? null,
        neurons: Math.round(neurons * 10) / 10,
        cases: results,
      },
      null,
      2,
    )}\n`,
  );
  const right = results.filter((r) => (r.planner as { correct: boolean }).correct).length;
  console.log(
    `\nplanner ${right} of ${results.length} right; ${neurons.toFixed(1)} neurons; ${out}`,
  );
}

await main();
