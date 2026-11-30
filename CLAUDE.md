# CLAUDE.md

Guidance for Claude Code sessions working on Ask the Shelf.

## Start here

1. Read `TASKS.md`: the plan, the user's decisions, the status and the next step.
2. Keep it up to date as you work, separating what is verified from what isn't.

## What this project is

Ask the Shelf answers plain-language questions about grocery prices in Malaysia ("How much are
eggs in JB?", "Which state has the cheapest chicken?") from PriceCatcher, the government's price
survey. A model (Gemma 4 26B on Workers AI) turns the question into a small JSON plan, choosing
from lists that code gives it; code checks the plan and works out the answer from static files.
The model never sees or writes a price.

## Hard rules

- No hardcoded or fabricated answers, eval numbers, benchmarks or test results. If something has
  not been run, say so. Example answers shown on the page are real recorded model plans.
- Every number on the page comes from the data through `packages/core`; the model's text is
  never shown to visitors, only its plan.
- Eval questions never appear in the prompt. Held-out cases (`"set": "holdout"`) are never used to
  tune it; report both sets.
- Questions and visitor addresses are not stored. Plans are cached under a hash of the question.
- No secrets in the repo. Keys live in `.dev.vars` (gitignored) or Worker secrets.
- Docs present Ask the Shelf as an independent open-source tool; keep personal context out.
- Ask the user before: creating paid resources, deploying publicly, setting secrets, creating or
  pushing a GitHub repo, committing, or adding a model provider.
- Credit the data on every page: PriceCatcher by KPDN, published by DOSM, CC BY 4.0.

## Environment (Windows dev machine)

- Node 26, npm 11 workspaces, TypeScript 7, Biome (`./node_modules/.bin/biome`), Vitest 5.
  Run Vitest from PowerShell or with `./node_modules/.bin/vitest`.
- Python 3.14 and uv for `pipeline/` (DuckDB). Run Python with `-I` when it reads downloaded data.
- wrangler is logged in to the user's Cloudflare account (free plan). Run it with
  `WRANGLER_SEND_METRICS=false`.
- The dev server here uses port 5181; leave other ports alone.

## Commands

- `npm run data -- all`: download PriceCatcher (about 1.2 GB of Parquet, cached in
  `pipeline/.cache/`) and build `data/` (about 24 MB). `-- build` rebuilds from the cache.
- `npm run check`: Biome, type checks, unit tests. `cd pipeline && uv run pytest` for Python.
- `cd apps/web && SHELF_REMOTE_AI=1 npx vite --port 5181`: the app with the real model (spends
  neurons; `.dev.vars` sets `RECORDER_KEY` and a local `DAILY_NEURON_CAP`).
- `npx tsx scripts/evals.ts --base http://localhost:5181 [--set dev|holdout] [--only id]
  [--no-baseline] [--no-model]`, then `cd pipeline && uv run shelf-evals ../evals/runs/<run>.json
  --write` to score on DuckDB and save `evals/results.json` (full runs only).
- `npx tsx scripts/record.ts --base http://localhost:5181`: record the example questions' plans
  into `apps/web/src/recorded.json`.

## Budget (Workers AI)

The account's free allowance is 10,000 neurons a day (reset 00:00 UTC, 08:00 Malaysia time),
shared with the support desk, IncidentLens and Countercheck. Ask the Shelf's own cap is 1,000 a
day, 10 new questions per visitor. A question costs 10 to 20 neurons; a full eval run with the SQL
baseline about 2,300. Check what is left before runs, and use `--only` subsets while iterating.
