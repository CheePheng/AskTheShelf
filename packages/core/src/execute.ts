/**
 * Works out the answer to a checked plan from the data, and writes it in plain words. Every
 * number on the page comes from here; the model never sees the prices.
 */
import { type Place, placeKey, placeName, samePlace } from "./places.js";
import type { Plan, QuestionType } from "./plan.js";
import type { ShopQuery } from "./shops.js";
import type { CatalogItem, DataSource, ItemData, Point, Series } from "./types.js";
import {
  capitalize,
  count,
  dayName,
  itemLabel,
  itemName,
  list,
  median,
  money,
  monthName,
  percent,
  quantile,
  round2,
  shiftMonth,
  titleCase,
} from "./words.js";

export type Chart =
  | {
      kind: "line";
      months: string[];
      series: { label: string; values: (number | null)[]; main: boolean }[];
      /** The months whose points open their shop list: the ones with shop-by-shop prices. */
      drill?: { item: number; place: Place; months: string[] };
    }
  | {
      kind: "bars";
      format: "money" | "percent";
      bars: { label: string; value: number; main: boolean; note?: string; drill?: ShopQuery }[];
      reference?: { label: string; value: number };
    }
  | {
      kind: "dots";
      /** Every shop price, with the ones in the table marked. */
      dots: { price: number; listed: boolean; unusual: boolean }[];
      typical: number;
      fence: [number, number] | null;
      /** The shops the dots come from; a price range narrows it. */
      drill?: ShopQuery;
    };

export interface Table {
  columns: { key: string; label: string; numeric?: boolean }[];
  rows: Record<string, string | number | null>[];
}

/** The figure an answer leads with, set as a shelf label. */
export interface Label {
  /** What the figure is for: an item, or a number of items. */
  title: string;
  /** The pack size, when the title is an item. */
  detail: string | null;
  /** Where the figure is from. */
  place: string;
  /** The month the figure is for (YYYY-MM). */
  month: string;
  figure: { value: number; format: "money" | "percent" };
  caption: string;
}

export interface Answer {
  type: QuestionType;
  label: Label | null;
  /** The answer in one sentence. */
  headline: string;
  details: string[];
  /** Thin data, an older month used, prices left out. */
  warnings: string[];
  chart: Chart | null;
  table: Table | null;
  /** What the figures are based on. */
  basis: string;
  /** The answer's key numbers, for evals and tests. */
  facts: Record<string, number | string | null>;
  /** The shops behind the main figure, when there is one list of them. */
  shops?: ShopQuery & { count: number };
}

/** Fewer shops than this and an answer says to treat it as a rough guide. */
export const FEW_SHOPS = 3;
/** For "what changed" lists, items need this many shops at both ends. */
const MIN_SHOPS_CHANGES = { national: 20, state: 5, chosen: 3 };

interface Ctx {
  plan: Plan;
  data: DataSource;
  months: string[];
  latest: string;
  item(code: number): CatalogItem;
}

export async function execute(plan: Plan, data: DataSource): Promise<Answer> {
  const byCode = new Map(data.catalog.items.map((i) => [i.code, i]));
  const ctx: Ctx = {
    plan,
    data,
    months: data.catalog.months,
    latest: data.catalog.latest,
    item(code) {
      const it = byCode.get(code);
      if (!it) throw new Error(`unknown item ${code}`);
      return it;
    },
  };
  switch (plan.type) {
    case "price":
      return plan.shopType ? priceAtShopType(ctx) : price(ctx);
    case "trend":
      return trend(ctx);
    case "cheapest":
    case "dearest":
      return shops(ctx);
    case "places":
      return places(ctx);
    case "shop_types":
      return shopTypes(ctx);
    case "changes":
      return changes(ctx);
    case "basket":
      return basket(ctx);
    case "not_covered":
      return notCovered(ctx);
    case "off_topic":
      return offTopic(ctx);
  }
}

// ---- helpers ----

function seriesAt(data: ItemData, place: Place): Series | undefined {
  if (!place.state) return data.national;
  if (!place.district) return data.state[place.state];
  return data.district[`${place.state}|${place.district}`];
}

/** The latest month with a figure, looking back at most `back` months. */
function latestPoint(
  ctx: Ctx,
  series: Series | undefined,
  back = 2,
): { month: string; point: Point } | null {
  if (!series) return null;
  const last = ctx.months.length - 1;
  for (let i = last; i >= Math.max(0, last - back); i--) {
    const p = series[i];
    if (p) return { month: ctx.months[i]!, point: p };
  }
  return null;
}

function pointIn(ctx: Ctx, series: Series | undefined, month: string): Point | null {
  const i = ctx.months.indexOf(month);
  return i >= 0 ? (series?.[i] ?? null) : null;
}

function upTo(ctx: Ctx, month: string): string {
  return month === ctx.latest ? ` (prices up to ${dayName(ctx.data.catalog.latestDay)})` : "";
}

/** "From PriceCatcher…: 48 shops in Johor Bahru, November 2026 (prices up to 27 November)." */
function basisLine(ctx: Ctx, shops: number, place: Place, month: string, noun = "shop"): string {
  return (
    `From PriceCatcher, the government's price survey: ${count(shops, noun)} in ${placeName(place)}, ` +
    `${monthName(month)}${upTo(ctx, month)}. A typical price is the median: half the shops charge less.`
  );
}

