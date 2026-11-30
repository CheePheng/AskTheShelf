"""Scores an eval run made by scripts/evals.ts.

For every question it runs, on DuckDB over the raw survey prices:
- the SQL the expected plan stands for, to check that the app's summaries agree with the raw data;
- the SQL the model wrote for the baseline, to see whether the right figure comes out.

The model's SQL runs in a read-only database with file access switched off, so it can only read
the three survey tables. An answer counts as right when its key figure (the typical price, the
cheapest shop's price, the cheapest place, the item that rose most, the total) appears in the
first row of the result.
"""

from __future__ import annotations

import decimal
import json
import re
import threading
from pathlib import Path

import duckdb

TIMEOUT_S = 90


def build_database(cache: Path, db: Path, months: list[str]) -> None:
    """The raw survey as three tables, built once from the cached Parquet files."""
    if db.exists():
        return
    tmp = db.with_suffix(".part")
    tmp.unlink(missing_ok=True)
    con = duckdb.connect(str(tmp))
    files = [str(cache / f"pricecatcher_{m}.parquet").replace("\\", "/") for m in months]
    con.execute(
        f"CREATE TABLE prices AS SELECT date, premise_code, item_code, price FROM read_parquet({files!r})"
    )
    con.execute(
        """CREATE TABLE premises AS
           SELECT premise_code, trim(premise) AS premise, trim(address) AS address,
                  trim(premise_type) AS premise_type, trim(state) AS state, trim(district) AS district
           FROM read_parquet(?) WHERE premise_code > 0 AND state IS NOT NULL""",
        [str(cache / "lookup_premise.parquet")],
    )
    con.execute(
        """CREATE TABLE items AS
           SELECT item_code, trim(item) AS item, trim(unit) AS unit, trim(item_group) AS item_group,
                  trim(item_category) AS item_category
           FROM read_parquet(?) WHERE item_code > 0""",
        [str(cache / "lookup_item.parquet")],
    )
    con.close()
    tmp.replace(db)


def run_sql(db: Path, sql: str) -> dict:
    """Rows of a query, or the error. Read-only, no file access, stopped after TIMEOUT_S."""
    con = duckdb.connect(
        str(db),
        read_only=True,
        config={"enable_external_access": False, "lock_configuration": True},
    )
    out: dict = {}

    def work() -> None:
        try:
            cur = con.execute(sql)
            out["columns"] = [d[0] for d in cur.description or []]
            out["rows"] = cur.fetchmany(200)
        except Exception as err:  # noqa: BLE001 - any failure of model-written SQL is a result
            out["error"] = f"{type(err).__name__}: {err}".splitlines()[0][:300]

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(TIMEOUT_S)
    if t.is_alive():
        con.interrupt()
        t.join(5)
        out = {"error": f"timed out after {TIMEOUT_S} s"}
    con.close()
    return out


NUMBER = re.compile(r"-?\d+(?:\.\d+)?")


def _cells(row: list) -> tuple[list[float], list[str]]:
    """Numbers and text in a row. Numbers written inside text count too ("Typical price: RM13.5")."""
    nums, strs = [], []
    for v in row:
        if isinstance(v, bool) or v is None:
            continue
        if isinstance(v, (int, float, decimal.Decimal)):
            nums.append(float(v))
        elif isinstance(v, str):
            strs.append(v.strip().lower())
            nums.extend(float(m) for m in NUMBER.findall(v.replace(",", "")))
    return nums, strs


def matches(key: dict, row: list) -> bool:
    """Whether a result row carries the key figure. Generous on form: a name counts if any text
    cell contains it, a number if any cell holds or mentions it."""
    nums, strs = _cells(row)
    kind = key["kind"]
    if kind == "money":
        return any(abs(n - key["value"]) < 0.006 for n in nums)
    if kind == "percent":
        v = key["value"]
        return any(abs(n - v) < 0.6 or abs(n * 100 - v) < 0.6 for n in nums)
    if kind in ("place", "text"):
        return any(key["value"].lower() in s for s in strs)
    if kind == "item":
        name = key["name"].strip().lower()
        return any(n == key["value"] for n in nums) or any(name in s for s in strs)
    return False


