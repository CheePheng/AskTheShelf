/**
 * Finds the items a question is about, in English or Malay, before the model sees it: the model
 * then picks from a short list instead of guessing among 507 items. Plain keyword scoring (rarer
 * words count more), with Malay words and phrases mapped to English ones first.
 */
import { stem, words } from "./text.js";
import type { Catalog, CatalogItem } from "./types.js";

/** Malay (and common alternative) phrases, replaced before splitting into words. */
const PHRASES: Record<string, string> = {
  // Brand names that contain food words: Ayam Brand sardines aren't chicken.
  "jenama ayam brand": "ayambrand",
  "ayam brand": "ayambrand",
  "cap ayam": "capayam",
  "cap kipas udang": "kipasudang",
  "kipas udang": "kipasudang",
  "minyak masak": "cooking oil",
  "ikan bilis": "anchovy",
  "bawang besar": "big onion",
  "bawang merah": "shallot",
  "bawang putih": "garlic",
  "cili padi": "bird eye chilli",
  "bird s eye": "bird eye",
  "daging lembu": "beef",
  "daging kambing": "mutton",
  "daging kerbau": "buffalo",
  "daging babi": "pork",
  "susu pekat": "condensed milk",
  "susu tepung": "milk powder",
  "susu segar": "fresh milk",
  "sos cili": "chilli sauce",
  "sos tomato": "tomato sauce",
  "sos tiram": "oyster sauce",
  "gula pasir": "sugar",
  "gula perang": "brown sugar",
  "tepung gandum": "wheat flour",
  "tepung beras": "rice flour",
  "mee kuning": "yellow noodle",
  "kuey teow": "kway teow",
  "ubat gigi": "toothpaste",
  "berus gigi": "toothbrush",
  "serbuk pencuci": "washing powder",
  "sabun basuh": "detergent",
  "lobak merah": "carrot",
  "lobak putih": "white radish",
  "kacang panjang": "long bean",
  "kacang bendi": "okra",
  "sayur sawi": "choy sum",
  "salted eggs": "salted egg",
  "salted egg": "salted egg",
  "instant noodles": "instant noodle",
  "instant noodle": "instant noodle",
  "spring onions": "leek",
  "spring onion": "leek",
  "baby formula": "infant formula",
};
/** All the phrases in one pass, longest first so "jenama ayam brand" wins over "ayam brand". */
const PHRASE_RE = new RegExp(
  `\\b(?:${Object.keys(PHRASES)
    .sort((a, b) => b.length - a.length)
    .join("|")})\\b`,
  "g",
);
const UNITS: Record<string, string> = {
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogram: "kg",
  kilograms: "kg",
  g: "g",
  gram: "g",
  grams: "g",
  ml: "ml",
  l: "l",
  litre: "l",
  litres: "l",
  liter: "l",
  liters: "l",
};
/** Pack sizes as one token: "5 kg" → "5kg", "1.5 litres" → "1.5l". */
const UNIT_RE = new RegExp(`\\b(\\d+(?:\\.\\d+)?) ?(${Object.keys(UNITS).join("|")})\\b`, "g");