/** For answers that cover several items or places. */
function basisEach(ctx: Ctx, what: string, month: string): string {
  return `From PriceCatcher, the government's price survey: the typical (median) shop price ${what}, ${monthName(month)}${upTo(ctx, month)}.`;
}

function fewShops(shops: number, where: string, noun = "shop"): string | null {
  return shops < FEW_SHOPS
    ? `Only ${count(shops, noun)} in ${where} ${shops === 1 ? "was" : "were"} checked, so treat this as a rough guide.`
    : null;
}

function olderMonth(ctx: Ctx, month: string, where: string): string | null {
  return month === ctx.latest
    ? null
    : `No shop in ${where} was checked for this in ${monthName(ctx.latest)}, so this is from ${monthName(month)}.`;
}

/** "RM 0.40 (3%) less than" or "about the same as". */
function versus(value: number, other: number): string {
  const diff = value - other;
  if (Math.abs(diff) / other < 0.01) return "about the same as";
  return `${money(Math.abs(diff))} (${percent(diff / other)}) ${diff < 0 ? "less" : "more"} than`;
}

function changeWords(from: number, to: number): string {
  const f = (to - from) / from;
  if (Math.abs(f) < 0.01) return "about the same";
  return `${f > 0 ? "up" : "down"} ${percent(f)}`;
}

/** The months among `months` that have shop-by-shop prices. */
function drillMonths(ctx: Ctx, months: string[]): string[] {
  return months.filter((m) => ctx.data.catalog.shopMonths.includes(m));
}

function lineMonths(ctx: Ctx, from: string): { months: string[]; start: number } {
  const start = Math.max(0, ctx.months.indexOf(from));
  return { months: ctx.months.slice(start), start };
}

interface ShopRow {
  code: number;
  price: number;
  name: string;
  address: string;
  type: string | null;
  state: string;
  district: string;
  unusual: boolean;
}

async function shopRows(
  ctx: Ctx,
  data: ItemData,
  place: Place,
  shopType: string | null,
  month: string,
): Promise<ShopRow[]> {
  const list = data.shops[month];
  if (!list) return [];
  const premises = await ctx.data.premises();
  const fence = data.fence[month];
  const rows: ShopRow[] = [];
  for (const [code, price] of list) {
    const p = premises[String(code)];
    if (!p) continue;
    const [name, address, type, state, district] = p;
    if (place.state && state !== place.state) continue;
    if (place.district && district !== place.district) continue;
    if (shopType && type !== shopType) continue;
    const unusual = fence ? price < fence[0] || price > fence[1] : false;
    rows.push({ code, price, name, address, type, state, district, unusual });
  }
  return rows;
}

/** The latest shop month with any matching shop. */
async function latestShops(
  ctx: Ctx,
  data: ItemData,
  place: Place,
  shopType: string | null,
): Promise<{ month: string; rows: ShopRow[] }> {
  const months = [...ctx.data.catalog.shopMonths].reverse();
  for (const month of months) {
    const rows = await shopRows(ctx, data, place, shopType, month);
    if (rows.length) return { month, rows };
  }
  return { month: ctx.latest, rows: [] };
}

function shopTypeEn(ctx: Ctx, ms: string | null): string {
  if (!ms) return "shop";
  return ctx.data.catalog.shopTypes.find((t) => t.ms === ms)?.en ?? ms;
}

function plural(typeEn: string): string {
  const lower = typeEn.toLowerCase();
  return lower.endsWith("s") ? lower : `${lower}s`;
}

function empty(ctx: Ctx, headline: string, details: string[] = []): Answer {
  return {
    type: ctx.plan.type,
    headline,
    details,
    warnings: [],
    label: null,
    chart: null,
    table: null,
    basis: `From PriceCatcher, the government's price survey, ${monthName(ctx.data.catalog.months[0]!)} to ${monthName(ctx.latest)}.`,
    facts: {},
  };
}

// ---- question types ----