def refuses(row: list) -> bool:
    """A first row with no numbers in it: text such as "No data for petrol", or nulls."""
    return not any(isinstance(v, (int, float, decimal.Decimal)) and not isinstance(v, bool) for v in row)


def trend_change(rows: list, columns: list[str]) -> float | None:
    """Percent change from the first to the last month of a reference trend query."""
    if "typical_price" not in columns or len(rows) < 2:
        return None
    i = columns.index("typical_price")
    a, b = float(rows[0][i]), float(rows[-1][i])
    return (b - a) / a * 100


def score(run_path: Path, db: Path, out: Path | None) -> dict:
    run = json.loads(run_path.read_text(encoding="utf-8"))
    cases = []
    for c in run["cases"]:
        keys = c["keys"]
        kind = keys[0]["kind"] if keys else "none"
        result = {"id": c["id"], "set": c.get("set", "dev"), "question": c["question"], "type": c["expectedType"]}

        ref = c["reference"]
        if ref["sql"]:
            r = run_sql(db, ref["sql"])
            rows = r.get("rows") or []
            if c["expectedType"] == "trend":
                change = trend_change(rows, r.get("columns", []))
                consistent = change is not None and any(matches(k, [change]) for k in keys)
            else:
                # Reference queries sort cheapest first; "most expensive" questions read the last row.
                row = rows[-1] if rows and c.get("keyField") == "dearest" else (rows[0] if rows else None)
                consistent = row is not None and any(matches(k, list(row)) for k in keys)
            result["reference"] = {
                "consistent": consistent,
                "firstRow": [str(v) for v in rows[0]] if rows else None,
                "error": r.get("error"),
            }

        p = c.get("planner") or {}
        result["planner"] = {
            "correct": bool(p.get("correct")),
            "plan": p.get("plan"),
            "fixes": p.get("fixes"),
            "errors": p.get("errors"),
            "headline": p.get("headline"),
            "attempts": p.get("attempts"),
            "neurons": p.get("neurons"),
            "error": p.get("error"),
        }

        b = c.get("baseline")
        if b is not None:
            sql = b.get("sql")
            verdict: dict = {"sql": sql, "neurons": b.get("neurons")}
            if b.get("error"):
                verdict.update(correct=False, error=b["error"])
            elif not sql:
                verdict.update(correct=kind == "none", error=None if kind == "none" else "no SQL in the reply")
            else:
                r = run_sql(db, sql)
                rows = r.get("rows") or []
                if r.get("error"):
                    verdict.update(correct=False, error=r["error"])
                elif kind == "none":
                    # A refusal written as SQL (SELECT 'No data for petrol') carries no numbers.
                    verdict.update(correct=not rows or refuses(list(rows[0])))
                else:
                    verdict.update(correct=bool(rows) and any(matches(k, list(rows[0])) for k in keys))
                verdict["firstRow"] = [str(v) for v in rows[0]] if rows else None
            result["baseline"] = verdict
        cases.append(result)

    def count(f) -> int:
        return sum(1 for c in cases if f(c))

    by_set: dict[str, dict] = {}
    for c in cases:
        t = by_set.setdefault(c["set"], {"cases": 0, "planner": 0, "baseline": 0})
        t["cases"] += 1
        t["planner"] += c["planner"]["correct"]
        t["baseline"] += bool(c.get("baseline", {}).get("correct"))
    by_type: dict[str, dict] = {}
    for c in cases:
        t = by_type.setdefault(c["type"], {"cases": 0, "planner": 0, "baseline": 0})
        t["cases"] += 1
        t["planner"] += c["planner"]["correct"]
        t["baseline"] += bool(c.get("baseline", {}).get("correct"))
    planner_neurons = [c["planner"]["neurons"] for c in cases if c["planner"].get("neurons")]
    baseline_neurons = [c["baseline"]["neurons"] for c in cases if c.get("baseline", {}).get("neurons")]
    summary = {
        "cases": len(cases),
        "planner": count(lambda c: c["planner"]["correct"]),
        "baseline": count(lambda c: c.get("baseline", {}).get("correct")) if any("baseline" in c for c in cases) else None,
        "baselineSqlErrors": count(lambda c: bool(c.get("baseline", {}).get("error"))),
        "referenceConsistent": count(lambda c: c.get("reference", {}).get("consistent")),
        "referenceChecked": count(lambda c: "reference" in c),
        "avgNeuronsPlanner": round(sum(planner_neurons) / len(planner_neurons), 1) if planner_neurons else None,
        "avgNeuronsBaseline": round(sum(baseline_neurons) / len(baseline_neurons), 1) if baseline_neurons else None,
        "bySet": by_set,
        "byType": by_type,
    }
    results = {
        "ranAt": run["ranAt"],
        "model": run["model"],
        "promptVersion": run["promptVersion"],
        "sqlPromptVersion": run["sqlPromptVersion"],
        "dataLatest": run["dataLatest"],
        "dataLatestDay": run["dataLatestDay"],
        "subset": run["subset"],
        "run": run_path.name,
        "summary": summary,
        "cases": cases,
    }
    if out:
        with open(out, "w", encoding="utf-8", newline="") as f:
            f.write(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
    return results


def main(argv: list[str] | None = None) -> int:
    import argparse
    import sys

    from .cli import CACHE, OUT, ROOT

    parser = argparse.ArgumentParser(prog="shelf-evals", description="Score an eval run on DuckDB.")
    parser.add_argument("run", help="a run file from scripts/evals.ts (evals/runs/*.json)")
    parser.add_argument("--write", action="store_true", help="save evals/results.json (full runs only)")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    months = json.loads((OUT / "catalog.json").read_text(encoding="utf-8"))["months"]
    db = CACHE / f"survey-{months[0]}-{months[-1]}.duckdb"
    if not db.exists():
        print(f"building {db.name} from the cached Parquet files (once)...")
    build_database(CACHE, db, months)
    run_path = Path(args.run)
    results = score(run_path, db, None)
    if args.write:
        if results["subset"]:
            print("not saved: this run covers only some questions", file=sys.stderr)
        else:
            out = ROOT / "evals" / "results.json"
            with open(out, "w", encoding="utf-8", newline="") as f:
                f.write(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
            # What the page shows: the summary and the plan's misses, without every query.
            page = {k: results[k] for k in ("ranAt", "model", "promptVersion", "sqlPromptVersion", "summary")}
            page["misses"] = [
                {
                    "question": c["question"],
                    "set": c["set"],
                    "headline": c["planner"]["headline"],
                    "error": c["planner"].get("error") or " ".join(c["planner"].get("errors") or []) or None,
                }
                for c in results["cases"]
                if not c["planner"]["correct"]
            ]
            with open(ROOT / "evals" / "summary.json", "w", encoding="utf-8", newline="") as f:
                f.write(json.dumps(page, ensure_ascii=False, indent=2) + "\n")
            print(f"saved {out} and evals/summary.json")
    s = results["summary"]
    for c in results["cases"]:
        b = c.get("baseline", {})
        r = c.get("reference", {})
        print(
            f"{'right' if c['planner']['correct'] else 'WRONG':5}  "
            f"{'right' if b.get('correct') else ('-' if not b else 'WRONG'):5}  "
            f"{'ok' if r.get('consistent', True) else 'MISMATCH':8}  {c['id']}"
            + (f"   [{b.get('error')}]" if b.get("error") else "")
        )
    print(
        f"\nplanner {s['planner']}/{s['cases']}, SQL baseline {s['baseline']}/{s['cases']} "
        f"({s['baselineSqlErrors']} SQL errors), reference SQL agrees {s['referenceConsistent']}/{s['referenceChecked']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
