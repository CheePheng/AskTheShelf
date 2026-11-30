import { describe, expect, it } from "vitest";
import {
  type Answer,
  checkPlan,
  execute,
  findPlaces,
  ItemIndex,
  listShops,
  normalize,
  type Plan,
  placeName,
  plainText,
  planSql,
  resolveDistrict,
  resolveState,
  shopsCsv,
  stem,
  titleCase,
} from "../src/index.js";
import { catalog, fixtureSource } from "./fixture.js";

const offered = catalog.items.map((i) => i.code);

function plan(raw: Record<string, unknown>): Plan {
  const c = checkPlan(raw, { catalog, offered });
  if (!c.ok) throw new Error(c.errors.join(" "));
  return c.plan;
}

async function answer(raw: Record<string, unknown>): Promise<Answer> {
  return execute(plan(raw), fixtureSource());
}

const text = (a: Answer) => plainText([a.headline, ...a.details, ...a.warnings].join(" "));

describe("text", () => {
  it("normalises and stems", () => {
    expect(normalize("Nescafé 3-in-1!  Rice 1.5kg")).toBe("nescafe 3 in 1 rice 1.5kg");
    expect(["eggs", "potatoes", "anchovies", "glass", "rice"].map(stem)).toEqual([
      "egg",
      "potato",
      "anchovy",
      "glass",
      "rice",
    ]);
  });

  it("title-cases shop names but keeps abbreviations", () => {
    expect(titleCase("PASAR BESAR JB")).toBe("Pasar Besar JB");
    expect(titleCase("NO. 3,JALAN AEROBIK 13/43, SS2")).toBe("No. 3, Jalan Aerobik 13/43, SS2");
    expect(titleCase("LOT 4243, KOMPLEKS SRI GAYA, , JALAN TAMAN 3, TAMAN JASA, ,")).toBe(
      "Lot 4243, Kompleks Sri Gaya, Jalan Taman 3, Taman Jasa",
    );
  });
});

describe("places", () => {
  it("finds names people use and big towns", () => {
    const { mentions, rest } = findPlaces("How much are eggs in JB?", catalog);
    expect(mentions.map((m) => m.place)).toEqual([{ state: "Johor", district: "Johor Bahru" }]);
    expect(rest).toBe("how much are eggs in");
    expect(findPlaces("chicken in Shah Alam", catalog).mentions[0]?.place.district).toBe(
      "Petaling",
    );
  });

  it("keeps the order of mentions and drops a state named with its district", () => {
    expect(findPlaces("Penang vs KL", catalog).mentions.map((m) => m.place.state)).toEqual([
      "Pulau Pinang",
      "W.P. Kuala Lumpur",
    ]);
    expect(findPlaces("eggs in Johor Bahru, Johor", catalog).mentions.map((m) => m.place)).toEqual([
      { state: "Johor", district: "Johor Bahru" },
    ]);
  });

  it("reads everyday words as places only with their state", () => {
    expect(findPlaces("a song about eggs", catalog).mentions).toEqual([]);
    expect(findPlaces("eggs in Song, Sarawak", catalog).mentions.map((m) => m.place)).toEqual([
      { state: "Sarawak", district: "Song" },
    ]);
  });

  it("resolves names a model might write", () => {
    expect(resolveState("Penang", catalog)).toBe("Pulau Pinang");
    expect(resolveState("kuala lumpur", catalog)).toBe("W.P. Kuala Lumpur");
    expect(resolveState("Mars", catalog)).toBeNull();
    expect(resolveDistrict("JB", null, catalog)).toEqual({
      state: "Johor",
      district: "Johor Bahru",
    });
    expect(resolveDistrict("Johor Bahru", "Selangor", catalog)).toBeNull();
  });

  it("names places as people know them", () => {
    expect(placeName({ state: "W.P. Kuala Lumpur", district: "Cheras" })).toBe(
      "Cheras, Kuala Lumpur",
    );
    expect(placeName({ state: "Pulau Pinang", district: null })).toBe("Penang");
    expect(placeName({ state: null, district: null })).toBe("Malaysia");
  });
});