async function price(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const place = plan.place;
  const where = placeName(place);
  const items = plan.items.map((c) => ctx.item(c));
  const datas = await Promise.all(items.map((i) => ctx.data.item(i.code)));

  if (items.length > 1) {
    const rows: Record<string, string | number | null>[] = [];
    const facts: Record<string, number | string | null> = {};
    const parts: string[] = [];
    const warnings: string[] = [];
    const month = ctx.latest;
    const thin: CatalogItem[] = [];
    items.forEach((item, i) => {
      const d = datas[i]!;
      const at = latestPoint(ctx, seriesAt(d, place));
      const nat = at ? pointIn(ctx, d.national, at.month) : null;
      rows.push({
        item: itemLabel(item),
        price: at ? round2(at.point[0]) : null,
        shops: at ? at.point[1] : 0,
        ...(place.state ? { national: nat ? round2(nat[0]) : null } : {}),
      });
      facts[`price_${item.code}`] = at ? at.point[0] : null;
      if (at) {
        parts.push(`${itemName(item)} ${money(at.point[0])}`);
        if (at.month !== ctx.latest) {
          warnings.push(
            `${capitalize(item.en)}: no shop in ${where} was checked in ${monthName(ctx.latest)}, so its price is from ${monthName(at.month)}.`,
          );
        }
        if (at.point[1] < FEW_SHOPS) thin.push(item);
      } else {
        warnings.push(`${capitalize(item.en)}: no recent prices in ${where}.`);
      }
    });
    if (!parts.length) return empty(ctx, `There are no recent prices for these items in ${where}.`);
    if (thin.length) {
      warnings.push(
        `Fewer than ${FEW_SHOPS} shops in ${where} were checked for ${list(thin.map(itemName))}, so treat ${thin.length === 1 ? "that price" : "those prices"} as a rough guide.`,
      );
    }
    return {
      type: plan.type,
      label: null,
      headline: `Typical prices in ${where}, ${monthName(month)}: ${list(parts)}.`,
      details: [],
      warnings,
      chart: null,
      table: {
        columns: [
          { key: "item", label: "Item" },
          { key: "price", label: where, numeric: true },
          ...(place.state ? [{ key: "national", label: "Malaysia", numeric: true }] : []),
          { key: "shops", label: "Shops", numeric: true },
        ],
        rows,
      },
      basis: basisEach(ctx, `of each item in ${where}`, month),
      facts,
    };
  }

  const item = items[0]!;
  const d = datas[0]!;
  const series = seriesAt(d, place);
  const at = latestPoint(ctx, series);
  if (!at) {
    return empty(
      ctx,
      `There are no recent prices for ${itemName(item)} in ${where}.`,
      item.shops
        ? [
            `It was checked in ${count(item.shops, "shop")} across Malaysia in ${monthName(ctx.latest)}.`,
          ]
        : [`It was last checked in ${monthName(item.lastMonth)}.`],
    );
  }
  const [typical, shops] = at.point;
  const details: string[] = [];
  const facts: Record<string, number | string | null> = { price: typical, shops, month: at.month };
  if (place.state) {
    const nat = pointIn(ctx, d.national, at.month);
    if (nat) {
      details.push(`That's ${versus(typical, nat[0])} across Malaysia (${money(nat[0])}).`);
      facts.national = nat[0];
    }
  }
  const yearAgo = pointIn(ctx, series, shiftMonth(at.month, -12));
  if (yearAgo) {
    details.push(
      `A year earlier, in ${monthName(shiftMonth(at.month, -12))}, it was ${money(yearAgo[0])} (${changeWords(yearAgo[0], typical)}).`,
    );
    facts.year_ago = yearAgo[0];
  }
  const { rows } = await latestShops(ctx, d, place, null);
  const usual = rows.filter((r) => !r.unusual).map((r) => r.price);
  if (usual.length >= 5) {
    const q1 = quantile(usual, 0.25)!;
    const q3 = quantile(usual, 0.75)!;
    details.push(
      q3 - q1 < 0.005
        ? `Most shops charge the same: ${money(q1)}.`
        : `Most shops charge between ${money(q1)} and ${money(q3)} (the middle half).`,
    );
  }
  const warnings = [olderMonth(ctx, at.month, where), fewShops(shops, where)].filter(
    (w): w is string => !!w,
  );
  const from = shiftMonth(ctx.latest, -12);
  const { months, start } = lineMonths(ctx, from);
  const lines = [
    { label: where, values: (series ?? []).slice(start).map((p) => (p ? p[0] : null)), main: true },
  ];
  if (place.state) {
    lines.push({
      label: "Malaysia",
      values: d.national.slice(start).map((p) => (p ? p[0] : null)),
      main: false,
    });
  }
  return {
    type: plan.type,
    label: {
      title: item.en,
      detail: item.unit,
      place: where,
      month: at.month,
      figure: { value: typical, format: "money" },
      caption: "Typical price",
    },
    headline: `${itemName(item)} costs about ${money(typical)} in ${where} (${monthName(at.month)}).`,
    details,
    warnings,
    chart: {
      kind: "line",
      months,
      series: lines,
      drill: { item: item.code, place, months: drillMonths(ctx, months) },
    },
    table: null,
    basis: basisLine(ctx, shops, place, at.month),
    facts,
    ...(drillMonths(ctx, [at.month]).length
      ? { shops: { item: item.code, place, shopType: null, month: at.month, count: shops } }
      : {}),
  };
}

