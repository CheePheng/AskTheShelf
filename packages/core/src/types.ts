/** The shapes of the files the pipeline writes (`data/`). */

/** A month's figure: the median shop price and how many shops it comes from. */
export type Point = [median: number, shops: number];

/** One value per month of `Catalog.months`, null where no shop was checked. */
export type Series = (Point | null)[];

export interface Source {
  name: string;
  publisher: string;
  url: string;
  licence: string;
  licenceUrl: string;
}

export interface CatalogItem {
  code: number;
  /** English name, written by hand for every item. */
  en: string;
  /** Malay name as PriceCatcher lists it. */
  ms: string;
  /** Pack size in plain English ("30 eggs", "1 kg"). */
  unit: string;
  unitMs: string;
  group: string;
  category: string;
  /** Shops that sold it in the latest month. */
  shops: number;
  monthsSeen: number;
  /** The latest month with any price for it. */
  lastMonth: string;
  /** Shops per state that sold it in the latest month (states with none left out). */
  byState?: Record<string, number>;
}

export interface Named {
  ms: string;
  en: string;
}

export interface Catalog {
  source: Source;
  months: string[];
  latest: string;
  /** The last day the latest month's file covers (YYYY-MM-DD). */
  latestDay: string;
  /** The months with shop-by-shop prices. */
  shopMonths: string[];
  records: number;
  fence: { k: number; floor: number };
  states: string[];
  districts: Record<string, string[]>;
  shopTypes: Named[];
  groups: Named[];
  categories: Named[];
  items: CatalogItem[];
}

/** Shop prices for one month, cheapest first: [premise code, price]. */
export type ShopPrice = [premise: number, price: number];

export interface ItemData {
  code: number;
  national: Series;
  state: Record<string, Series>;
  /** Keyed "State|District". */
  district: Record<string, Series>;
  /** Keyed by the Malay shop type. */
  type: Record<string, Series>;
  shops: Record<string, ShopPrice[]>;
  /** Prices outside [low, high] are unusual: likely a typo or another pack size. */
  fence: Record<string, [low: number, high: number]>;
}

export interface Summary {
  months: string[];
  items: Record<string, { national: Series; state: Record<string, Series> }>;
}

/** premise code → [name, address, shop type (Malay), state, district]. */
export type Premises = Record<
  string,
  [name: string, address: string, type: string | null, state: string, district: string]
>;

/** Where the data comes from: files over HTTP in the browser, from disk in tests and evals. */
export interface DataSource {
  catalog: Catalog;
  item(code: number): Promise<ItemData>;
  summary(): Promise<Summary>;
  premises(): Promise<Premises>;
}
