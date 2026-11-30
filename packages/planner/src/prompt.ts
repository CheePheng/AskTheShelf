/**
 * What the model sees: the question, plus lists that code prepared from it (matching items,
 * places named, the states and districts). It answers with a plan, never with prices.
 */
import {
  type Candidate,
  type Catalog,
  dayName,
  displayName,
  findPlaces,
  type ItemIndex,
  monthName,
  type PlaceMention,
  type SearchResult,
} from "@shelf/core";

export const PROMPT_VERSION = "2026-11-28.4";

/** The instructions, with worked examples dated by the latest data. */
export function systemPrompt(catalog: Catalog): string {
  const year = catalog.latest.slice(0, 4);
  return `${RULES}

Examples. The item codes in them are made up: use codes from the list given with each question.
Question: How much is flour in Klang?
{"type":"price","items":[9001],"state":"Selangor","district":"Klang","places":[],"shopType":null,"from":null,"direction":null,"category":null}
Question: Which state has the cheapest bread?
{"type":"places","items":[9004],"state":null,"district":null,"places":[],"shopType":null,"from":null,"direction":null,"category":null}
Question: Are onions cheaper in Perak or Kedah?
{"type":"places","items":[9002],"state":null,"district":null,"places":[{"state":"Perak","district":null},{"state":"Kedah","district":null}],"shopType":null,"from":null,"direction":null,"category":null}
Question: Where are potatoes cheapest at wet markets in Kuantan?
{"type":"cheapest","items":[9003],"state":"Pahang","district":"Kuantan","places":[],"shopType":"Wet market","from":null,"direction":null,"category":null}
Question: Which drinks got cheaper this year?
{"type":"changes","items":[],"state":null,"district":null,"places":[],"shopType":null,"from":"${year}-01","direction":"down","category":"Ready-to-drink"}`;
}

const RULES = `You turn questions about grocery prices in Malaysia into a plan, written as one JSON object on one line. Code then works out the answer from PriceCatcher, the government's price survey of about 2,000 shops. You never write prices or answers yourself. Reply with the JSON object and nothing else.

Question types:
- "price": what items cost now. 1 to 5 items.
- "trend": how the price of named items changed over time ("how did onion prices move", "has flour gone up since May"). 1 to 3 items.
- "cheapest": which shops sell one item for the least ("which shop", "where can I buy it for the least in Klang", "paling murah"). Exactly 1 item.
- "dearest": which shops sell one item for the most ("most expensive", "priciest", "paling mahal"). Exactly 1 item.
- "places": which states or districts are cheapest or dearest for one item ("which state", "which district", "which part of Johor"), or how named places compare ("Penang or KL"). Put the places the question names in "places". Leave "places" empty to compare all the states, or set "state" alone to compare the districts of that state.
- "shop_types": whether one item is cheaper at wet markets, supermarkets, hypermarkets and other kinds of shop.
- "changes": finding which items got dearer ("direction": "up") or cheaper ("direction": "down"): all items, the items of one "category" ("which drinks got dearer"), or chosen items compared ("did rice or flour rise more"). When the question names one item and asks how its price moved, that is "trend".
- "basket": what 2 to 12 items cost together.
- "not_covered": a price question about something that isn't in the item list, such as petrol, rent, electricity or a restaurant meal.
- "off_topic": anything that isn't about prices.

Rules:
- "items": only codes from the item list given with the question. When several items fit, choose the one sold in the most shops, unless the question names a brand, size or grade. When the question names a place, choose an item sold there: the list gives the number of shops in each state named. A general word such as "eggs", "rice" or "chicken" means the most common item for it.
- "state" and "district": the place the question is about, copied exactly from the lists given. A town that isn't in the district list goes under the district it belongs to if you know it, otherwise under its state. No place named: leave both null, meaning all of Malaysia.
- "places": only for "places" questions. For every other type it is [], and the place goes in "state" and "district".
- "from": the first month (YYYY-MM) for "trend" and "changes" when the question gives a time ("this year" means January of the latest data's year, "since June" means June). Otherwise null, meaning the last 12 months.
- "shopType": only when the question names a kind of shop, and only for "price", "cheapest" or "dearest". Copy it from the list of shop types.
- "category": only for "changes", copied from the list of categories.
- Never make up item codes, places or months.

The JSON object has exactly these keys:
{"type": string, "items": number[], "state": string|null, "district": string|null, "places": [{"state": string, "district": string|null}], "shopType": string|null, "from": "YYYY-MM"|null, "direction": "up"|"down"|null, "category": string|null}`;

export interface PlannerContext {
  question: string;
  /** The user message sent to the model. */
  message: string;
  /** The item codes the model may choose. */
  offered: number[];
  candidates: Candidate[];
  places: PlaceMention[];
  search: SearchResult;
}

function itemLine(c: Candidate, categoryEn: Map<string, string>, states: string[]): string {
  const i = c.item;
  let checked = i.shops ? `${i.shops} shops` : `not checked since ${monthName(i.lastMonth)}`;
  if (i.shops && states.length) {
    checked += ` (${states.map((s) => `${displayName(s)} ${i.byState?.[s] ?? 0}`).join(", ")})`;
  }
  return `${i.code} | ${i.en} | ${i.unit} | ${categoryEn.get(i.category) ?? i.category} | ${checked}`;
}

export function buildContext(question: string, catalog: Catalog, index: ItemIndex): PlannerContext {
  const { mentions, rest } = findPlaces(question, catalog);
  const search = index.search(rest);
  const categoryEn = new Map(catalog.categories.map((c) => [c.ms, c.en]));
  const states = [...new Set(mentions.map((m) => m.place.state).filter((s): s is string => !!s))];
  const lines: string[] = [];
  lines.push(
    `The latest data is for ${monthName(catalog.latest)} (prices up to ${dayName(catalog.latestDay)}). It starts in ${monthName(catalog.months[0]!)}.`,
    "",
    `Items that match the question (code | name | pack | category | shops in the latest month${states.length ? ", and in each state named" : ""}):`,
    ...(search.candidates.length
      ? search.candidates.map((c) => itemLine(c, categoryEn, states))
      : ["(none)"]),
  );
  if (search.unmatched.length) {
    lines.push("", `Words in the question that match no item: ${search.unmatched.join(", ")}`);
  }
  lines.push("");
  if (mentions.length) {
    lines.push("Places named in the question:");
    for (const m of mentions) {
      lines.push(
        m.place.district
          ? `"${m.text}" = district "${m.place.district}", state "${m.place.state}"`
          : `"${m.text}" = state "${m.place.state}"`,
      );
    }
  } else {
    // Only when code found no place: the model may know which district a town is in.
    lines.push("States and their districts:");
    for (const state of catalog.states) {
      const name = displayName(state) === state ? "" : ` (${displayName(state)})`;
      lines.push(`${state}${name}: ${(catalog.districts[state] ?? []).join(", ")}`);
    }
  }
  lines.push(
    "",
    `Shop types: ${catalog.shopTypes.map((t) => t.en).join(", ")}`,
    `Categories: ${catalog.categories.map((c) => c.en).join("; ")}`,
    "",
    `Question: ${question}`,
  );
  return {
    question,
    message: lines.join("\n"),
    offered: search.candidates.map((c) => c.item.code),
    candidates: search.candidates,
    places: mentions,
    search,
  };
}

export function retryMessage(errors: string[]): string {
  return `That plan can't be used:\n${errors.map((e) => `- ${e}`).join("\n")}\nReply again with only the corrected JSON object.`;
}