async function priceAtShopType(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const place = plan.place;
  const where = placeName(place);
  const typeEn = shopTypeEn(ctx, plan.shopType);
  const item = ctx.item(plan.items[0]!);
  const d = await ctx.data.item(item.code);
  const { month, rows } = await latestShops(ctx, d, place, plan.shopType);
  if (!rows.length) {
    return empty(
      ctx,
      `No ${plural(typeEn)} in ${where} were checked for ${itemName(item)} recently.`,
    );
  }
  const typical = median(rows.map((r) => r.price))!;
  const details: string[] = [];
  const facts: Record<string, number | string | null> = {
    price: round2(typical),
    shops: rows.length,
    month,
  };
  const all = await shopRows(ctx, d, place, null, month);
  const allTypical = median(all.map((r) => r.price));
  if (allTypical !== null && all.length > rows.length) {
    details.push(
      `That's ${versus(typical, allTypical)} the typical price across all shops there (${money(allTypical)}).`,
    );
    facts.all_shops = round2(allTypical);
  }
  if (plan.items.length > 1) details.push("Only the first item is shown for a shop type.");
  return {
    type: plan.type,
    label: {
      title: item.en,
      detail: item.unit,
      place: where,
      month,
      figure: { value: round2(typical), format: "money" },
      caption: `Typical at ${plural(typeEn)}`,
    },
    headline: `At ${plural(typeEn)} in ${where}, ${itemName(item)} costs about ${money(typical)} (${monthName(month)}).`,
    details,
    warnings: [
      olderMonth(ctx, month, where),
      fewShops(rows.length, where, typeEn.toLowerCase()),
    ].filter((w): w is string => !!w),
    chart: {
      kind: "dots",
      dots: all.map((r) => ({
        price: r.price,
        listed: r.type === plan.shopType,
        unusual: r.unusual,
      })),
      typical: round2(typical),
      fence: d.fence[month] ?? null,
      drill: { item: item.code, place, shopType: null, month },
    },
    table: null,
    basis: basisLine(ctx, rows.length, place, month, typeEn.toLowerCase()),
    facts,
    shops: { item: item.code, place, shopType: plan.shopType, month, count: rows.length },
  };
}

async function trend(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const place = plan.place;
  const where = placeName(place);
  const from = plan.from ?? shiftMonth(ctx.latest, -12);
  const { months, start } = lineMonths(ctx, from);
  const items = plan.items.map((c) => ctx.item(c));
  const datas = await Promise.all(items.map((i) => ctx.data.item(i.code)));
  const facts: Record<string, number | string | null> = {};
  const details: string[] = [];
  const warnings: string[] = [];
  const sentences: string[] = [];
  const lines: { label: string; values: (number | null)[]; main: boolean }[] = [];

  items.forEach((item, i) => {
    const series = (seriesAt(datas[i]!, place) ?? []).slice(start);
    const values = series.map((p) => (p ? p[0] : null));
    lines.push({ label: items.length > 1 ? capitalize(item.en) : where, values, main: true });
    const first = values.findIndex((v) => v !== null);
    const last = values.findLastIndex((v) => v !== null);
    if (first < 0 || first === last) {
      warnings.push(`${capitalize(item.en)}: not enough prices in ${where} over these months.`);
      return;
    }
    const a = values[first]!;
    const b = values[last]!;
    const f = (b - a) / a;
    const key = items.length > 1 ? `_${item.code}` : "";
    facts[`start${key}`] = a;
    facts[`end${key}`] = b;
    facts[`change_pct${key}`] = Math.round(f * 1000) / 10;
    facts[`start_month${key}`] = months[first]!;
    facts[`end_month${key}`] = months[last]!;
    const span = `${monthName(months[first]!)} to ${monthName(months[last]!)}`;
    if (items.length === 1) {
      sentences.push(
        Math.abs(f) < 0.01
          ? `${itemName(item)} in ${where} stayed about the same from ${span}: ${money(a)}, then ${money(b)}.`
          : `${itemName(item)} in ${where} went from ${money(a)} in ${monthName(months[first]!)} to ${money(b)} in ${monthName(months[last]!)}, ${changeWords(a, b)}.`,
      );
      let hi = first;
      let lo = first;
      values.forEach((v, j) => {
        if (v === null) return;
        if (v > values[hi]!) hi = j;
        if (v < values[lo]!) lo = j;
      });
      if (hi !== lo && (values[hi]! - values[lo]!) / values[lo]! >= 0.02) {
        details.push(
          `It was dearest in ${monthName(months[hi]!)} (${money(values[hi]!)}) and cheapest in ${monthName(months[lo]!)} (${money(values[lo]!)}).`,
        );
      }
      if (place.state) {
        const nat = datas[i]!.national.slice(start).map((p) => (p ? p[0] : null));
        const na = nat[first];
        const nb = nat[last];
        if (na && nb) {
          details.push(`Across Malaysia it was ${changeWords(na, nb)} over the same months.`);
          lines.push({ label: "Malaysia", values: nat, main: false });
        }
      }
      const lastPoint = series[last];
      const few = lastPoint ? fewShops(lastPoint[1], where) : null;
      if (few) warnings.push(few);
    } else {
      sentences.push(`${itemName(item)} ${changeWords(a, b)} (${money(a)} to ${money(b)})`);
    }
  });

  if (!Object.keys(facts).length) {
    return empty(ctx, `There aren't enough prices in ${where} to show how this changed.`);
  }
  const headline =
    items.length === 1
      ? sentences[0]!
      : `From ${monthName(from)} to ${monthName(ctx.latest)} in ${where}: ${list(sentences)}.`;
  const only = items.length === 1 ? items[0]! : null;
  return {
    type: plan.type,
    label:
      only && typeof facts.change_pct === "number"
        ? {
            title: only.en,
            detail: only.unit,
            place: where,
            month: String(facts.end_month),
            figure: { value: facts.change_pct, format: "percent" },
            caption: `Change since ${monthName(String(facts.start_month))}`,
          }
        : null,
    headline,
    details,
    warnings,
    chart: {
      kind: "line",
      months,
      series: lines,
      ...(only ? { drill: { item: only.code, place, months: drillMonths(ctx, months) } } : {}),
    },
    table: null,
    basis: `From PriceCatcher, the government's price survey: the typical (median) shop price in ${where} each month, ${monthName(months[0]!)} to ${monthName(ctx.latest)} (prices up to ${dayName(ctx.data.catalog.latestDay)}).`,
    facts,
  };
}

