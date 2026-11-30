"""Summarises PriceCatcher into the compact files the app reads.

Every figure is a median of shop prices: first each shop's median price for an item in a month
(shops are surveyed on several days), then the median across shops. Medians shrug off the odd
mistyped price. For shop-by-shop answers, each item and month also gets a fence: prices more
than three spreads (interquartile ranges) beyond the middle half are marked as unusual, likely a
typo or a different pack size, and the app leaves them out of cheapest and dearest lists.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path

import duckdb

SOURCE = {
    "name": "PriceCatcher",
    "publisher": "Ministry of Domestic Trade and Cost of Living (KPDN), published by the Department of Statistics Malaysia (DOSM)",
    "url": "https://open.dosm.gov.my/data-catalogue/pricecatcher",
    "licence": "CC BY 4.0",
    "licenceUrl": "https://creativecommons.org/licenses/by/4.0/",
}

SHOP_TYPE_EN = {
    "Pasar Mini": "Mini market",
    "Pasar Raya / Supermarket": "Supermarket",
    "Kedai Runcit": "Grocery shop",
    "Pasar Basah": "Wet market",
    "Restoran Melayu": "Malay restaurant",
    "Restoran India Muslim": "Indian Muslim restaurant",
    "Restoran Cina": "Chinese restaurant",
    "Hypermarket": "Hypermarket",
    "Medan Selera": "Hawker centre",
    "Foodcourt": "Food court",
    "Borong": "Wholesaler",
    "Kedai Serbaneka": "Convenience store",
}

GROUP_EN = {
    "BARANGAN BERBUNGKUS": "Packaged goods",
    "BARANGAN KERING": "Dry goods",
    "BARANGAN SEGAR": "Fresh food",
    "MINUMAN": "Drinks",
    "PRODUK KEBERSIHAN": "Cleaning and hygiene",
    "SUSU DAN BARANGAN BAYI": "Milk and baby goods",
}

# The fence: Q1 - K * spread to Q3 + K * spread, where the spread is the interquartile range but
# never less than FLOOR of the median (for price-controlled items most shops charge the same).
FENCE_K = 3
FENCE_FLOOR = 0.05

NAMES = json.loads(Path(__file__).with_name("names_en.json").read_text(encoding="utf-8"))

# The lookup file has a few UTF-8 symbols with their top bits stripped.
_MANGLED = {"b\t%": "≥", "b\t$": "≤"}


def clean(text: str | None) -> str:
    text = text or ""
    for bad, good in _MANGLED.items():
        text = text.replace(bad, good)
    return " ".join(text.split())


def unit_en(unit: str, category: str | None) -> str:
    """The pack size in plain English: "30 biji" is 30 eggs, "1kg" is 1 kg."""
    u = clean(unit)
    if m := re.fullmatch(r"(\d+) biji", u, re.I):
        n = int(m[1])
        if category == "TELUR":
            return "1 egg" if n == 1 else f"{n} eggs"
        return "each" if n == 1 else f"{n} pieces"
    if re.fullmatch(r"1 batang", u, re.I):
        return "each"
    if u.lower() == "sekeping":
        return "1 piece"
    if m := re.fullmatch(r"(\d+) beg", u, re.I):
        return f"{m[1]} bags"
    if m := re.fullmatch(r"(\d+) PAD", u, re.I):
        return f"{m[1]} pads"
    if m := re.fullmatch(r"±\s*(\d+)\s*kg/seekor", u, re.I):
        return f"about {m[1]} kg each"
    if re.fullmatch(r"(?:[SMLX]+\d+)(?:, [SMLX]+\d+)*", u):
        sizes = [re.fullmatch(r"([SMLX]+)(\d+)", s) for s in u.split(", ")]
        listed = [f"{s[2]} {s[1]}" for s in sizes if s]
        return "1 pack (" + (listed[0] if len(listed) == 1 else ", ".join(listed[:-1]) + " or " + listed[-1]) + ")"
    u = re.sub(r"^\+-\s*", "about ", u)
    u = re.sub(r"\s*[xX]\s*", " × ", u) if re.fullmatch(r"\d+\s*[xX]\s*\d+\s*g", u) else u
    u = re.sub(r"(\d)\s*(kg|g|ml|liter)\b", r"\1 \2", u, flags=re.I)
    u = re.sub(r"\b(KG|Kg)\b", "kg", u)
    u = re.sub(r"\bG\b", "g", u)
    u = re.sub(r"\bML\b", "ml", u)
    u = re.sub(r"^1 liter$", "1 litre", u, flags=re.I)
    u = re.sub(r"\bliter\b", "litres", u, flags=re.I)
    return u


def r2(x: float | None) -> float | None:
    return None if x is None else round(float(x) + 1e-9, 2)


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n")


def build(cache: Path, out: Path, months: list[str], shop_months: int = 2) -> dict:
    con = duckdb.connect()
    files = [str(cache / f"pricecatcher_{m}.parquet").replace("\\", "/") for m in months]
    con.execute(f"CREATE VIEW raw AS SELECT * FROM read_parquet({files!r})")
    con.execute(
        "CREATE TABLE item AS SELECT * FROM read_parquet(?) WHERE item_code > 0",
        [str(cache / "lookup_item.parquet")],
    )
    con.execute(
        """CREATE TABLE premise AS
           SELECT premise_code, trim(premise) AS premise, trim(address) AS address,
                  trim(premise_type) AS ptype, trim(state) AS state, trim(district) AS district
           FROM read_parquet(?) WHERE premise_code > 0 AND state IS NOT NULL""",
        [str(cache / "lookup_premise.parquet")],
    )
    # One price per shop, item and month: the median of the days it was surveyed.
    con.execute(
        """CREATE TABLE pm AS
           SELECT strftime(r.date, '%Y-%m') AS month, r.premise_code, r.item_code,
                  median(r.price) AS price, count(*) AS n,
                  p.state, p.district, p.ptype
           FROM raw r JOIN premise p USING (premise_code) JOIN item i USING (item_code)
           WHERE r.price > 0
           GROUP BY ALL"""
    )

    def table(sql: str, params: list | None = None) -> list[tuple]:
        return con.execute(sql, params or []).fetchall()

    month_index = {m: i for i, m in enumerate(months)}
    blank = lambda: [None] * len(months)  # noqa: E731

    national: dict[int, list] = defaultdict(blank)
    for code, month, med, shops in table(
        "SELECT item_code, month, median(price), count(*) FROM pm GROUP BY ALL"
    ):
        national[code][month_index[month]] = [r2(med), shops]

    by_state: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(blank))
    for code, state, month, med, shops in table(
        "SELECT item_code, state, month, median(price), count(*) FROM pm GROUP BY ALL"
    ):
        by_state[code][state][month_index[month]] = [r2(med), shops]

    by_district: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(blank))
    for code, state, district, month, med, shops in table(
        "SELECT item_code, state, district, month, median(price), count(*) FROM pm GROUP BY ALL"
    ):
        by_district[code][f"{state}|{district}"][month_index[month]] = [r2(med), shops]

    by_type: dict[int, dict[str, list]] = defaultdict(lambda: defaultdict(blank))
    for code, ptype, month, med, shops in table(
        "SELECT item_code, ptype, month, median(price), count(*) FROM pm WHERE ptype IS NOT NULL GROUP BY ALL"
    ):
        by_type[code][ptype][month_index[month]] = [r2(med), shops]

    # Shop by shop for the latest months, every price kept, with each month's fence.
    recent = months[-shop_months:]
    shops: dict[int, dict[str, list]] = defaultdict(dict)
    for code, month, premise_code, price in table(
        "SELECT item_code, month, premise_code, price FROM pm WHERE list_contains(?, month) "
        "ORDER BY item_code, month, price, premise_code",
        [recent],
    ):
        shops[code].setdefault(month, []).append([premise_code, r2(price)])
    fences: dict[int, dict[str, list]] = defaultdict(dict)
    for code, month, lo, hi in table(
        f"""WITH q AS (
              SELECT item_code, month, quantile_cont(price, 0.25) AS q1,
                     quantile_cont(price, 0.75) AS q3, median(price) AS med
              FROM pm WHERE list_contains(?, month) GROUP BY ALL)
            SELECT item_code, month,
                   greatest(0, q1 - {FENCE_K} * greatest(q3 - q1, {FENCE_FLOOR} * med)),
                   q3 + {FENCE_K} * greatest(q3 - q1, {FENCE_FLOOR} * med)
            FROM q ORDER BY 1, 2""",
        [recent],
    ):
        fences[code][month] = [r2(lo), r2(hi)]

    items = table(
        """SELECT i.item_code, i.item, i.unit, trim(i.item_group), trim(i.item_category),
                  count(DISTINCT pm.premise_code) FILTER (WHERE pm.month = (SELECT max(month) FROM pm)) AS shops_latest,
                  count(DISTINCT pm.month) AS months_seen, max(pm.month) AS last_month
           FROM item i JOIN pm USING (item_code) GROUP BY ALL ORDER BY i.item_code"""
    )
    missing = [code for code, *_ in items if str(code) not in NAMES["items"]]
    # Shops per state in the latest month, so the planner can pick an item sold where asked.
    by_state_shops: dict[int, dict[str, int]] = defaultdict(dict)
    for code, state, n in table(
        "SELECT item_code, state, count(DISTINCT premise_code) FROM pm "
        "WHERE month = (SELECT max(month) FROM pm) GROUP BY ALL ORDER BY 1, 2"
    ):
        by_state_shops[code][state] = n
    catalog_items = [
        {
            "code": code,
            "en": NAMES["items"].get(str(code)) or clean(name).capitalize(),
            "ms": clean(name),
            "unit": unit_en(unit, category),
            "unitMs": clean(unit),
            "group": group,
            "category": category,
            "shops": shops_latest or 0,
            "monthsSeen": months_seen,
            "lastMonth": last_month,
            "byState": by_state_shops.get(code, {}),
        }
        for code, name, unit, group, category, shops_latest, months_seen, last_month in items
    ]

    for code, *_ in items:
        write_json(
            out / "items" / f"{code}.json",
            {
                "code": code,
                "national": national.get(code, blank()),
                "state": dict(sorted(by_state.get(code, {}).items())),
                "district": dict(sorted(by_district.get(code, {}).items())),
                "type": dict(sorted(by_type.get(code, {}).items())),
                "shops": shops.get(code, {}),
                "fence": fences.get(code, {}),
            },
        )

    # Every item's national and state series, for "what got dearer" questions across items.
    summary = {
        str(code): {
            "national": national.get(code, blank()),
            "state": dict(sorted(by_state.get(code, {}).items())),
        }
        for code, *_ in items
    }
    write_json(out / "summary.json", {"months": months, "items": summary})

    premises = table(
        """SELECT p.premise_code, p.premise, p.address, p.ptype, p.state, p.district
           FROM premise p
           WHERE p.premise_code IN (SELECT DISTINCT premise_code FROM pm WHERE list_contains(?, month))
           ORDER BY p.premise_code""",
        [recent],
    )
    write_json(
        out / "premises.json",
        {
            str(code): [clean(name), clean(address), ptype, state, district]
            for code, name, address, ptype, state, district in premises
        },
    )

    states = [s for (s,) in table("SELECT DISTINCT state FROM pm ORDER BY 1")]
    districts: dict[str, list[str]] = defaultdict(list)
    for state, district in table("SELECT DISTINCT state, district FROM pm ORDER BY 1, 2"):
        districts[state].append(district)
    types = [t for (t,) in table("SELECT DISTINCT ptype FROM pm WHERE ptype IS NOT NULL ORDER BY 1")]
    categories = sorted({category for *_, category, _s, _m, _l in items if category})
    records, latest_day = table("SELECT (SELECT sum(n) FROM pm), (SELECT max(date)::VARCHAR FROM raw)")[0]
    catalog = {
        "source": SOURCE,
        "months": months,
        "latest": months[-1],
        "latestDay": latest_day,
        "shopMonths": recent,
        "records": int(records),
        "fence": {"k": FENCE_K, "floor": FENCE_FLOOR},
        "states": states,
        "districts": dict(districts),
        "shopTypes": [{"ms": t, "en": SHOP_TYPE_EN.get(t, t)} for t in types],
        "groups": [{"ms": g, "en": GROUP_EN.get(g, g)} for g in sorted({i["group"] for i in catalog_items if i["group"]})],
        "categories": [{"ms": c, "en": NAMES["categories"].get(c, c.capitalize())} for c in categories],
        "items": catalog_items,
    }
    write_json(out / "catalog.json", catalog)
    return {
        "items": len(catalog_items),
        "premises": len(premises),
        "records": int(records),
        "months": len(months),
        "missingNames": missing,
    }