/** Single words mapped to the word the English names use. */
const WORDS: Record<string, string> = {
  telur: "egg",
  ayam: "chicken",
  beras: "rice",
  nasi: "rice",
  gula: "sugar",
  garam: "salt",
  tepung: "flour",
  minyak: "oil",
  bawang: "onion",
  susu: "milk",
  ikan: "fish",
  udang: "prawn",
  shrimp: "prawn",
  sotong: "squid",
  ketam: "crab",
  daging: "meat",
  lembu: "beef",
  kambing: "mutton",
  goat: "mutton",
  babi: "pork",
  sayur: "vegetable",
  sayuran: "vegetable",
  veg: "vegetable",
  veggie: "vegetable",
  cili: "chilli",
  chili: "chilli",
  chilly: "chilli",
  roti: "bread",
  kelapa: "coconut",
  santan: "santan coconut",
  kentang: "potato",
  kubis: "cabbage",
  timun: "cucumber",
  bayam: "spinach",
  halia: "ginger",
  kunyit: "turmeric",
  lada: "pepper",
  kopi: "coffee",
  teh: "tea",
  mentega: "butter",
  marjerin: "margarine",
  jem: "jam",
  kacang: "bean",
  tauhu: "tofu",
  taugeh: "bean sprout",
  tauge: "bean sprout",
  mee: "noodle",
  mi: "noodle",
  bihun: "vermicelli",
  meehoon: "vermicelli",
  kuetiau: "kway teow",
  lampin: "diaper",
  nappy: "diaper",
  nappie: "diaper",
  sabun: "soap",
  syampu: "shampoo",
  pisang: "banana",
  epal: "apple",
  oren: "orange",
  limau: "lime",
  nanas: "pineapple",
  betik: "papaya",
  tembikai: "watermelon",
  anggur: "grape",
  jambu: "guava",
  kicap: "soy sauce",
  soya: "soy",
  sos: "sauce",
  ketchup: "tomato sauce",
  bilis: "anchovy",
  kerang: "cockle",
  tiram: "oyster",
  serbuk: "powder",
  rempah: "spice",
  kari: "curry",
  paket: "packet",
  // Words in PriceCatcher's Malay category names.
  segera: "instant",
  bayi: "baby",
  makanan: "food",
  buah: "fruit",
  buahan: "fruit",
  kering: "dried",
  lemak: "fat",
  kotak: "box",
  krimer: "creamer",
  minum: "drink",
  minuman: "drink",
  sapuan: "spread",
  esen: "essence",
  ragi: "yeast",
};

/** Words that say what kind of question it is, not which item. */
const STOPWORDS = new Set(
  `a about across all am an and any are around as at average be been best buy by can cheap
  cheaper cheapest compare compared comparison cost costs costing current currently dear dearer
  dearest did do does down each every expensive fall fallen fell find for from get go gone got
  had has have how i in increase increased is it item items its kilo know last least less like
  low lower lowest malaysia malaysian many me median month months more most much my near now of
  on or over past per price priced prices pricing pricey pricier priciest rise risen rising rose
  shop shops show since store stores than that the there these this those to today trend typical
  up usual usually versus vs was week were what where which who whole why will with worth year
  years you your
  harga berapa murah mahal kat di mana yang paling ke dan atau sekarang tak tidak ada naik turun
  untuk dekat negeri kedai pasar raya runcit basah borong
  market markets supermarket supermarkets hypermarket hypermarkets wet wholesale wholesaler
  grocery groceries minimarket mini convenience state states district districts area town city
  bought selling sold sell value rm ringgit cent cents would could should need want total
  together basket spend spending pay paying buying family weekly monthly list`.split(/\s+/),
);

const UNIT = /^(\d+(?:\.\d+)?)(kg|g|ml|l)$/;

/** The search terms for a piece of text: Malay mapped to English, stopwords dropped, stemmed. */
export function terms(text: string, keepStopwords = false): string[] {
  const t = words(text)
    .join(" ")
    .replace(UNIT_RE, (_, n: string, unit: string) => `${n}${UNITS[unit]}`)
    .replace(PHRASE_RE, (m) => PHRASES[m] ?? m);
  const out: string[] = [];
  for (const w of t.split(" ")) {
    if (!w) continue;
    const mapped = WORDS[w] ?? WORDS[stem(w)] ?? w;
    for (const part of mapped.split(" ")) {
      const s = stem(part);
      if (keepStopwords || !STOPWORDS.has(part)) out.push(WORDS[s] ?? s);
    }
  }
  return out;
}

export interface Candidate {
  item: CatalogItem;
  score: number;
  /** The question's terms this item matched. */
  matched: string[];
}

export interface SearchResult {
  candidates: Candidate[];
  /** The question's item words, after mapping. */
  terms: string[];
  /** Terms that matched no item at all, such as "petrol". */
  unmatched: string[];
}