async function shops(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const cheapest = plan.type === "cheapest";
  const place = plan.place;
  const where = placeName(place);
  const typeEn = plan.shopType ? shopTypeEn(ctx, plan.shopType) : null;
  const item = ctx.item(plan.items[0]!);
  const d = await ctx.data.item(item.code);
  const { month, rows } = await latestShops(ctx, d, place, plan.shopType);
  const kind = typeEn ? plural(typeEn) : "shops";
  if (!rows.length) {
    return empty(ctx, `No ${kind} in ${where} were checked for ${itemName(item)} recently.`);
  }
  const usual = rows.filter((r) => !r.unusual);
  const unusual = rows.length - usual.length;
  const ranked = [...usual].sort((a, b) =>
    cheapest ? a.price - b.price || a.code - b.code : b.price - a.price || a.code - b.code,
  );
  const listed = ranked.slice(0, 10);
  const top = listed[0];
  const typical = median(rows.map((r) => r.price))!;
  const facts: Record<string, number | string | null> = {
    top_price: top?.price ?? null,
    top_shop: top?.code ?? null,
    shops: rows.length,
    unusual,
    typical: round2(typical),
    month,
  };
  if (!top) {
    return empty(
      ctx,
      `Every price for ${itemName(item)} in ${where} looked unusual, so there's no list.`,
    );
  }
  const ties = ranked.filter((r) => r.price === top.price).length;
  const shopWhere = (r: ShopRow) =>
    place.district
      ? titleCase(r.address)
      : `${r.district}, ${placeName({ state: r.state, district: null })}`;
  const headline =
    ties > 1
      ? `${ties} ${kind} in ${where} share the ${cheapest ? "lowest" : "highest"} price for ${itemName(item)}: ${money(top.price)} (${monthName(month)}).`
      : `The ${cheapest ? "cheapest" : "dearest"} ${itemName(item)} in ${where} was ${money(top.price)} at ${titleCase(top.name)}${place.district ? "" : ` in ${shopWhere(top)}`} (${monthName(month)}).`;
  const details = [
    `The typical price there was ${money(typical)}, across ${count(rows.length, typeEn ? typeEn.toLowerCase() : "shop")}.`,
  ];
  const fence = d.fence[month];
  if (unusual && fence) {
    details.push(
      `${count(unusual, "unusual price was", "unusual prices were")} left out (below ${money(fence[0])} or above ${money(fence[1])}): most likely typing mistakes or a different pack size.`,
    );
  }
  return {
    type: plan.type,
    label: {
      title: item.en,
      detail: item.unit,
      place: where,
      month,
      figure: { value: top.price, format: "money" },
      caption: `${cheapest ? "Cheapest" : "Dearest"}, at ${titleCase(top.name)}`,
    },
    headline,
    details,
    warnings: [olderMonth(ctx, month, where), fewShops(rows.length, where)].filter(
      (w): w is string => !!w,
    ),
    chart: {
      kind: "dots",
      dots: rows.map((r) => ({ price: r.price, listed: listed.includes(r), unusual: r.unusual })),
      typical: round2(typical),
      fence: fence ?? null,
      drill: { item: item.code, place, shopType: plan.shopType, month },
    },
    table: {
      columns: [
        { key: "shop", label: "Shop" },
        { key: "where", label: place.district ? "Address" : "Area" },
        { key: "type", label: "Type" },
        { key: "price", label: "Price", numeric: true },
      ],
      rows: listed.map((r) => ({
        shop: titleCase(r.name),
        where: shopWhere(r),
        type: shopTypeEn(ctx, r.type),
        price: r.price,
      })),
    },
    basis: basisLine(ctx, rows.length, place, month, typeEn ? typeEn.toLowerCase() : "shop"),
    facts,
    shops: { item: item.code, place, shopType: plan.shopType, month, count: rows.length },
  };
}

