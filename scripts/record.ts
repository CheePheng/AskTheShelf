/**
 * Records the example questions' plans, made by the real model through a running Worker, into
 * apps/web/src/recorded.json. The page answers the examples from these recordings, so they work
 * instantly and cost nothing, even when the day's allowance is used up.
 *
 *   npx tsx scripts/record.ts --base http://localhost:5181
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AskResponse, Planned } from "../apps/web/src/api-types.js";
import { EXAMPLES } from "../apps/web/src/examples.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const i = process.argv.indexOf("--base");
const base = i >= 0 ? process.argv[i + 1]! : "http://localhost:5181";
const recorder =
  process.env.RECORDER_KEY ??
  /RECORDER_KEY=(.*)/.exec(readFileSync(join(root, "apps/web/.dev.vars"), "utf8"))?.[1]?.trim() ??
  "";

const plans: Record<string, Planned> = {};
let neurons = 0;
for (const { question } of EXAMPLES) {
  const res = await fetch(`${base}/api/ask`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shelf-recorder": recorder },
    body: JSON.stringify({ question, fresh: true }),
  });
  const body = (await res.json()) as AskResponse & { error?: { message: string } };
  if (!res.ok || !body.plan) {
    console.error(`not recorded: ${question}: ${body.error?.message ?? body.errors?.join(" ")}`);
    process.exit(1);
  }
  const { cached: _cached, meter: _meter, ...planned } = body;
  plans[question] = planned;
  neurons += planned.neurons;
  console.log(`${planned.plan?.type}  ${question}  (${planned.neurons} neurons)`);
}
const out = join(root, "apps/web/src/recorded.json");
writeFileSync(out, `${JSON.stringify({ recordedAt: new Date().toISOString(), plans }, null, 2)}\n`);
console.log(`saved ${out}; ${neurons.toFixed(1)} neurons`);