interface Entry {
  item: CatalogItem;
  /** term → weight: names count fully, a category or pack size alone less. */
  weights: Map<string, number>;
  /** Terms of the Malay category: an item named for a term and filed under it is more about it. */
  core: Set<string>;
}

export class ItemIndex {
  private readonly entries: Entry[];
  private readonly df = new Map<string, number>();

  constructor(catalog: Catalog) {
    // 38 categories and about 100 pack sizes serve 507 items: work each out once.
    const categoryEn = new Map(catalog.categories.map((c) => [c.ms, c.en]));
    const memo = new Map<string, string[]>();
    const once = (text: string) => {
      let t = memo.get(text);
      if (!t) {
        t = terms(text);
        memo.set(text, t);
      }
      return t;
    };
    this.entries = catalog.items.map((item) => {
      const weights = new Map<string, number>();
      const add = (list: string[], weight: number) => {
        for (const t of list) weights.set(t, Math.max(weights.get(t) ?? 0, weight));
      };
      add(terms(item.en), 1);
      add(terms(item.ms), 0.9);
      add(once(`${categoryEn.get(item.category) ?? ""} ${item.category}`), 0.5);
      const pack = once(item.unit).find((t) => UNIT.test(t));
      if (pack) weights.set(pack, Math.max(weights.get(pack) ?? 0, 0.6));
      return { item, weights, core: new Set(once(item.category)) };
    });
    for (const e of this.entries) {
      for (const t of e.weights.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
  }

  private idf(term: string): number {
    const df = this.df.get(term) ?? 0;
    return df === 0 ? 0 : Math.log(1 + this.entries.length / df);
  }

  /**
   * Up to `limit` candidates, taken in turn from each term's best matches so that a question
   * about eggs and cooking oil lists eggs as well as oils. Within a term, items rank by score and
   * then by how many shops sell them. A pack size alone ("1kg") doesn't make a match.
   */
  search(question: string, opts: { limit?: number } = {}): SearchResult {
    const limit = opts.limit ?? 15;
    const qterms = [...new Set(terms(question))];
    // term → [candidate, how much this term alone scores for it]
    const byTerm = new Map<string, [Candidate, number][]>();
    for (const e of this.entries) {
      let score = 0;
      let named = false;
      const parts: [string, number][] = [];
      for (const t of qterms) {
        const w = e.weights.get(t);
        if (w === undefined) continue;
        const part = (w + (w >= 0.9 && e.core.has(t) ? 0.5 : 0)) * this.idf(t);
        score += part;
        named ||= w !== 0.6;
        parts.push([t, part]);
      }
      if (!named) continue;
      // Items no longer checked rank below current ones that match as well.
      const stale = e.item.shops === 0 ? 0.8 : 1;
      const c = { item: e.item, score: score * stale, matched: parts.map(([t]) => t) };
      for (const [t, part] of parts) byTerm.set(t, [...(byTerm.get(t) ?? []), [c, part * stale]]);
    }
    const rank = (a: Candidate, b: Candidate) =>
      b.score - a.score || b.item.shops - a.item.shops || a.item.code - b.item.code;
    // Each term's list puts the items most about that term first: for "chicken", chicken
    // before chicken eggs, even though eggs also match "egg".
    const lists = qterms.map((t) =>
      (byTerm.get(t) ?? []).sort(([a, pa], [b, pb]) => pb - pa || rank(a, b)).map(([c]) => c),
    );
    const picked = new Map<number, Candidate>();
    const next = lists.map(() => 0);
    while (picked.size < limit) {
      let added = false;
      lists.forEach((l, i) => {
        while (next[i]! < l.length && picked.has(l[next[i]!]!.item.code)) next[i]!++;
        const c = l[next[i]!];
        if (c && picked.size < limit) {
          picked.set(c.item.code, c);
          added = true;
        }
      });
      if (!added) break;
    }
    const candidates = [...picked.values()].sort(rank);
    return {
      candidates,
      terms: qterms,
      unmatched: qterms.filter((t) => !byTerm.has(t) && !UNIT.test(t)),
    };
  }
}