describe("search", () => {
  const index = new ItemIndex(catalog);
  const codes = (q: string) => index.search(q).candidates.map((c) => c.item.code);

  it("finds items in English and Malay", () => {
    expect(codes("eggs")[0]).toBe(1110);
    expect(codes("harga ayam")[0]).toBe(1);
    expect(codes("minyak masak")[0]).toBe(918);
  });

  it("doesn't read brand names as food", () => {
    expect(codes("harga ayam")).not.toContain(1151);
    expect(codes("Ayam Brand santan")[0]).toBe(1151);
  });

  it("gives each item in the question a place in the list", () => {
    const c = codes("eggs, cooking oil and chicken");
    expect(c).toEqual(expect.arrayContaining([1110, 918, 1]));
  });

  it("reports words that match nothing", () => {
    const r = index.search("price of petrol");
    expect(r.candidates).toEqual([]);
    expect(r.unmatched).toEqual(["petrol"]);
  });

  it("ranks items no longer checked below current ones", () => {
    const r = index.search("milo");
    expect(r.candidates[0]?.item.code).toBe(1637);
    expect(r.candidates[0]!.score).toBeLessThan(index.search("cucumber").candidates[0]!.score * 2);
  });
});

describe("checkPlan", () => {
  const check = (raw: unknown) => checkPlan(raw, { catalog, offered });

  it("accepts a plan and keeps its fields", () => {
    const c = check({ type: "price", items: [1110], state: "Johor", district: "Johor Bahru" });
    expect(c).toEqual({
      ok: true,
      fixes: [],
      plan: {
        type: "price",
        items: [1110],
        place: { state: "Johor", district: "Johor Bahru" },
        places: [],
        shopType: null,
        from: null,
        direction: "up",
        category: null,
      },
    });
  });

  it("fixes slips with one obvious reading, and says so", () => {
    const a = check({ type: "price", items: ["1110"], district: "JB" });
    expect(a.ok && a.plan.place).toEqual({ state: "Johor", district: "Johor Bahru" });
    expect(a.ok && a.fixes).toEqual(["Added the state Johor for the district Johor Bahru."]);
    const b = check({ type: "price", items: [1110], state: "KL" });
    expect(b.ok && b.plan.place.state).toBe("W.P. Kuala Lumpur");
    const c = check({ type: "price", items: [1110], state: "Johor Bahru" });
    expect(c.ok && c.plan.place).toEqual({ state: "Johor", district: "Johor Bahru" });
    const d = check({ type: "price", items: [1110], shopType: "wet market" });
    expect(d.ok && d.plan.shopType).toBe("Pasar Basah");
    const e = check({ type: "trend", items: [1110], from: "2020-01" });
    expect(e.ok && e.plan.from).toBe("2025-11");
    const f = check({ type: "changes", category: "vegetables", state: "Johor", district: "Muar" });
    expect(f.ok && f.plan).toMatchObject({
      category: "SAYUR-SAYURAN",
      place: { state: "Johor", district: null },
    });
    const g = check({ type: "price", items: [1110], category: "Eggs" });
    expect(g.ok && g.plan.category).toBeNull();
  });

  it('reads a place put under "places" by mistake', () => {
    const one = check({
      type: "cheapest",
      items: [1],
      places: [{ state: "Selangor", district: "Petaling" }],
    });
    expect(one.ok && one.plan.place).toEqual({ state: "Selangor", district: "Petaling" });
    expect(one.ok && one.plan.places).toEqual([]);
    expect(one.ok && one.fixes).toEqual([
      'Used Petaling, Selangor, given under "places", as the place.',
    ]);
    const repeated = check({
      type: "price",
      items: [1110],
      state: "Johor",
      places: [{ state: "Johor" }],
    });
    expect(repeated.ok && repeated.fixes).toEqual([]);
    const two = check({
      type: "price",
      items: [1110],
      places: [{ state: "Penang" }, { state: "KL" }],
    });
    expect(two.ok && two.plan.type).toBe("places");
    expect(two.ok && two.plan.places.map((p) => p.state)).toEqual([
      "Pulau Pinang",
      "W.P. Kuala Lumpur",
    ]);
  });

  it("refuses what it can't read, with reasons", () => {
    const bad = (raw: unknown) => {
      const c = check(raw);
      return c.ok ? [] : c.errors;
    };
    expect(bad("price")).toEqual(["The reply must be one JSON object."]);
    expect(bad({ type: "weather" })[0]).toMatch(/^"type" must be one of/);
    expect(bad({ type: "price", items: [999] })).toEqual(["Item 999 wasn't in the list of items."]);
    expect(bad({ type: "cheapest", items: [1110, 1] })).toEqual([
      'A "cheapest" question takes exactly 1 item.',
    ]);
    expect(bad({ type: "price", items: [1110], state: "Mars" })).toEqual([
      'state "Mars" isn\'t one of the states.',
    ]);
    expect(bad({ type: "trend", items: [1110], from: "2026-11" })).toEqual([
      '"from" must be before the latest month, 2026-11.',
    ]);
    expect(bad({ type: "price", items: [1110], shopType: "Bazaar" })[0]).toMatch(
      /^Shop type "Bazaar"/,
    );
  });
});

