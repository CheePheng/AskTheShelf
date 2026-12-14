# Ask the Shelf

Ask anything about grocery prices in Malaysia, in English or Malay, and get an answer with real
numbers from PriceCatcher, the government's survey of everyday prices in about 2,000 shops.

- "How much are eggs in JB?"
- "Where is chicken cheapest in Shah Alam?"
- "Which vegetables got dearer this year?"
- "Is chicken cheaper at the wet market or the supermarket in Ipoh?"
- "harga gula di Kuching"

**Try it: https://ask-the-shelf.doctorwilddoctorwild.workers.dev**

![Ask the Shelf answering “How much are eggs in JB?”: a typical price of RM 13.50 for 30 grade B eggs in Johor Bahru, with a price chart](docs/images/answer.jpg)

## How it works

The model never writes a number. It reads the question and writes a small plan; code does the
rest.

1. **Search.** Keyword search finds the items the question is about, in English or Malay ("telur"
   is eggs, "minyak masak" is cooking oil, Ayam Brand sardines are not chicken), and the places it
   names: the survey's 16 states and 169 districts, the names people use (KL, JB, Penang) and big
   towns mapped to the district their shops are filed under (Shah Alam is in Petaling).
2. **Plan.** Gemma 4 26B on Cloudflare Workers AI gets the question with those lists, plus how many
   shops in each named state sell each item (rice brands differ from state to state), and writes a
   JSON plan: one of ten question types, item codes from the list, a place, a shop type, a time
   window.
3. **Check.** Code checks every field against the data. Slips with one obvious reading are fixed
   and noted (a district without its state, "KL" for W.P. Kuala Lumpur); anything else goes back
   to the model with the reasons, once. Whatever is typed, the reply is a plan or nothing, so the
   endpoint is no use as a general chatbot.
4. **Answer.** The browser works out the answer from static files and writes it in plain words,
   with a chart, the shops or places behind it, and what it is based on. Each plan also compiles
   to the SQL it stands for over the raw survey tables, shown under every answer.

```
question ──> item and place search ──> Gemma 4: JSON plan ──> checks ──> answer from static data
                                       (never sees a price)              (medians, in the browser)
```

## Why a plan and not SQL

Letting a model write SQL over the raw tables is the usual way to "chat with your data". A plan
keeps the parts that must be right in code:

- **Numbers can't be made up.** The model never sees a price and never writes one.
- **The rules live in one place.** A typical price is the median of each shop's monthly median.
  Prices far outside the usual range for an item that month (more than three interquartile ranges
  beyond the middle half) count as unusual and are left out of cheapest and dearest lists, with a
  count. Thin data is flagged. A town is read as its district.
- **It's cheap.** A plan is 10 to 20 neurons, and plans are cached under a hash of the question,
  so a question asked again costs nothing.

The evals measure the difference (below).

## Evals

`evals/cases.json` holds 54 questions with hand-checked plans: 38 used while writing the prompt
and 16 held out, written before the prompt was revised and never used to tune it. An answer
counts as right when its key figure comes out right (the typical price, the change, the cheapest
shop's price, the cheapest place or kind of shop, the item that rose most, the total), for the
app and for the baseline alike: the same model, given the same lists, writing DuckDB SQL over the
raw tables. The baseline's SQL runs read-only with file access switched off.

Results of the run on 28 November 2026, Gemma 4 26B, prompt version 2026-11-28.4:

| | All 54 | Held out (16) | Dev (38) | Neurons per question |
| --- | --- | --- | --- | --- |
| A plan, then code | **49** right | 14 | 35 | 19.0 |
| The same model writing SQL | **24** right | 7 | 17 | 26.4 |

11 of the baseline's 54 queries failed to run (wrong column names, functions DuckDB doesn't have,
ambiguous references); others ran and gave the wrong figure (a case-sensitive `LIKE '%Tomato%'`
over names stored in capitals, a change in ringgit instead of percent, no outlier fence). Three
of the plan's five misses read "how did X's price move" as "which items changed". Every reference
answer also agrees with SQL over the 46.6 million raw prices (47 of 47). The full results, with
every miss, are in `evals/results.json` and on the page.

```
npx tsx scripts/evals.ts --base http://localhost:5181        # model calls through the Worker
cd pipeline && uv run shelf-evals ../evals/runs/<run>.json --write   # score on DuckDB
```

## The data

[PriceCatcher](https://open.dosm.gov.my/data-catalogue/pricecatcher), the price survey of the
Ministry of Domestic Trade and Cost of Living (KPDN), published by the Department of Statistics
Malaysia under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app uses 24 months:
46.6 million prices of 507 items.

`pipeline/` (Python and DuckDB) downloads the monthly Parquet files and builds about 24 MB of
static JSON: per item, a monthly median for the country, each state, each district and each kind
of shop; shop-by-shop prices for the last two months with each month's fence; a summary of every
item by state for "what changed" questions. English names for all 507 items are written by hand
in `pipeline/src/shelf_pipeline/names_en.json`. Generated data is not committed.

## Repository

| Path | What |
| --- | --- |
| `pipeline/` | Download and build, pytest on a hand-made fixture, the eval scorer |
| `packages/core/` | Catalog types, item and place search, plan checks, answers, plan-to-SQL |
| `packages/planner/` | The prompt, the model call with one retry, the SQL baseline's prompt |
| `apps/web/` | The page (React, Tailwind, SVG charts) and the Worker (`/api/ask`, the daily meter) |
| `evals/` | Questions, runs and scored results |
| `scripts/` | The eval runner and the recorder for the example questions |

## Running it

Node 22 or later and uv.

```
npm install
npm run data -- all        # about 1.2 GB of downloads, cached in pipeline/.cache/
npm run check              # lint, type checks, unit tests
cd pipeline && uv run pytest
cd apps/web && npx vite    # the app; questions need Workers AI (SHELF_REMOTE_AI=1)
```

The Worker runs on Cloudflare's free plan. Workers AI gives an account 10,000 neurons a day; the
app keeps to its own daily cap and a few new questions per visitor, and answers the example
questions from recorded plans.

## Privacy

Questions aren't stored, and neither are addresses: plans are cached under a hash of the question,
and the per-visitor limit uses a hash of the visitor's network with a key that changes daily.
Request logs are off.

## Licence

Code: Apache 2.0. Data: PriceCatcher by KPDN, published by DOSM, CC BY 4.0.
