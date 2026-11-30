"""shelf-data fetch | build [--months N] [--latest YYYY-MM]"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .build import build
from .fetch import fetch, latest_month, month_range, shift

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / "pipeline" / ".cache"
OUT = ROOT / "data"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="shelf-data")
    parser.add_argument("command", choices=["fetch", "build", "all"])
    parser.add_argument("--months", type=int, default=24, help="how many months to keep (default 24)")
    parser.add_argument("--latest", help="the newest month, YYYY-MM (default: the newest published)")
    args = parser.parse_args(argv)

    latest = args.latest or (latest_month() if args.command != "build" else None)
    if latest is None:
        cached = sorted(p.stem.removeprefix("pricecatcher_") for p in CACHE.glob("pricecatcher_*.parquet"))
        if not cached:
            print("Nothing cached yet: run shelf-data fetch first.", file=sys.stderr)
            return 1
        latest = cached[-1]
    months = month_range(shift(latest, -(args.months - 1)), latest)

    if args.command in ("fetch", "all"):
        paths = fetch(CACHE, months)
        print(f"fetched {len(paths)} files, {months[0]} to {months[-1]}")
    if args.command in ("build", "all"):
        stats = build(CACHE, OUT, months)
        print(
            f"built data for {stats['items']} items, {stats['premises']} shops, "
            f"{stats['records']:,} price records over {stats['months']} months"
        )
        if stats["missingNames"]:
            codes = ", ".join(map(str, stats["missingNames"]))
            print(f"warning: no English name yet for items {codes} (add them to names_en.json)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
