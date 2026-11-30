# Ask the Shelf: data pipeline

Downloads [PriceCatcher](https://open.dosm.gov.my/data-catalogue/pricecatcher) (KPDN, published by
DOSM under CC BY 4.0) and summarises it into the files the app reads.

```sh
uv run shelf-data fetch    # the last 24 monthly Parquet files and the lookups into .cache/
uv run shelf-data build    # summaries into ../data/
uv run shelf-data all      # both
uv run pytest              # the build on a tiny hand-made PriceCatcher
uv run shelf-evals ../evals/runs/<run>.json [--write]   # score an eval run on DuckDB
```

`--months N` keeps N months (default 24) and `--latest YYYY-MM` picks the newest month (default:
the newest published). The current month's file grows every day, so `fetch` always downloads it
again, along with the lookups.

What `build` writes to `../data/`:

| File | What |
| --- | --- |
| `catalog.json` | Items (English and Malay names, pack size, category, shops per state), states, districts, shop types, months |
| `items/<code>.json` | One item: monthly medians for the country, each state, district and kind of shop; shop prices for the last two months, with each month's fence |
| `summary.json` | Every item's monthly medians by state, for "what changed" questions |
| `premises.json` | The shops in the last two months: name, address, type, state, district |

Every figure is a median of each shop's monthly median price, with the number of shops it comes
from. The fence for unusual prices is Q1 − 3 × spread to Q3 + 3 × spread, where the spread is the
interquartile range but never less than 5% of the median.