describe("answers", () => {
  it("price in a district, against the country and a year earlier", async () => {
    const a = await answer({
      type: "price",
      items: [1110],
      state: "Johor",
      district: "Johor Bahru",
    });
    expect(a.headline).toBe(
      "**Chicken eggs, grade B (30 eggs)** costs about RM 13.20 in Johor Bahru, Johor (November 2026).",
    );
    expect(a.details).toEqual([
      "That's RM 0.30 (2.2%) less than across Malaysia (RM 13.50).",
      "A year earlier, in November 2025, it was RM 11.70 (up 13%).",
    ]);
    expect(a.facts).toMatchObject({ price: 13.2, shops: 3, national: 13.5, year_ago: 11.7 });
    expect(a.chart?.kind === "line" && a.chart.series.map((s) => s.label)).toEqual([
      "Johor Bahru, Johor",
      "Malaysia",
    ]);
    expect(a.basis).toContain(
      "3 shops in Johor Bahru, Johor, November 2026 (prices up to 27 November)",
    );
  });

  it("price across the country gives the middle half of shop prices, typos left out", async () => {
    const a = await answer({ type: "price", items: [1110] });
    expect(a.facts.price).toBe(13.5);
    expect(a.details).toContain(
      "Most shops charge between RM 13.35 and RM 14.05 (the middle half).",
    );
  });

  it("says when an item isn't checked any more", async () => {
    const a = await answer({ type: "price", items: [1637] });
    expect(a.headline).toBe("There are no recent prices for **Milo (1 kg)** in Malaysia.");
    expect(a.details).toEqual(["It was last checked in March 2026."]);
  });

  it("price of several items, with thin ones flagged", async () => {
    const a = await answer({
      type: "price",
      items: [1110, 1, 918],
      state: "Johor",
      district: "Johor Bahru",
    });
    expect(a.facts).toEqual({ price_1110: 13.2, price_1: 8.5, price_918: 2.5 });
    expect(a.table?.rows).toHaveLength(3);
    expect(plainText(a.warnings.join(" "))).toBe(
      "Fewer than 3 shops in Johor Bahru, Johor were checked for Cooking oil packet (various brands), 1 kg, so treat that price as a rough guide.",
    );
  });

  it("price at one kind of shop", async () => {
    const a = await answer({
      type: "price",
      items: [1110],
      state: "Johor",
      district: "Johor Bahru",
      shopType: "Wet market",
    });
    expect(a.facts).toMatchObject({ price: 12.9, shops: 1, all_shops: 13.2 });
    expect(a.warnings).toContain(
      "Only 1 wet market in Johor Bahru, Johor was checked, so treat this as a rough guide.",
    );
  });

  it("trend over the last year", async () => {
    const a = await answer({ type: "trend", items: [1110], state: "Johor" });
    expect(a.headline).toBe(
      "**Chicken eggs, grade B (30 eggs)** in Johor went from RM 11.60 in November 2025 to RM 13.05 in November 2026, up 13%.",
    );
    expect(a.details).toEqual([
      "It was dearest in October 2026 (RM 13.40) and cheapest in November 2025 (RM 11.60).",
      "Across Malaysia it was up 13% over the same months.",
    ]);
    expect(a.facts).toMatchObject({ start: 11.6, end: 13.05, change_pct: 12.5 });
  });

  it("cheapest shops leave out unusual prices and say so", async () => {
    const a = await answer({ type: "cheapest", items: [1110] });
    expect(a.headline).toBe(
      "The cheapest **Chicken eggs, grade B (30 eggs)** in Malaysia was RM 12.90 at Pasar Besar JB in Johor Bahru, Johor (November 2026).",
    );
    expect(a.facts).toMatchObject({
      top_price: 12.9,
      top_shop: 101,
      shops: 9,
      unusual: 1,
      typical: 13.5,
    });
    expect(a.details[1]).toBe(
      "1 unusual price was left out (below RM 10.00 or above RM 18.00): most likely typing mistakes or a different pack size.",
    );
    expect(a.table?.rows.map((r) => r.price)).toEqual([
      12.9, 13.2, 13.4, 13.5, 13.6, 14, 14.2, 16.5,
    ]);
  });

  it("dearest shops in a state", async () => {
    const a = await answer({ type: "dearest", items: [1110], state: "Johor" });
    expect(a.facts).toMatchObject({ top_price: 13.5, top_shop: 102 });
    expect(plainText(a.headline)).toBe(
      "The dearest Chicken eggs, grade B (30 eggs) in Johor was RM 13.50 at Mydin JB in Johor Bahru, Johor (November 2026).",
    );
  });

  it("two places compared", async () => {
    const a = await answer({
      type: "places",
      items: [1110],
      places: [{ state: "Penang" }, { state: "Kuala Lumpur" }],
    });
    expect(a.headline).toBe(
      "**Chicken eggs, grade B (30 eggs)** is cheaper in Penang (RM 13.80) than in Kuala Lumpur (RM 14.20), November 2026.",
    );
  });

  it("every state, with a named one placed", async () => {
    const a = await answer({ type: "places", items: [1110], places: [{ state: "Selangor" }] });
    expect(a.facts).toMatchObject({
      cheapest_place: "Johor",
      cheapest_price: 13.05,
      dearest_place: "Sarawak",
      dearest_price: 16.5,
      places: 5,
    });
    expect(a.details[0]).toBe("Selangor was 2nd cheapest of 5, at RM 13.40.");
    expect(a.warnings[0]).toBe(
      "Fewer than 3 shops were checked in Selangor, Penang, Kuala Lumpur and Sarawak, so those figures are a rough guide.",
    );
  });

  it("kinds of shop compared", async () => {
    const a = await answer({
      type: "shop_types",
      items: [1110],
      state: "Johor",
      district: "Johor Bahru",
    });
    expect(plainText(a.headline)).toBe(
      "In Johor Bahru, Johor, Chicken eggs, grade B (30 eggs) was cheapest at wet markets (RM 12.90) and dearest at supermarkets (RM 13.50) in November 2026.",
    );
    expect(a.details).toEqual(["The difference is RM 0.60, or 4.7%."]);
  });

  it("what got dearer, and cheaper, in a category", async () => {
    const up = await answer({ type: "changes", category: "Vegetables" });
    expect(up.facts).toMatchObject({ top_item: 113, compared: 2, rose: 1, fell: 1 });
    expect(plainText(up.headline)).toContain(
      "the biggest rise among vegetables in Malaysia was Cucumber (1 kg): up 50%",
    );
    const down = await answer({ type: "changes", category: "Vegetables", direction: "down" });
    expect(plainText(down.headline)).toBe(
      "From November 2025 to November 2026, the biggest drop among vegetables in Malaysia was Tomatoes (1 kg): down 10%, from RM 6.00 to RM 5.40.",
    );
    const since = await answer({ type: "changes", category: "Vegetables", from: "2026-01" });
    expect(since.facts.from).toBe("2026-01");
  });

  it("a basket, against the country and a year earlier", async () => {
    const a = await answer({
      type: "basket",
      items: [1110, 1, 918],
      state: "Johor",
      district: "Johor Bahru",
    });
    expect(a.headline).toBe(
      "Together, these 3 items cost about RM 24.20 in Johor Bahru, Johor (November 2026).",
    );
    expect(a.details).toEqual([
      "That's about the same as the same items across Malaysia (RM 24.15).",
      "A year earlier the same basket cost RM 22.40 (up 8%).",
    ]);
    expect(a.facts).toMatchObject({
      total: 24.2,
      national_total: 24.15,
      year_ago_total: 22.4,
      items: 3,
    });
  });

  it("questions it can't answer", async () => {
    expect((await answer({ type: "not_covered" })).headline).toBe(
      "PriceCatcher doesn't track that.",
    );
    expect(text(await answer({ type: "off_topic" }))).toContain("grocery prices in Malaysia");
  });
});

