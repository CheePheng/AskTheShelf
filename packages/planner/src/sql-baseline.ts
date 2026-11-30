/**
 * The comparison for the evals: the same model, given the same lists, writes SQL over the raw
 * tables instead of a plan. This is how many "chat with your data" tools work. It runs only in
 * the evals, never for visitors.
 */
import type { Catalog, ItemIndex } from "@shelf/core";
import { buildContext, type PlannerContext } from "./prompt.js";

export const SQL_PROMPT_VERSION = "2026-11-28.1";

export const SQL_SYSTEM_PROMPT = `You answer questions about grocery prices in Malaysia by writing one DuckDB SQL query over PriceCatcher, the government's price survey. Reply with the SQL query only.

Tables:
- prices(date DATE, premise_code BIGINT, item_code BIGINT, price DOUBLE): one row for each shop, item and day a price was checked, about 2 million rows a month.
- premises(premise_code BIGINT, premise VARCHAR, address VARCHAR, premise_type VARCHAR, state VARCHAR, district VARCHAR): the shops. premise_type is one of 'Pasar Basah' (wet market), 'Pasar Raya / Supermarket', 'Hypermarket', 'Kedai Runcit' (grocery shop), 'Pasar Mini' (mini market), 'Borong' (wholesaler).
- items(item_code BIGINT, item VARCHAR, unit VARCHAR, item_group VARCHAR, item_category VARCHAR): the items, with Malay names and categories.

How prices are summarised:
- A shop's price for an item in a month is the median of the days it was checked. The typical price in a place is the median of those shop prices. Leave out prices of 0.
- "Now" means the latest month. Over time means one typical price per month. Changes compare the first month with the latest, counting only items with at least 20 shops in both months (5 within one state).
- For cheapest and dearest shops, leave out unusual prices: below Q1 - 3 * max(Q3 - Q1, 0.05 * median) or above Q3 + 3 * max(Q3 - Q1, 0.05 * median), with the quartiles taken over that month's shop prices for the item across the whole country.
- When several items fit, use the one sold in the most shops, unless the question names a brand, size or grade.

Put the answer in the first row of the result: for example the typical price, the cheapest shop and its price, the cheapest place and its price, or the item that rose most and by how much.`;

export interface SqlContext {
  question: string;
  message: string;
  planner: PlannerContext;
}

export function buildSqlContext(question: string, catalog: Catalog, index: ItemIndex): SqlContext {
  const planner = buildContext(question, catalog, index);
  // Same lists as the planner, with the categories as the data stores them.
  const message = planner.message.replace(
    /^Categories: .*$/m,
    `Categories (item_category, then English): ${catalog.categories.map((c) => `'${c.ms}' (${c.en})`).join("; ")}`,
  );
  return { question, message, planner };
}

/** The query in a reply, without code fences. */
export function parseSql(text: string): string | null {
  const fenced = /```(?:sql)?\s*([\s\S]*?)```/i.exec(text);
  const sql = (fenced ? fenced[1]! : text).trim().replace(/;\s*$/, "");
  return /^\s*(with|select)\b/i.test(sql) ? sql : null;
}
