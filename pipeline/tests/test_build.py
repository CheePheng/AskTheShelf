"""The build on a tiny hand-made PriceCatcher, where every expected figure can be worked out by hand."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import duckdb
import pytest

from shelf_pipeline.build import build, clean, unit_en
from shelf_pipeline.fetch import month_range, shift

ITEMS = [
    (1110, "TELUR AYAM GRED B", "30 biji", "BARANGAN SEGAR", "TELUR"),
    (1, "AYAM BERSIH - STANDARD", "1kg", "BARANGAN SEGAR", "AYAM"),
    (99999, "BARANG BARU", "1kg", "BARANGAN KERING", "BERAS"),
]
PREMISES = [
    (11, "PASAR BESAR  JB", "JALAN WONG AH FOOK", "Pasar Basah", "Johor", "Johor Bahru"),
    (12, "MYDIN JB", "JALAN TEBRAU", "Pasar Raya / Supermarket", "Johor", "Johor Bahru"),
    (21, "AEON SHAH ALAM", "SEKSYEN 13", "Hypermarket", "Selangor", "Petaling"),
    (22, "KEDAI ALI", "SS2", "Kedai Runcit", "Selangor", "Petaling"),
    (23, "KEDAI MURAH", "SS3", "Kedai Runcit", "Selangor", "Petaling"),
    (30, "NO STATE", "?", "Kedai Runcit", None, None),
]
OCT, NOV = "2026-10", "2026-11"


def day(month: str, d: int) -> dt.date:
    y, m = map(int, month.split("-"))
    return dt.date(y, m, d)


# (month, day, premise, item, price)
PRICES = [
    # Eggs in October: every shop 14.00 except shop 21 at 15.00.
    *[(OCT, 3, p, 1110, 14.0) for p in (11, 12, 22, 23)],
    (OCT, 3, 21, 1110, 15.0),
    # Eggs in November: shop 11 surveyed three times (median 13.00), one typo shop (1.30).
    (NOV, 2, 11, 1110, 12.0),
    (NOV, 9, 11, 1110, 13.0),
    (NOV, 16, 11, 1110, 30.0),
    (NOV, 2, 12, 1110, 13.5),
    (NOV, 2, 21, 1110, 14.5),
    (NOV, 2, 22, 1110, 14.0),
    (NOV, 2, 23, 1110, 1.30),
    # A shop with no state, and a zero price: both left out.
    (NOV, 2, 30, 1110, 2.0),
    (NOV, 3, 12, 1110, 0.0),
    # Chicken in November only.
    (NOV, 2, 11, 1, 9.5),
    (NOV, 2, 21, 1, 10.5),
    # An item without an English name yet.
    (NOV, 2, 22, 99999, 3.0),
]


@pytest.fixture(scope="module")
def built(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("shelf")
    cache, out = root / "cache", root / "data"
    cache.mkdir()
    con = duckdb.connect()

    def write(name: str, columns: str, rows: list[tuple]) -> None:
        con.execute(f"CREATE OR REPLACE TABLE t ({columns})")
        con.executemany(f"INSERT INTO t VALUES ({','.join('?' * len(rows[0]))})", rows)
        con.execute(f"COPY t TO '{(cache / f'{name}.parquet').as_posix()}' (FORMAT parquet)")

    write("lookup_item", "item_code BIGINT, item VARCHAR, unit VARCHAR, item_group VARCHAR, item_category VARCHAR", ITEMS)
    write(
        "lookup_premise",
        "premise_code BIGINT, premise VARCHAR, address VARCHAR, premise_type VARCHAR, state VARCHAR, district VARCHAR",
        PREMISES,
    )
    for month in (OCT, NOV):
        rows = [(day(m, d), p, i, price) for m, d, p, i, price in PRICES if m == month]
        write(f"pricecatcher_{month}", "date DATE, premise_code BIGINT, item_code BIGINT, price DOUBLE", rows)
    stats = build(cache, out, [OCT, NOV])
    assert stats["missingNames"] == [99999]
    return out


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def test_national_figures_are_medians_of_shop_medians(built: Path) -> None:
    eggs = read(built / "items" / "1110.json")
    # October: 14, 14, 14, 14, 15. November shop medians: 13 (of 12, 13, 30), 13.5, 14.5, 14, 1.3.
    assert eggs["national"] == [[14.0, 5], [13.5, 5]]
    assert eggs["state"]["Johor"] == [[14.0, 2], [13.25, 2]]
    assert eggs["district"]["Selangor|Petaling"] == [[14.0, 3], [14.0, 3]]
    assert eggs["type"]["Kedai Runcit"][1] == [7.65, 2]


def test_shop_lists_keep_every_price_and_mark_a_fence(built: Path) -> None:
    eggs = read(built / "items" / "1110.json")
    nov = eggs["shops"][NOV]
    assert [p for p, _ in nov] == [23, 11, 12, 22, 21]  # cheapest first
    assert dict(nov)[11] == 13.0
    lo, hi = eggs["fence"][NOV]
    # Q1 13, Q3 14, spread max(1, 5% of 13.5) = 1: the fence is 10 to 17.
    assert (lo, hi) == (10.0, 17.0)
    assert dict(nov)[23] < lo  # the typo is outside it
    assert all(lo <= price <= hi for p, price in nov if p != 23)


def test_shops_without_a_state_and_zero_prices_are_left_out(built: Path) -> None:
    premises = read(built / "premises.json")
    assert "30" not in premises
    assert premises["11"] == ["PASAR BESAR JB", "JALAN WONG AH FOOK", "Pasar Basah", "Johor", "Johor Bahru"]
    eggs = read(built / "items" / "1110.json")
    assert 30 not in [p for p, _ in eggs["shops"][NOV]]


def test_catalog_names_units_and_coverage(built: Path) -> None:
    catalog = read(built / "catalog.json")
    by_code = {i["code"]: i for i in catalog["items"]}
    assert by_code[1110]["en"] == "Chicken eggs, grade B"
    assert by_code[1110]["unit"] == "30 eggs"
    assert by_code[1110]["shops"] == 5
    assert by_code[1110]["monthsSeen"] == 2
    assert by_code[1]["lastMonth"] == NOV
    assert by_code[1110]["byState"] == {"Johor": 2, "Selangor": 3}
    assert by_code[99999]["en"] == "Barang baru"  # falls back to the Malay name
    assert catalog["latest"] == NOV and catalog["latestDay"] == "2026-11-16"
    assert catalog["districts"] == {"Johor": ["Johor Bahru"], "Selangor": ["Petaling"]}
    assert {"ms": "Pasar Basah", "en": "Wet market"} in catalog["shopTypes"]
    assert catalog["records"] == 15  # raw rows with a price, a known shop and a known item


def test_summary_has_every_item_by_state(built: Path) -> None:
    summary = read(built / "summary.json")
    assert summary["months"] == [OCT, NOV]
    assert summary["items"]["1"]["national"] == [None, [10.0, 2]]
    assert summary["items"]["1"]["state"]["Selangor"] == [None, [10.5, 1]]


@pytest.mark.parametrize(
    ("unit", "category", "expected"),
    [
        ("30 biji", "TELUR", "30 eggs"),
        ("1 biji", "BUAH-BUAHAN", "each"),
        ("1kg", None, "1 kg"),
        ("3.6 KG", None, "3.6 kg"),
        ("946ML", None, "946 ml"),
        ("1 liter", None, "1 litre"),
        ("1.5 liter", None, "1.5 litres"),
        ("+- 500g", None, "about 500 g"),
        ("5 X 79g", None, "5 × 79 g"),
        ("M64, L54, XL42", None, "1 pack (64 M, 54 L or 42 XL)"),
        ("±100kg/seekor", None, "about 100 kg each"),
        ("sekeping", None, "1 piece"),
    ],
)
def test_units_in_plain_english(unit: str, category: str | None, expected: str) -> None:
    assert unit_en(unit, category) == expected


def test_clean_repairs_the_mangled_symbols() -> None:
    assert clean("IKAN MERAH (b\t% 1 KILOGRAM SEEKOR)") == "IKAN MERAH (≥ 1 KILOGRAM SEEKOR)"
    assert clean("  IKAN   TERUBOK (b\t$ 4 EKOR) ") == "IKAN TERUBOK (≤ 4 EKOR)"


def test_months() -> None:
    assert month_range("2025-11", "2026-02") == ["2025-11", "2025-12", "2026-01", "2026-02"]
    assert shift("2026-01", -1) == "2025-12"
    assert shift("2026-11", -23) == "2024-12"