async function places(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const { catalog } = ctx.data;
  const item = ctx.item(plan.items[0]!);
  const d = await ctx.data.item(item.code);
  let compared: Place[];
  let highlight: Place[] = [];
  let scope: string;
  if (plan.places.length >= 2) {
    compared = plan.places;
    highlight = plan.places;
    scope = "";
  } else {
    const named = plan.places[0] ?? (plan.place.district ? plan.place : null);
    const state = named?.district ? named.state : plan.place.state;
    if (named) highlight = [named];
    if (state && (named?.district || !named)) {
      compared = (catalog.districts[state] ?? []).map((district) => ({ state, district }));
      scope = `the districts of ${placeName({ state, district: null })}`;
    } else {
      compared = catalog.states.map((s) => ({ state: s, district: null }));
      scope = "the states";
    }
  }
  const month = ctx.latest;
  const priced = compared
    .map((p) => ({ place: p, point: pointIn(ctx, seriesAt(d, p), month) }))
    .filter((x): x is { place: Place; point: Point } => x.point !== null)
    .sort((a, b) => a.point[0] - b.point[0] || placeKey(a.place).localeCompare(placeKey(b.place)));
  const missing = compared.filter((p) => !priced.some((x) => samePlace(x.place, p)));
  if (priced.length < 2) {
    if (missing.length && missing.length <= 3) {
      return empty(
        ctx,
        `No shop in ${list(missing.map(placeName))} was checked for ${itemName(item)} in ${monthName(month)}, so the places can't be compared on it.`,
        [
          "Shops in different states often stock different brands and packs. Try naming one, or ask about each place on its own.",
        ],
      );
    }
    return empty(
      ctx,
      `There aren't enough prices for ${itemName(item)} in ${monthName(month)} to compare these places.`,
    );
  }
  const lo = priced[0]!;
  const hi = priced.at(-1)!;
  const nat = pointIn(ctx, d.national, month);
  const facts: Record<string, number | string | null> = {
    cheapest_place: placeKey(lo.place),
    cheapest_price: lo.point[0],
    dearest_place: placeKey(hi.place),
    dearest_price: hi.point[0],
    places: priced.length,
    month,
  };
  for (const x of priced) facts[`price_${placeKey(x.place)}`] = x.point[0];
  let headline: string;
  const details: string[] = [];
  if (plan.places.length === 2 && priced.length === 2) {
    headline =
      Math.abs(hi.point[0] - lo.point[0]) / lo.point[0] < 0.01
        ? `${itemName(item)} costs about the same in ${placeName(lo.place)} (${money(lo.point[0])}) and ${placeName(hi.place)} (${money(hi.point[0])}), ${monthName(month)}.`
        : `${itemName(item)} is cheaper in ${placeName(lo.place)} (${money(lo.point[0])}) than in ${placeName(hi.place)} (${money(hi.point[0])}), ${monthName(month)}.`;
  } else if (hi.point[0] - lo.point[0] < 0.005) {
    headline = `In ${monthName(month)}, ${itemName(item)} cost the same in every place with prices: ${money(lo.point[0])}.`;
    if (scope)
      details.push(
        `Compared across ${scope}: ${count(priced.length, "place")} had prices that month.`,
      );
  } else {
    headline = `In ${monthName(month)}, ${itemName(item)} was cheapest in ${placeName(lo.place)} (${money(lo.point[0])}) and dearest in ${placeName(hi.place)} (${money(hi.point[0])}).`;
    for (const h of highlight) {
      const rank = priced.findIndex((x) => samePlace(x.place, h));
      if (rank > 0 && rank < priced.length - 1) {
        details.push(
          `${placeName(h)} was ${ordinal(rank + 1)} cheapest of ${priced.length}, at ${money(priced[rank]!.point[0])}.`,
        );
      }
    }
    if (scope) details.push(`Compared across ${scope} with prices that month.`);
  }
  if (nat) details.push(`The typical price across Malaysia was ${money(nat[0])}.`);
  const thin = priced.filter((x) => x.point[1] < FEW_SHOPS);
  const warnings: string[] = [];
  if (thin.length) {
    warnings.push(
      `Fewer than ${FEW_SHOPS} shops were checked in ${list(thin.map((x) => placeName(x.place)))}, so ${thin.length === 1 ? "that figure is" : "those figures are"} a rough guide.`,
    );
  }
  if (missing.length && missing.length <= 5) {
    warnings.push(`No prices in ${monthName(month)} for ${list(missing.map(placeName))}.`);
  } else if (missing.length) {
    warnings.push(`${count(missing.length, "place")} had no prices in ${monthName(month)}.`);
  }
  return {
    type: plan.type,
    label: {
      title: item.en,
      detail: item.unit,
      place: placeName(lo.place),
      month,
      figure: { value: lo.point[0], format: "money" },
      caption:
        hi.point[0] - lo.point[0] < 0.005
          ? `The same in all ${priced.length} places`
          : priced.length === 2
            ? "The cheaper of the two"
            : `Cheapest of ${priced.length} places`,
    },
    headline,
    details,
    warnings,
    chart: {
      kind: "bars",
      format: "money",
      bars: priced.map((x) => ({
        label: placeName(x.place),
        value: x.point[0],
        main: highlight.some((h) => samePlace(h, x.place)),
        note: count(x.point[1], "shop"),
        ...(drillMonths(ctx, [month]).length
          ? { drill: { item: item.code, place: x.place, shopType: null, month } }
          : {}),
      })),
      ...(nat ? { reference: { label: "Malaysia", value: nat[0] } } : {}),
    },
    table: null,
    basis: basisEach(ctx, "in each place", month),
    facts,
  };
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

async function shopTypes(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const place = plan.place;
  const where = placeName(place);
  const item = ctx.item(plan.items[0]!);
  const d = await ctx.data.item(item.code);
  const { month, rows } = await latestShops(ctx, d, place, null);
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.type) continue;
    groups.set(r.type, [...(groups.get(r.type) ?? []), r.price]);
  }
  const typed = [...groups.entries()]
    .map(([type, prices]) => ({ type, typical: median(prices)!, shops: prices.length }))
    .sort((a, b) => a.typical - b.typical || a.type.localeCompare(b.type));
  if (typed.length < 2) {
    return empty(
      ctx,
      `There aren't enough kinds of shop in ${where} with prices for ${itemName(item)} to compare.`,
    );
  }
  const lo = typed[0]!;
  const hi = typed.at(-1)!;
  const facts: Record<string, number | string | null> = {
    cheapest_type: lo.type,
    cheapest_price: round2(lo.typical),
    dearest_type: hi.type,
    dearest_price: round2(hi.typical),
    month,
  };
  for (const t of typed) facts[`price_${t.type}`] = round2(t.typical);
  const thin = typed.filter((t) => t.shops < FEW_SHOPS);
  return {
    type: plan.type,
    label: {
      title: item.en,
      detail: item.unit,
      place: where,
      month,
      figure: { value: round2(lo.typical), format: "money" },
      caption: `Cheapest, at ${plural(shopTypeEn(ctx, lo.type))}`,
    },
    headline: `In ${where}, ${itemName(item)} was cheapest at ${plural(shopTypeEn(ctx, lo.type))} (${money(lo.typical)}) and dearest at ${plural(shopTypeEn(ctx, hi.type))} (${money(hi.typical)}) in ${monthName(month)}.`,
    details: [
      `The difference is ${money(hi.typical - lo.typical)}, or ${percent((hi.typical - lo.typical) / lo.typical)}.`,
    ],
    warnings: [
      olderMonth(ctx, month, where),
      thin.length
        ? `Fewer than ${FEW_SHOPS} ${list(thin.map((t) => plural(shopTypeEn(ctx, t.type))))} were checked, so ${thin.length === 1 ? "that figure is" : "those figures are"} a rough guide.`
        : null,
    ].filter((w): w is string => !!w),
    chart: {
      kind: "bars",
      format: "money",
      bars: typed.map((t) => ({
        label: shopTypeEn(ctx, t.type),
        value: round2(t.typical),
        main: false,
        note: count(t.shops, "shop"),
        drill: { item: item.code, place, shopType: t.type, month },
      })),
    },
    table: null,
    basis: basisLine(ctx, rows.length, place, month),
    facts,
    shops: { item: item.code, place, shopType: null, month, count: rows.length },
  };
}

