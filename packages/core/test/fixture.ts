/**
 * A small hand-made PriceCatcher in the shapes the pipeline writes, with figures simple enough to
 * check by hand. Months run from November 2025 to November 2026.
 */
import { cachedSource } from "../src/source.js";
import type {
  Catalog,
  CatalogItem,
  DataSource,
  ItemData,
  Premises,
  Series,
  Summary,
} from "../src/types.js";

export const MONTHS = [
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
];
const N = MONTHS.length;

const item = (
  code: number,
  en: string,
  unit: string,
  category: string,
  shops: number,
  lastMonth = "2026-11",
): CatalogItem => ({
  code,
  en,
  ms: en.toUpperCase(),
  unit,
  unitMs: unit,
  group: "BARANGAN SEGAR",
  category,
  shops,
  monthsSeen: N,
  lastMonth,
});

export const catalog: Catalog = {
  source: {
    name: "PriceCatcher",
    publisher: "KPDN",
    url: "https://open.dosm.gov.my/data-catalogue/pricecatcher",
    licence: "CC BY 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
  },
  months: MONTHS,
  latest: "2026-11",
  latestDay: "2026-11-27",
  shopMonths: ["2026-10", "2026-11"],
  records: 1000,
  fence: { k: 3, floor: 0.05 },
  states: ["Johor", "Pulau Pinang", "Sarawak", "Selangor", "W.P. Kuala Lumpur"],
  districts: {
    Johor: ["Johor Bahru", "Muar"],
    "Pulau Pinang": ["Timur Laut"],
    Sarawak: ["Kuching", "Song"],
    Selangor: ["Petaling"],
    "W.P. Kuala Lumpur": ["Cheras"],
  },
  shopTypes: [
    { ms: "Hypermarket", en: "Hypermarket" },
    { ms: "Kedai Runcit", en: "Grocery shop" },
    { ms: "Pasar Basah", en: "Wet market" },
    { ms: "Pasar Raya / Supermarket", en: "Supermarket" },
  ],
  groups: [{ ms: "BARANGAN SEGAR", en: "Fresh food" }],
  categories: [
    { ms: "AYAM", en: "Chicken" },
    { ms: "BAHAN-BAHAN MINUMAN", en: "Coffee, tea and drink mixes" },
    { ms: "MINYAK DAN LEMAK", en: "Cooking oil and fats" },
    { ms: "SANTAN (KOTAK)", en: "Coconut milk (boxed)" },
    { ms: "SAYUR-SAYURAN", en: "Vegetables" },
    { ms: "TELUR", en: "Eggs" },
  ],
  items: [
    item(1, "Chicken, cleaned (standard)", "1 kg", "AYAM", 6),
    item(113, "Cucumber", "1 kg", "SAYUR-SAYURAN", 30),
    item(114, "Tomatoes", "1 kg", "SAYUR-SAYURAN", 30),
    item(918, "Cooking oil packet (various brands)", "1 kg", "MINYAK DAN LEMAK", 4),
    item(1110, "Chicken eggs, grade B", "30 eggs", "TELUR", 9),
    item(1151, "Ayam Brand coconut milk", "1 litre", "SANTAN (KOTAK)", 3),
    item(1637, "Milo", "1 kg", "BAHAN-BAHAN MINUMAN", 0, "2026-03"),
  ],
};
catalog.items.find((i) => i.code === 1110)!.byState = {
  Johor: 4,
  "Pulau Pinang": 2,
  Sarawak: 1,
  Selangor: 1,
  "W.P. Kuala Lumpur": 1,
};
// Malay names for the search tests.
for (const [code, ms] of [
  [1, "AYAM BERSIH - STANDARD"],
  [918, "MINYAK MASAK PAKET"],
  [1110, "TELUR AYAM GRED B"],
  [1151, "SANTAN KELAPA JENAMA AYAM BRAND"],
] as const) {
  catalog.items.find((i) => i.code === code)!.ms = ms;
}

export const premises: Premises = {
  "101": [
    "PASAR BESAR JB",
    "JALAN WONG AH FOOK,80000 JOHOR BAHRU",
    "Pasar Basah",
    "Johor",
    "Johor Bahru",
  ],
  "102": ["MYDIN JB", "JALAN TEBRAU", "Pasar Raya / Supermarket", "Johor", "Johor Bahru"],
  "103": ["AEON TEBRAU", "JALAN HARMONI", "Hypermarket", "Johor", "Johor Bahru"],
  "104": ["KEDAI MUAR", "JALAN ABDULLAH", "Kedai Runcit", "Johor", "Muar"],
  "201": ["PASAR CHOWRASTA", "JALAN PENANG", "Pasar Basah", "Pulau Pinang", "Timur Laut"],
  "202": ["LOTUS'S PENANG", "JALAN MAYANG PASIR", "Hypermarket", "Pulau Pinang", "Timur Laut"],
  "301": ["TESCO SEKSYEN 13", "NO. 3,JALAN AEROBIK", "Hypermarket", "Selangor", "Petaling"],
  "401": ["KEDAI CHERAS", "JALAN CHERAS", "Kedai Runcit", "W.P. Kuala Lumpur", "Cheras"],
  "501": ["PASAR KUCHING", "JALAN GAMBIER", "Pasar Basah", "Sarawak", "Kuching"],
};

