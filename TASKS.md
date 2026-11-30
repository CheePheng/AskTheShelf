# Ask the Shelf: tasks

Last updated: 2026-11-30.

## What to build

"Ask anything about grocery prices in Malaysia." A visitor types a question in plain English (or
Malay, or a mix), such as "How much are eggs in JB?", "Where is chicken cheapest in Shah Alam?" or
"Which vegetables got dearer this year?", and gets a short answer with real numbers, a chart and
the shops or places behind it, from the government's PriceCatcher survey.

The model never writes a number. It turns the question into a small JSON plan (question type,
items, place, shop type, time window) chosen from lists that code gives it; code checks the plan,
computes the answer from the data and writes the sentence. Evals compare this against the common
alternative, the same model writing SQL over the raw tables, on the same questions.

## User decisions

- 2026-11-27: build it; name **Ask the Shelf** (English, so overseas visitors understand it).
- Same terms as the earlier demos: free Workers AI models through the AI binding (Gemma 4 26B),
  the user's Cloudflare account on the free plan, works inside an iframe on
  https://portfolio.doctorwilddoctorwild.workers.dev and at 390 px. Ask before committing,
  deploying publicly, setting secrets or creating the GitHub repo (the user creates repos).

## Facts checked

- Data: PriceCatcher, KPDN via DOSM, CC BY 4.0. Monthly Parquet at
  `https://storage.data.gov.my/pricecatcher/pricecatcher_YYYY-MM.parquet`, plus
  `lookup_item.parquet` and `lookup_premise.parquet`. The current month's file grows daily.
- 24 months (2024-12 to 2026-11, up to 2026-11-27): 46.6 million prices, 507 items, 2,144 shops in
  the last two months. Built output: 22 MB of item files (largest 97 KB), summary 1.7 MB, shops
  288 KB, catalog about 150 KB. Generated data is not committed.
- Gemma 4 26B on Workers AI: 9,091 neurons per million input tokens, 27,273 per million output. A
  plan call measured 10 to 20 neurons (920 to 1,900 tokens in, 40 to 130 out), 1 to 7 s.
- The free 10,000 neurons a day are shared with the support desk, IncidentLens and Countercheck.
  Used on 2026-11-27 (UTC) for testing and evals: see the local meter (about 970 before the full
  eval run).
- Regional stock: rice brands differ by state (no rice item is sold in both Sabah and Sarawak);
  standard chicken isn't sold in Kota Kinabalu (the "super" grade is). Price-controlled items
  (packet cooking oil RM 2.50, coarse sugar RM 2.85) cost the same everywhere.
- Mona Sans draws its tabular zero with a dot, so the app uses proportional figures.

## Design decisions

- Static data, computed in the browser: the Worker only turns a question into a plan. Parsing the
  1.7 MB summary would not fit the free plan's 10 ms of CPU per request.
- Medians of per-shop monthly medians. Shop lists keep every price, plus a fence per item and
  month (3 interquartile ranges beyond the middle half, never narrower than 5% of the median).
  Prices outside it are "unusual" and left out of cheapest and dearest lists, with a count.
- English names for all 507 items and 38 categories, hand-written in
  `pipeline/src/shelf_pipeline/names_en.json`; the build warns about new items without one.
- Item search: keyword scoring over English and Malay names, Malay words mapped to English,
  brand names that contain food words protected (Ayam Brand), a bonus when the item's category
  matches, round-robin across the question's words. Places: states, districts, common names (KL,
  JB, Penang) and towns mapped to districts from shop addresses (Shah Alam is in Petaling).
- The prompt lists the matching items with shop counts (and per named state), the places found
  or else every district, shop types and categories. Code fixes slips with one obvious reading
  (a place under "places" for a non-"places" question) and retries once with reasons.
- Plans are cached in the meter Durable Object under a SHA-256 of prompt version, data month and
  normalised question; no question text is stored.
- Example questions are answered from recorded plans (`apps/web/src/recorded.json`).
- Evals: `evals/cases.json`, 38 dev questions and 16 held-out ones written before the prompt was
  revised. Keys: the typical price, change, top shop price, cheapest place or kind of shop (ties
  accepted), top item, total. Both approaches are scored by whether the key figure comes out; the
  baseline's SQL runs read-only on DuckDB with file access off.

## Status

1. Pipeline: fetch, build, English names, fence, per-state shop counts, pytest (23). **Done.**
2. `packages/core` and `packages/planner`, Vitest. **Done.**
3. Worker `/api/ask`, `/api/status`, `/api/sql` (recorder only), meter with plan cache. **Done.**
   Item index build cut from about 20 ms to about 6 ms (one combined pattern, memoised category
   and pack-size terms), since the free plan allows 10 ms of CPU per request.
4. Measured on live questions. **Done.**
5. Web app. **Done**: answers as shelf labels, line, bar and price-spread charts with table views,
   "How this answer was worked out" with the plan, SQL and model input, "How well it works" from
   `evals/results.json`. Examples answered from `apps/web/src/recorded.json` (recorded
   2026-11-30, prompt .4, 115 neurons). Smoke test passed at 1440 and 390 on the dev server.
6. Evals, run 2026-11-27 17:05 UTC (`evals/runs/2026-11-27T17-05.json`), prompt .4: plan 49 of
   54 (held out 14 of 16, dev 35 of 38), SQL baseline 24 of 54 (7 and 17), 11 baseline SQL
   errors; 19.0 and 26.4 neurons a question; reference answers agree with raw SQL 47 of 47.
   The first dev run (prompt .3, 34 of 38) is kept as `2026-11-27T16-51.json`. Part of the
   final run was interrupted by a Worker reload while code was being edited (no model calls were
   made for those) and rerun with `--resume`. Scoring is generous to the baseline: numbers inside
   text count, and a refusal written as a text-only SELECT counts as right.
   Known misses: "how did X's price move" read as "which items changed" (3), "which district"
   read as cheapest shops (1), standard chicken chosen for Kota Kinabalu where only "super" is
   sold (1). Any prompt change needs a new full run before its figures are published.
7. README and CI. **Done**; the first CI run failed on Biome formatting of the scorer's JSON, so
   machine-written eval results and recordings are left out of the formatter (3e42dfc).
8. **Published 2026-11-30** with the user's OK ("Publish it all"): deployed to
   https://ask-the-shelf.doctorwilddoctorwild.workers.dev (version 7a35d3c2; no secrets set, so
   `/api/sql` is closed), pushed to the public repo github.com/CheePheng/AskTheShelf (the user
   created it), added to the portfolio's AI showcase and first in the CV's Personal Projects.
   Live checks: status, headers (CSP frame-ancestors for the portfolio), a live question (flour
   in Ipoh, 16.5 neurons, 1.7 s), smoke test at 1440 and 390, loads inside the portfolio viewer.

9. Shop lists (2026-11-30, local, not deployed yet): every figure with shops behind it opens the
   list of those shops, from the files the answer already loaded, so it costs no neurons. State
   and district bars, kind-of-shop bars, price-spread bars (narrowed to that price range), the
   line chart's last two months, and a "See all N shops" button under the label. Filter, sort,
   CSV download; unusual prices marked. `listShops` in packages/core; smoke test checks that each
   list's length matches the count it was opened from (Johor bar: 175 shops, 175 listed).

## Next

- The data stops at 2026-11-27. To refresh: `npm run data -- all`, rebuild, deploy; the plan
  cache key includes the data month, and the evals were scored on the 27 November data.
- Improving the prompt (trend vs changes, "which district") needs a new full eval run before
  the page's figures change.