async function changes(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const { catalog } = ctx.data;
  const summary = await ctx.data.summary();
  const state = plan.place.state;
  const where = placeName({ state, district: null });
  const from = plan.from ?? shiftMonth(ctx.latest, -12);
  const fromIdx = Math.max(0, ctx.months.indexOf(from));
  const lastIdx = ctx.months.length - 1;
  const chosen = plan.items.length > 0;
  const category = plan.category ? catalog.categories.find((c) => c.ms === plan.category) : null;
  const pool = chosen
    ? plan.items.map((c) => ctx.item(c))
    : catalog.items.filter((i) => !plan.category || i.category === plan.category);
  const minShops = chosen
    ? MIN_SHOPS_CHANGES.chosen
    : state
      ? MIN_SHOPS_CHANGES.state
      : MIN_SHOPS_CHANGES.national;
  const moved: { item: CatalogItem; a: number; b: number; f: number }[] = [];
  for (const item of pool) {
    const s = summary.items[String(item.code)];
    const series = state ? s?.state[state] : s?.national;
    const a = series?.[fromIdx];
    const b = series?.[lastIdx];
    if (!a || !b || a[1] < minShops || b[1] < minShops) continue;
    moved.push({ item, a: a[0], b: b[0], f: (b[0] - a[0]) / a[0] });
  }
  const what = category ? category.en.toLowerCase() : chosen ? "these items" : "items";
  const span = `${monthName(ctx.months[fromIdx]!)} to ${monthName(ctx.latest)}`;
  if (!moved.length) {
    return empty(
      ctx,
      `There aren't enough prices for ${what} in ${where} from ${span} to compare.`,
    );
  }
  const up = plan.direction === "up";
  moved.sort((x, y) => (up ? y.f - x.f : x.f - y.f) || x.item.code - y.item.code);
  const top = moved[0]!;
  const rose = moved.filter((m) => m.f >= 0.01).length;
  const fell = moved.filter((m) => m.f <= -0.01).length;
  const flat = moved.length - rose - fell;
  const listed = moved.slice(0, 10);
  const right = up ? top.f >= 0.01 : top.f <= -0.01;
  const headline = right
    ? `From ${span}, the biggest ${up ? "rise" : "drop"} among ${what} in ${where} was ${itemName(top.item)}: ${changeWords(top.a, top.b)}, from ${money(top.a)} to ${money(top.b)}.`
    : `None of the ${what} in ${where} got ${up ? "dearer" : "cheaper"} by 1% or more from ${span}.`;
  return {
    type: plan.type,
    label: right
      ? {
          title: top.item.en,
          detail: top.item.unit,
          place: where,
          month: ctx.latest,
          figure: { value: Math.round(top.f * 1000) / 10, format: "percent" },
          caption: `Biggest ${up ? "rise" : "drop"} since ${monthName(ctx.months[fromIdx]!)}`,
        }
      : null,
    headline,
    details: [
      `Of the ${count(moved.length, "item")} with enough prices to compare, ${rose} got dearer, ${fell} got cheaper and ${flat} stayed within 1%.`,
    ],
    warnings:
      pool.length > moved.length && chosen
        ? [
            `Not enough prices to compare for ${list(pool.filter((i) => !moved.some((m) => m.item === i)).map((i) => i.en))}.`,
          ]
        : [],
    chart: {
      kind: "bars",
      format: "percent",
      bars: listed.map((m) => ({
        label: capitalize(m.item.en),
        value: Math.round(m.f * 1000) / 10,
        main: m === top,
        note: m.item.unit,
      })),
    },
    table: {
      columns: [
        { key: "item", label: "Item" },
        { key: "from", label: monthName(ctx.months[fromIdx]!), numeric: true },
        { key: "to", label: monthName(ctx.latest), numeric: true },
        { key: "change", label: "Change", numeric: true },
      ],
      rows: listed.map((m) => ({
        item: itemLabel(m.item),
        from: m.a,
        to: m.b,
        change: `${m.f > 0 ? "+" : m.f < 0 ? "−" : ""}${percent(m.f)}`,
      })),
    },
    basis: `From PriceCatcher, the government's price survey: typical (median) shop prices in ${where}, ${span}. Only items checked in at least ${count(minShops, "shop")} in both months are compared.`,
    facts: {
      top_item: top.item.code,
      top_change_pct: Math.round(top.f * 1000) / 10,
      compared: moved.length,
      rose,
      fell,
      from: ctx.months[fromIdx]!,
    },
  };
}