describe("planSql", () => {
  it("filters by item, place and month", () => {
    const sql = planSql(
      plan({ type: "price", items: [1110], state: "Johor", district: "Johor Bahru" }),
      catalog,
    )!;
    expect(sql).toContain("p.item_code IN (1110)");
    expect(sql).toContain("s.state = 'Johor'");
    expect(sql).toContain("s.district = 'Johor Bahru'");
    expect(sql).toContain("p.date >= DATE '2026-11-01' AND p.date < DATE '2026-12-01'");
  });

  it("uses the fence for shop lists and the category for changes", () => {
    const cheapest = planSql(plan({ type: "cheapest", items: [1110], state: "Johor" }), catalog)!;
    expect(cheapest).toContain("quantile_cont(price, 0.25)");
    expect(cheapest).toMatch(/ORDER BY m\.price ASC, m\.premise_code\nLIMIT 10$/);
    const changes = planSql(plan({ type: "changes", category: "Vegetables" }), catalog)!;
    expect(changes).toContain("item_category = 'SAYUR-SAYURAN'");
    expect(changes).toContain("a.shops >= 20");
    expect(planSql(plan({ type: "not_covered" }), catalog)).toBeNull();
  });
});

describe("shop lists", () => {
  it("lists the shops behind a figure, and add up to its count", async () => {
    const data = fixtureSource();
    const a = await execute(plan({ type: "places", items: [1110] }), data);
    const bar =
      a.chart?.kind === "bars" ? a.chart.bars.find((b) => b.label === "Johor") : undefined;
    expect(bar?.drill).toEqual({
      item: 1110,
      place: { state: "Johor", district: null },
      shopType: null,
      month: "2026-11",
    });
    const list = await listShops(data, bar!.drill!);
    expect(list.shops.map((s) => s.code)).toEqual([104, 101, 103, 102]);
    expect(list.shops.length).toBe(4);
    expect(list.where).toBe("Johor");
    expect(list.shops[0]).toMatchObject({
      name: "Kedai Muar",
      type: "Grocery shop",
      unusual: true,
    });
    expect(list.typical).toBe(13.05);
  });

  it("narrows by kind of shop and by a price range", async () => {
    const data = fixtureSource();
    const q = { item: 1110, place: { state: null, district: null }, month: "2026-11" };
    const wet = await listShops(data, { ...q, shopType: "Pasar Basah" });
    expect(wet.shops.map((s) => s.code)).toEqual([101, 201, 501]);
    expect(wet.shopType).toBe("Wet market");
    const band = await listShops(data, { ...q, shopType: null, priceFrom: 13, priceTo: 14 });
    expect(band.shops.map((s) => s.price)).toEqual([13.2, 13.4, 13.5, 13.6]);
  });

  it("offers the shops only for months that have them", async () => {
    const data = fixtureSource();
    const a = await execute(
      plan({ type: "price", items: [1110], state: "Johor", district: "Johor Bahru" }),
      data,
    );
    expect(a.shops).toMatchObject({ month: "2026-11", count: 3 });
    expect(a.chart?.kind === "line" && a.chart.drill?.months).toEqual(["2026-10", "2026-11"]);
    const list = await listShops(data, a.shops!);
    expect(list.shops).toHaveLength(3);
  });

  it("writes CSV for spreadsheets", async () => {
    const list = await listShops(fixtureSource(), {
      item: 1110,
      place: { state: "Selangor", district: null },
      shopType: null,
      month: "2026-11",
    });
    expect(shopsCsv(list).split(/\r?\n/)).toEqual([
      "Shop,Address,District,State,Type,Price (RM),Unusual",
      'Tesco Seksyen 13,"No. 3, Jalan Aerobik",Petaling,Selangor,Hypermarket,13.40,',
    ]);
  });
});
