/**
 * The plan: the only thing the model produces. It names a question type and picks items, places
 * and options from lists code gave it; code checks every field before anything is computed.
 * Small slips with one obvious reading are fixed and noted (a district without its state, "KL"
 * for W.P. Kuala Lumpur); anything else is refused with reasons the model can act on.
 */
import { type Place, placeName, resolveDistrict, resolveState, samePlace } from "./places.js";
import { normalize } from "./text.js";
import type { Catalog } from "./types.js";

export const QUESTION_TYPES = [
  "price",
  "trend",
  "cheapest",
  "dearest",
  "places",
  "shop_types",
  "changes",
  "basket",
  "not_covered",
  "off_topic",
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface Plan {
  type: QuestionType;
  items: number[];
  /** Where; both null means all of Malaysia. */
  place: Place;
  /** For "places": the places to compare; empty means every state, or every district of `place`. */
  places: Place[];
  /** Malay shop type key, as in the data. */
  shopType: string | null;
  /** For "trend" and "changes": the first month (YYYY-MM); null means 12 months back. */
  from: string | null;
  /** For "changes": got dearer (up) or cheaper (down). */
  direction: "up" | "down";
  /** For "changes": a Malay category key. */
  category: string | null;
}

/** How many items each question type takes. */
export const ITEM_LIMITS: Record<QuestionType, [min: number, max: number]> = {
  price: [1, 5],
  trend: [1, 3],
  cheapest: [1, 1],
  dearest: [1, 1],
  places: [1, 1],
  shop_types: [1, 1],
  changes: [0, 20],
  basket: [2, 12],
  not_covered: [0, 0],
  off_topic: [0, 0],
};

export type CheckResult =
  | { ok: true; plan: Plan; fixes: string[] }
  | { ok: false; errors: string[] };

export interface CheckContext {
  catalog: Catalog;
  /** The item codes the model was offered; it may only pick from these. */
  offered: number[];
}

const MONTH = /^(\d{4})-(\d{2})(?:-\d{2})?$/;

function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function checkPlan(raw: unknown, ctx: CheckContext): CheckResult {
  const { catalog } = ctx;
  const errors: string[] = [];
  const fixes: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["The reply must be one JSON object."] };
  }
  const r = raw as Record<string, unknown>;

  const asked = asString(r.type) as QuestionType | null;
  if (!asked || !QUESTION_TYPES.includes(asked)) {
    return { ok: false, errors: [`"type" must be one of: ${QUESTION_TYPES.join(", ")}.`] };
  }
  let type: QuestionType = asked;

  // Items: codes from the offered list.
  const rawItems = r.items === undefined || r.items === null ? [] : r.items;
  const items: number[] = [];
  if (!Array.isArray(rawItems)) {
    errors.push(`"items" must be a list of item codes.`);
  } else {
    for (const v of rawItems) {
      const code = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
      if (!Number.isInteger(code))
        errors.push(`"items" has ${JSON.stringify(v)}, not an item code.`);
      else if (!ctx.offered.includes(code))
        errors.push(`Item ${code} wasn't in the list of items.`);
      else if (!items.includes(code)) items.push(code);
    }
  }
  // Places.
  const readPlace = (stateV: unknown, districtV: unknown, label: string): Place | null => {
    const stateName = asString(stateV);
    const districtName = asString(districtV);
    let state: string | null = null;
    if (stateName) {
      state = resolveState(stateName, catalog);
      if (!state) {
        // A district or town given as the state, such as "Johor Bahru".
        const asDistrict = districtName ? null : resolveDistrict(stateName, null, catalog);
        if (asDistrict) {
          fixes.push(
            `Read ${label} "${stateName}" as the district ${asDistrict.district}, ${asDistrict.state}.`,
          );
          return asDistrict;
        }
        errors.push(`${label} "${stateName}" isn't one of the states.`);
        return null;
      }
      if (state !== stateName) fixes.push(`Read ${label} "${stateName}" as ${state}.`);
    }
    if (!districtName) return { state, district: null };
    const place = resolveDistrict(districtName, state, catalog);
    if (!place) {
      errors.push(
        state
          ? `District "${districtName}" isn't in ${state}'s list of districts.`
          : `District "${districtName}" isn't in the list of districts.`,
      );
      return null;
    }
    if (!state) fixes.push(`Added the state ${place.state} for the district ${place.district}.`);
    else if (place.district !== districtName) {
      fixes.push(`Read district "${districtName}" as ${place.district}.`);
    }
    return place;
  };
  let place = readPlace(r.state, r.district, "state") ?? { state: null, district: null };

  const places: Place[] = [];
  if (r.places !== undefined && r.places !== null) {
    if (!Array.isArray(r.places)) errors.push(`"places" must be a list.`);
    else {
      for (const p of r.places) {
        const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
        const one = readPlace(o.state, o.district, "places state");
        if (one?.state) places.push(one);
        else if (one) errors.push(`Each entry in "places" needs a state.`);
      }
    }
  }
  if (type !== "places" && places.length) {
    // Models often repeat the place in "places"; that copy goes without comment.
    const others = places.filter((p) => !samePlace(p, place));
    if (others.length === 1 && !place.state) {
      place = others[0]!;
      fixes.push(`Used ${placeName(place)}, given under "places", as the place.`);
    } else if (others.length >= 2 && !place.state && type === "price" && items.length === 1) {
      type = "places";
      fixes.push(`Compared the places named, as a "places" question.`);
    } else if (others.length) {
      fixes.push(`Ignored "places", which only "places" questions use.`);
    }
    if (type !== "places") places.length = 0;
  }
  if (type === "places" && places.length === 1 && !place.state) {
    // One place to "compare" is a comparison with the whole country.
    fixes.push(
      `Compared ${places[0]!.district ?? places[0]!.state} with the other places in the country.`,
    );
  }

  const [min, max] = ITEM_LIMITS[type];
  if (!errors.length && (items.length < min || items.length > max)) {
    errors.push(
      min === max
        ? `A "${type}" question takes ${min === 0 ? "no items" : `exactly ${min} item`}.`
        : `A "${type}" question takes ${min} to ${max} items.`,
    );
  }

  // Shop type: English or Malay.
  let shopType: string | null = null;
  const shopName = asString(r.shopType);
  if (shopName) {
    const n = normalize(shopName);
    const hit = catalog.shopTypes.find((t) => normalize(t.en) === n || normalize(t.ms) === n);
    if (hit) shopType = hit.ms;
    else
      errors.push(
        `Shop type "${shopName}" isn't one of: ${catalog.shopTypes.map((t) => t.en).join(", ")}.`,
      );
  }
  if (shopType && !["price", "cheapest", "dearest"].includes(type)) {
    fixes.push(`Ignored the shop type, which "${type}" questions don't use.`);
    shopType = null;
  }

  // First month.
  let from: string | null = null;
  const fromV = asString(r.from);
  if (fromV) {
    const m = MONTH.exec(fromV);
    const month = m ? `${m[1]}-${m[2]}` : null;
    if (!month || Number(m![2]) < 1 || Number(m![2]) > 12) {
      errors.push(`"from" must be a month written YYYY-MM.`);
    } else if (month >= catalog.latest) {
      errors.push(`"from" must be before the latest month, ${catalog.latest}.`);
    } else if (month < catalog.months[0]!) {
      fixes.push(`The data starts in ${catalog.months[0]}, so started there instead of ${month}.`);
      from = catalog.months[0]!;
    } else {
      from = month;
    }
  }

  const direction = r.direction === "down" ? "down" : "up";

  let category: string | null = null;
  const categoryName = asString(r.category);
  if (categoryName) {
    const n = normalize(categoryName);
    const hit = catalog.categories.find((c) => normalize(c.en) === n || normalize(c.ms) === n);
    if (hit) category = hit.ms;
    else errors.push(`Category "${categoryName}" isn't one of the categories.`);
  }
  if (category && type !== "changes") {
    fixes.push(`Ignored the category, which only "changes" questions use.`);
    category = null;
  }
  if (type === "changes" && place.district) {
    fixes.push(
      `Changes across items are worked out by state, so used ${place.state} instead of ${place.district}.`,
    );
    place.district = null;
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    plan: { type, items, place, places, shopType, from, direction, category },
    fixes,
  };
}

/** The plan in the shape the model writes, for the technical view. */
export function planJson(plan: Plan): Record<string, unknown> {
  return {
    type: plan.type,
    items: plan.items,
    state: plan.place.state,
    district: plan.place.district,
    ...(plan.type === "places" ? { places: plan.places } : {}),
    ...(plan.shopType ? { shopType: plan.shopType } : {}),
    ...(plan.type === "trend" || plan.type === "changes" ? { from: plan.from } : {}),
    ...(plan.type === "changes" ? { direction: plan.direction, category: plan.category } : {}),
  };
}
