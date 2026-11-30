/**
 * Places in a question: PriceCatcher's 16 states and 169 districts, plus the names people use
 * (KL, Penang, JB) and big towns mapped to the district their shops are filed under. The town
 * list was made from the shop addresses in the data: Shah Alam's shops are in Petaling, Skudai's
 * and Kulai's in Johor Bahru.
 */
import { normalize } from "./text.js";
import type { Catalog } from "./types.js";

export interface Place {
  state: string | null;
  /** Only with a state. */
  district: string | null;
}

export const NATIONAL: Place = { state: null, district: null };

export interface PlaceMention {
  /** The words in the question. */
  text: string;
  place: Place;
}

const STATE_NAMES: Record<string, string> = {
  kl: "W.P. Kuala Lumpur",
  "kuala lumpur": "W.P. Kuala Lumpur",
  "wp kuala lumpur": "W.P. Kuala Lumpur",
  "wilayah persekutuan": "W.P. Kuala Lumpur",
  penang: "Pulau Pinang",
  pinang: "Pulau Pinang",
  malacca: "Melaka",
  n9: "Negeri Sembilan",
  "n sembilan": "Negeri Sembilan",
  labuan: "W.P. Labuan",
  putrajaya: "W.P. Putrajaya",
  johore: "Johor",
};

const TOWNS: Record<string, [state: string, district: string]> = {
  jb: ["Johor", "Johor Bahru"],
  skudai: ["Johor", "Johor Bahru"],
  kulai: ["Johor", "Johor Bahru"],
  senai: ["Johor", "Johor Bahru"],
  "pasir gudang": ["Johor", "Johor Bahru"],
  masai: ["Johor", "Johor Bahru"],
  tebrau: ["Johor", "Johor Bahru"],
  pj: ["Selangor", "Petaling Jaya"],
  damansara: ["Selangor", "Petaling Jaya"],
  "shah alam": ["Selangor", "Petaling"],
  subang: ["Selangor", "Petaling"],
  "subang jaya": ["Selangor", "Petaling"],
  puchong: ["Selangor", "Petaling"],
  kajang: ["Selangor", "Hulu Langat"],
  bangi: ["Selangor", "Hulu Langat"],
  semenyih: ["Selangor", "Hulu Langat"],
  "seri kembangan": ["Selangor", "Hulu Langat"],
  selayang: ["Selangor", "Gombak"],
  "batu caves": ["Selangor", "Gombak"],
  dengkil: ["Selangor", "Sepang"],
  banting: ["Selangor", "Kuala Langat"],
  ipoh: ["Perak", "Kinta"],
  taiping: ["Perak", "Larut, Matang & Selama"],
  "teluk intan": ["Perak", "Hilir Perak"],
  "george town": ["Pulau Pinang", "Timur Laut"],
  georgetown: ["Pulau Pinang", "Timur Laut"],
  "bayan lepas": ["Pulau Pinang", "Barat Daya"],
  butterworth: ["Pulau Pinang", "Seberang Perai Utara"],
  "bukit mertajam": ["Pulau Pinang", "Seberang Perai Tengah"],
  kk: ["Sabah", "Kota Kinabalu"],
  nilai: ["Negeri Sembilan", "Seremban"],
  "alor setar": ["Kedah", "Kota Setar"],
  "alor star": ["Kedah", "Kota Setar"],
  "sungai petani": ["Kedah", "Kuala Muda"],
  "sg petani": ["Kedah", "Kuala Muda"],
  kb: ["Kelantan", "Kota Bharu"],
  kt: ["Terengganu", "Kuala Terengganu"],
  bangsar: ["W.P. Kuala Lumpur", "Lembah Pantai"],
  setapak: ["W.P. Kuala Lumpur", "Wangsa Maju"],
  "ayer keroh": ["Melaka", "Melaka Tengah"],
  "bandar melaka": ["Melaka", "Melaka Tengah"],
  "melaka city": ["Melaka", "Melaka Tengah"],
  cyberjaya: ["W.P. Putrajaya", "Cyberjaya"],
};

/** District names that are also everyday words, matched only with their state named. */
const AMBIGUOUS = new Set(["batu", "song", "pekan", "yan", "sik", "bau", "pakan"]);

/** Names people use for the states and districts with official-looking names in the data. */
const DISPLAY: Record<string, string> = {
  "W.P. Kuala Lumpur": "Kuala Lumpur",
  "W.P. Labuan": "Labuan",
  "W.P. Putrajaya": "Putrajaya",
  "Pulau Pinang": "Penang",
  "Wp Putrajaya": "Putrajaya",
  "W.P Labuan": "Labuan",
};

