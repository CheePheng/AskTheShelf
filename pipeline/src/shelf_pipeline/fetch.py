"""Downloads PriceCatcher's monthly Parquet files and lookup tables into a local cache."""

from __future__ import annotations

import datetime as dt
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://storage.data.gov.my/pricecatcher"
LOOKUPS = ("lookup_item", "lookup_premise")
USER_AGENT = "ask-the-shelf-pipeline/0.1"


def month_range(first: str, last: str) -> list[str]:
    """Months from first to last inclusive, as YYYY-MM."""
    y, m = map(int, first.split("-"))
    ly, lm = map(int, last.split("-"))
    out = []
    while (y, m) <= (ly, lm):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def shift(month: str, by: int) -> str:
    y, m = map(int, month.split("-"))
    total = y * 12 + (m - 1) + by
    return f"{total // 12:04d}-{total % 12 + 1:02d}"


def exists(url: str) -> bool:
    request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status == 200
    except urllib.error.HTTPError:
        return False


def latest_month(today: dt.date | None = None) -> str:
    """The newest month with a published file: this month or one of the three before it."""
    today = today or dt.date.today()
    month = f"{today.year:04d}-{today.month:02d}"
    for back in range(4):
        candidate = shift(month, -back)
        if exists(f"{BASE}/pricecatcher_{candidate}.parquet"):
            return candidate
    raise RuntimeError("No PriceCatcher file found for this month or the three before it.")


def download(url: str, target: Path, refresh: bool = False) -> Path:
    if target.exists() and not refresh:
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    tmp = target.with_suffix(".part")
    with urllib.request.urlopen(request, timeout=120) as response, open(tmp, "wb") as out:
        while chunk := response.read(1 << 16):
            out.write(chunk)
    tmp.replace(target)
    return target


def fetch(cache: Path, months: list[str], refresh_latest: bool = True) -> list[Path]:
    """Downloads the lookups (always fresh) and each month (the latest one fresh, as it grows)."""
    paths = [download(f"{BASE}/{name}.parquet", cache / f"{name}.parquet", refresh=True) for name in LOOKUPS]
    for month in months:
        paths.append(
            download(
                f"{BASE}/pricecatcher_{month}.parquet",
                cache / f"pricecatcher_{month}.parquet",
                refresh=refresh_latest and month == months[-1],
            )
        )
    return paths
