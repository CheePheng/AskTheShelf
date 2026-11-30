/**
 * The shops behind a figure: every shop in a place that sold an item in a month, with its price,
 * from the same files the answer came from, so the list always adds up to the figure. Shop lists
 * are kept for the latest months only (`Catalog.shopMonths`).
 */
import { type Place, placeName } from "./places.js";
import type { CatalogItem, DataSource } from "./types.js";
import { median, round2, titleCase } from "./words.js";

export interface ShopQuery {
  item: number;
  place: Place;
  /** Malay shop type key, or null for every kind of shop. */
  shopType: string | null;
  /** YYYY-MM, one of the catalog's shop months. */
  month: string;
  /** Only prices from `priceFrom` up to, not including, `priceTo`. */
  priceFrom?: number;
  priceTo?: number;
}

export interface ListedShop {
  code: number;
  name: string;
  address: string;
  /** English shop type. */
  type: string;
  state: string;
  district: string;
  price: number;
  /** Outside the month's usual range: likely a typing mistake or a different pack. */
  unusual: boolean;
}

export interface ShopList {
  query: ShopQuery;
  item: CatalogItem;
  /** "Johor", "Johor Bahru, Johor", "Malaysia". */
  where: string;
  /** English shop type, when the list is for one kind of shop. */
  shopType: string | null;
  /** Cheapest first. */
  shops: ListedShop[];
  typical: number | null;
  fence: [number, number] | null;
}

/** Whether shop-by-shop prices exist for a month. */
export function hasShops(data: DataSource, month: string): boolean {
  return data.catalog.shopMonths.includes(month);
}

export async function listShops(data: DataSource, query: ShopQuery): Promise<ShopList> {
  const { catalog } = data;
  const item = catalog.items.find((i) => i.code === query.item);
  if (!item) throw new Error(`unknown item ${query.item}`);
  const [itemData, premises] = await Promise.all([data.item(query.item), data.premises()]);
  const typeEn = (ms: string | null) =>
    ms ? (catalog.shopTypes.find((t) => t.ms === ms)?.en ?? ms) : "Shop";
  const fence = itemData.fence[query.month] ?? null;
  const shops: ListedShop[] = [];
  for (const [code, price] of itemData.shops[query.month] ?? []) {
    const p = premises[String(code)];
    if (!p) continue;
    const [name, address, type, state, district] = p;
    if (query.place.state && state !== query.place.state) continue;
    if (query.place.district && district !== query.place.district) continue;
    if (query.shopType && type !== query.shopType) continue;
    if (query.priceFrom !== undefined && price < query.priceFrom) continue;
    if (query.priceTo !== undefined && price >= query.priceTo) continue;
    shops.push({
      code,
      name: titleCase(name),
      address: titleCase(address),
      type: typeEn(type),
      state,
      district,
      price,
      unusual: fence ? price < fence[0] || price > fence[1] : false,
    });
  }
  shops.sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  const typical = median(shops.map((s) => s.price));
  return {
    query,
    item,
    where: placeName(query.place),
    shopType: query.shopType ? typeEn(query.shopType) : null,
    shops,
    typical: typical === null ? null : round2(typical),
    fence,
  };
}

/** The list as CSV, for spreadsheets. */
export function shopsCsv(list: ShopList): string {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Shop", "Address", "District", "State", "Type", "Price (RM)", "Unusual"];
  const rows = list.shops.map((s) =>
    [s.name, s.address, s.district, s.state, s.type, s.price.toFixed(2), s.unusual ? "yes" : ""]
      .map(cell)
      .join(","),
  );
  return [head.join(","), ...rows].join("\n");
}
