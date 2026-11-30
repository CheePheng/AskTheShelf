/** Numbers, months and names as the answers write them. */
import type { CatalogItem } from "./types.js";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2026-11" → "November 2026". */
export function monthName(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** "2026-11" → "Nov 2026", or "Nov" with `year: false`. */
export function shortMonth(month: string, year = true): string {
  const [y, m] = month.split("-");
  const name = MONTHS[Number(m) - 1]!.slice(0, 3);
  return year ? `${name} ${y}` : name;
}

/** "2026-11-27" → "27 November". */
export function dayName(day: string): string {
  const [, m, d] = day.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + by;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm);
}

export function money(x: number): string {
  return `RM ${x.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A change as a share: "11%", "3.2%", "0.4%". */
export function percent(fraction: number): string {
  const p = Math.abs(fraction * 100);
  return `${p >= 10 ? Math.round(p) : Math.round(p * 10) / 10}%`;
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-MY")} ${n === 1 ? one : many}`;
}

/** "a, b and c". */
export function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** "Chicken eggs, grade B (30 eggs)", "Pineapple (each)"; a name ending in ")" gets a comma. */
export function itemLabel(item: Pick<CatalogItem, "en" | "unit">): string {
  return item.en.endsWith(")") ? `${item.en}, ${item.unit}` : `${item.en} (${item.unit})`;
}

/**
 * An item inside a sentence, marked **like this**: names are written as catalogue entries
 * ("Chicken, cleaned (standard)"), so the page sets them in bold to read as names.
 */
export function itemName(item: Pick<CatalogItem, "en" | "unit">): string {
  return `**${itemLabel(item)}**`;
}

/** Removes the ** marks, for plain text. */
export function plainText(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1");
}

/**
 * Shop names and addresses are in capitals in the data, with stray commas. Words become title
 * case, except short ones without vowels (JB, KL, SS2, SDN BHD), which are usually abbreviations.
 */
export function titleCase(text: string): string {
  return text
    .replace(/\s*,\s*/g, ", ")
    .replace(/(, )+(?=,|$)/g, "")
    .replace(/(,\s*)+/g, ", ")
    .replace(/[\s,.]+$/, "")
    .toLowerCase()
    .split(/(\s+|-|\/|\()/)
    .map((w) => {
      if (!w.trim() || /^[\s\-/(]$/.test(w)) return w;
      const upper = w.toUpperCase();
      if (/\d/.test(w) && w.length <= 6) return upper;
      if (w.length <= 3 && !/[aeiou]/.test(w)) return upper;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join("");
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Median with the middle two averaged, as DuckDB's median does. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Linear-interpolated quantile, as DuckDB's quantile_cont. */
export function quantile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export function round2(x: number): number {
  return Math.round((x + Number.EPSILON) * 100) / 100;
}