/** A series from a function of the month index; null where it returns null. */
const series = (f: (i: number) => [number, number] | null): Series => MONTHS.map((_, i) => f(i));
/** Only the last two months. */
const recent = (oct: [number, number], nov: [number, number]): Series =>
  series((i) => (i === N - 2 ? oct : i === N - 1 ? nov : null));

const eggsNational = [12, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 13, 13.8, 13.5];

export const items: Record<number, ItemData> = {
  1110: {
    code: 1110,
    national: series((i) => [eggsNational[i]!, 9]),
    state: {
      Johor: series((i) => (i === N - 1 ? [13.05, 4] : [eggsNational[i]! - 0.4, 4])),
      "Pulau Pinang": recent([14.2, 2], [13.8, 2]),
      Sarawak: recent([16.5, 1], [16.5, 1]),
      Selangor: recent([13.4, 1], [13.4, 1]),
      "W.P. Kuala Lumpur": recent([14.2, 1], [14.2, 1]),
    },
    district: {
      "Johor|Johor Bahru": series((i) => [Math.round((eggsNational[i]! - 0.3) * 100) / 100, 3]),
      "Johor|Muar": recent([13.9, 1], [1.38, 1]),
      "Pulau Pinang|Timur Laut": recent([14.2, 2], [13.8, 2]),
      "Sarawak|Kuching": recent([16.5, 1], [16.5, 1]),
      "Selangor|Petaling": recent([13.4, 1], [13.4, 1]),
      "W.P. Kuala Lumpur|Cheras": recent([14.2, 1], [14.2, 1]),
    },
    type: {},
    shops: {
      "2026-10": [
        [101, 13.2],
        [103, 13.5],
        [301, 13.4],
        [102, 13.8],
        [104, 13.9],
        [202, 14.1],
        [201, 14.3],
        [401, 14.2],
        [501, 16.5],
      ],
      "2026-11": [
        [104, 1.38],
        [101, 12.9],
        [103, 13.2],
        [301, 13.4],
        [102, 13.5],
        [202, 13.6],
        [201, 14.0],
        [401, 14.2],
        [501, 16.5],
      ],
    },
    fence: { "2026-10": [10, 18], "2026-11": [10, 18] },
  },
  1: {
    code: 1,
    national: series((i) => (i === N - 1 ? [8.15, 6] : [8, 6])),
    state: {
      Johor: recent([8.4, 3], [8.5, 3]),
      "Pulau Pinang": recent([9, 2], [9, 2]),
      Selangor: recent([7.29, 1], [7.29, 1]),
    },
    district: {
      "Johor|Johor Bahru": series((i) => (i === N - 1 ? [8.5, 3] : [8.2, 3])),
      "Pulau Pinang|Timur Laut": recent([9, 2], [9, 2]),
      "Selangor|Petaling": recent([7.29, 1], [7.29, 1]),
    },
    type: {},
    shops: {
      "2026-11": [
        [301, 7.29],
        [202, 7.5],
        [103, 7.8],
        [102, 8.5],
        [101, 9.9],
        [201, 10.5],
      ],
    },
    fence: { "2026-11": [5, 13] },
  },
  918: {
    code: 918,
    national: series(() => [2.5, 4]),
    state: { Johor: series(() => [2.5, 2]), "W.P. Kuala Lumpur": series(() => [2.5, 1]) },
    district: { "Johor|Johor Bahru": series(() => [2.5, 2]) },
    type: {},
    shops: {
      "2026-11": [
        [101, 2.5],
        [102, 2.5],
        [201, 2.5],
        [401, 2.5],
      ],
    },
    fence: { "2026-11": [2, 3] },
  },
  1637: {
    code: 1637,
    national: series((i) => (i <= 4 ? [18, 10] : null)),
    state: {},
    district: {},
    type: {},
    shops: {},
    fence: {},
  },
};

export const summary: Summary = {
  months: MONTHS,
  items: {
    "113": {
      national: series((i) =>
        i === 0 ? [4, 30] : i === 2 ? [3.99, 30] : i === N - 1 ? [5.99, 30] : [5, 30],
      ),
      state: {},
    },
    "114": {
      national: series((i) => (i === 0 ? [6, 30] : i === N - 1 ? [5.4, 30] : [6, 30])),
      state: {},
    },
    "1110": { national: items[1110]!.national, state: items[1110]!.state },
    "1": { national: items[1]!.national, state: items[1]!.state },
  },
};

export function fixtureSource(): DataSource {
  const files: Record<string, unknown> = {
    "summary.json": summary,
    "premises.json": premises,
    ...Object.fromEntries(Object.entries(items).map(([code, d]) => [`items/${code}.json`, d])),
  };
  return cachedSource(catalog, async <T>(path: string) => {
    if (!(path in files)) throw new Error(`no fixture file ${path}`);
    return structuredClone(files[path]) as T;
  });
}