export function displayName(name: string): string {
  return DISPLAY[name] ?? name;
}

/** "Johor Bahru, Johor", "Penang" or "Malaysia". */
export function placeName(place: Place): string {
  if (!place.state) return "Malaysia";
  const state = displayName(place.state);
  if (!place.district) return state;
  const district = displayName(place.district);
  return district === state ? district : `${district}, ${state}`;
}

export function placeKey(place: Place): string {
  return place.state ? (place.district ? `${place.state}|${place.district}` : place.state) : "";
}

export function samePlace(a: Place, b: Place): boolean {
  return a.state === b.state && a.district === b.district;
}

interface Pattern {
  re: RegExp;
  place: Place;
  needsState?: string;
}

const patternCache = new WeakMap<Catalog, Pattern[]>();

function patterns(catalog: Catalog): Pattern[] {
  const cached = patternCache.get(catalog);
  if (cached) return cached;
  const list: { words: string; place: Place; needsState?: string }[] = [];
  for (const state of catalog.states) {
    list.push({ words: normalize(state), place: { state, district: null } });
    list.push({ words: normalize(displayName(state)), place: { state, district: null } });
    for (const district of catalog.districts[state] ?? []) {
      const words = normalize(district);
      const place = { state, district };
      if (AMBIGUOUS.has(words)) list.push({ words, place, needsState: state });
      else if (words !== normalize(state)) list.push({ words, place });
    }
  }
  for (const [words, state] of Object.entries(STATE_NAMES)) {
    if (catalog.states.includes(state)) list.push({ words, place: { state, district: null } });
  }
  for (const [words, [state, district]] of Object.entries(TOWNS)) {
    if (catalog.districts[state]?.includes(district))
      list.push({ words, place: { state, district } });
  }
  // Longest names first, so "johor bahru" wins over "johor" and "hulu perak" over "perak".
  const seen = new Set<string>();
  const out = list
    .filter((p) => p.words && !seen.has(p.words) && seen.add(p.words))
    .sort((a, b) => b.words.length - a.words.length)
    .map((p) => ({
      re: new RegExp(`(?<![a-z0-9])${p.words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`),
      place: p.place,
      ...(p.needsState ? { needsState: p.needsState } : {}),
    }));
  patternCache.set(catalog, out);
  return out;
}

/** The places a question names, in the order it names them, and the question without them. */
export function findPlaces(
  question: string,
  catalog: Catalog,
): { mentions: PlaceMention[]; rest: string } {
  let text = normalize(question);
  const found: { at: number; mention: PlaceMention }[] = [];
  for (const p of patterns(catalog)) {
    for (;;) {
      const m = p.re.exec(text);
      if (!m) break;
      found.push({ at: m.index, mention: { text: m[0], place: p.place } });
      text = text.slice(0, m.index) + " ".repeat(m[0].length) + text.slice(m.index + m[0].length);
    }
  }
  found.sort((a, b) => a.at - b.at);
  let mentions = found.map((f) => f.mention);
  // An ambiguous district counts only when its state is also named; the state is then implied.
  mentions = mentions.filter((m) => {
    const p = patterns(catalog).find((x) => x.place === m.place);
    return (
      !p?.needsState || mentions.some((o) => o.place.state === p.needsState && !o.place.district)
    );
  });
  const hasDistrict = new Set(mentions.filter((m) => m.place.district).map((m) => m.place.state));
  mentions = mentions.filter((m) => m.place.district || !hasDistrict.has(m.place.state));
  return { mentions, rest: text.replace(/\s+/g, " ").trim() };
}

/** Reads a state or district the way a model or a person might write it. */
export function resolveState(name: string, catalog: Catalog): string | null {
  const n = normalize(name);
  for (const state of catalog.states) {
    if (normalize(state) === n || normalize(displayName(state)) === n) return state;
  }
  const alias = STATE_NAMES[n];
  return alias && catalog.states.includes(alias) ? alias : null;
}

export function resolveDistrict(
  name: string,
  state: string | null,
  catalog: Catalog,
): Place | null {
  const n = normalize(name);
  const states = state ? [state] : catalog.states;
  const hits: Place[] = [];
  for (const s of states) {
    for (const d of catalog.districts[s] ?? []) {
      if (normalize(d) === n || normalize(displayName(d)) === n)
        hits.push({ state: s, district: d });
    }
  }
  const town = TOWNS[n];
  if (!hits.length && town && (!state || town[0] === state)) {
    hits.push({ state: town[0], district: town[1] });
  }
  return hits.length === 1 ? hits[0]! : null;
}