async function basket(ctx: Ctx): Promise<Answer> {
  const { plan } = ctx;
  const place = plan.place;
  const where = placeName(place);
  const items = plan.items.map((c) => ctx.item(c));
  const datas = await Promise.all(items.map((i) => ctx.data.item(i.code)));
  const month = ctx.latest;
  const rows: Record<string, string | number | null>[] = [];
  let total = 0;
  let nationalTotal = 0;
  let yearAgoTotal = 0;
  let yearAgoComplete = true;
  const missing: CatalogItem[] = [];
  items.forEach((item, i) => {
    const d = datas[i]!;
    const at = latestPoint(ctx, seriesAt(d, place), 1);
    const nat = at ? pointIn(ctx, d.national, at.month) : null;
    if (!at) {
      missing.push(item);
      return;
    }
    total += at.point[0];
    if (nat) nationalTotal += nat[0];
    const ago = pointIn(ctx, seriesAt(d, place), shiftMonth(at.month, -12));
    if (ago) yearAgoTotal += ago[0];
    else yearAgoComplete = false;
    rows.push({
      item: itemLabel(item),
      price: at.point[0],
      ...(place.state ? { national: nat ? nat[0] : null } : {}),
      shops: at.point[1],
    });
  });
  if (!rows.length) return empty(ctx, `There are no recent prices for these items in ${where}.`);
  const counted = items.length - missing.length;
  const details: string[] = [];
  if (place.state && nationalTotal) {
    details.push(
      `That's ${versus(total, nationalTotal)} the same items across Malaysia (${money(nationalTotal)}).`,
    );
  }
  if (yearAgoComplete && yearAgoTotal) {
    details.push(
      `A year earlier the same basket cost ${money(yearAgoTotal)} (${changeWords(yearAgoTotal, total)}).`,
    );
  }
  return {
    type: plan.type,
    label: {
      title: counted === 1 ? "1 item" : `${counted} items`,
      detail: null,
      place: where,
      month,
      figure: { value: round2(total), format: "money" },
      caption: "Together",
    },
    headline: `Together, ${counted === 1 ? "this item costs" : `these ${counted} items cost`} about ${money(total)} in ${where} (${monthName(month)}).`,
    details,
    warnings: missing.length
      ? [`Left out, with no recent prices in ${where}: ${list(missing.map((i) => i.en))}.`]
      : [],
    chart: null,
    table: {
      columns: [
        { key: "item", label: "Item" },
        { key: "price", label: where, numeric: true },
        ...(place.state ? [{ key: "national", label: "Malaysia", numeric: true }] : []),
        { key: "shops", label: "Shops", numeric: true },
      ],
      rows,
    },
    basis: basisEach(ctx, `of each item in ${where}`, month),
    facts: {
      total: round2(total),
      national_total: place.state ? round2(nationalTotal) : null,
      year_ago_total: yearAgoComplete ? round2(yearAgoTotal) : null,
      items: counted,
    },
  };
}

function notCovered(ctx: Ctx): Answer {
  return empty(ctx, "PriceCatcher doesn't track that.", [
    `It covers ${count(ctx.data.catalog.items.length, "everyday item")}: rice, eggs, cooking oil, chicken, meat, fish, vegetables, fruit, drinks, baby milk, diapers and household goods, in about 2,000 shops.`,
  ]);
}

function offTopic(ctx: Ctx): Answer {
  return empty(ctx, "I can only answer questions about grocery prices in Malaysia.", [
    "Ask about an item and a place, such as “How much are eggs in Penang?”",
  ]);
}
