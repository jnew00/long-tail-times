# The Long Tail Times

Daily newspaper front page built from the names of Solana tokens launched in one
UTC day. Hackathon entry: Long Tail (CoinGecko API x Superteam), Analytics, Data
& Media track. Submit 14 Dec 2026; hard deadline 15 Dec 2026 23:59 UTC.

`docs/PRD.md` is the source of truth for scope, method, editorial rules,
milestones and the submission checklist. `docs/probe_results.json` holds the
3 Dec API probe summaries (about half of it is from an unrelated probe: tickers,
sell depth, wallet).

## Hard rules

- All code is new work for this hackathon. The only exception is the existing
  video pipeline (P1), and the README must say so.
- The CoinGecko key is `CG_API_KEY` in the environment, loaded from 1Password.
  Never print it, log it, write it to a file or commit it. A leaked key
  disqualifies the entry. `.env.example` is committed; `.env`, `*.db` and
  `*.db-journal` are not.
- The editorial rules are requirements, not style notes:
  - Headlines state counts, themes and times only. No causes, quotes or
    predictions. Template: "N tokens named for THEME launched, half within WINDOW."
    WINDOW is the shortest span holding half of the story's tokens. Editions No. 1
    to 3 used "launched in WINDOW", first launch to last.
  - A story may show news headlines about its theme from the saved `/news`
    feed: the outlet's own headline, linked and credited, with its posting time
    and the time between it and the tokens. Our own text never says the news
    caused the tokens, and never paraphrases the article.
  - The validator rebuilds the edition from a fresh database read and compares
    every field, then re-checks the visible numbers with independent SQL. A
    failing edition is not written. Until a model-restyle gate exists, a
    headline must equal the template exactly.
  - The blocklist runs before anything is shown. `is_nsfw` is checked for every
    displayed token before publishing.
  - No prices, price charts or buy links. No token logos in P0.
  - A real public figure appears only as "tokens named after"; private
    individuals never. A public figure's death may be covered, with the news
    beside it. No stories on violence, minors or slurs, or on a private
    individual's death.
  - Published editions are immutable; mistakes go on the corrections page.
- Every number must trace to a query on the database. Never invent data.
- "Data by Coingecko API" appears on every page.
- The collector Worker (`long-tail-times-collector`) runs unattended and writes
  to D1 `long-tail-times`: new pools every 5 minutes, the news feed at :15 and
  :45. Propose collector changes and schema changes to Jason first. Never write
  to `polls` from anything but the pools poll: the builder reads its latest
  `started_at` to decide that a day is complete.
- `collector.py` and `launches.db` are the original Mac collector and its
  database, stopped on 4 Dec 03:25 UTC after D1 matched it. They are history:
  the D1 import came from them.

## Layout

- `src/collector/`: the collector Worker (`wrangler.collector.jsonc`).
- `src/builder/`: the edition builder and validator, the builder of record. Runs
  in Node 22 by type stripping (erasable TypeScript only, `.ts` imports).
- `src/publisher/`: the daily publish job Worker (`wrangler.publisher.jsonc`), every 10
  minutes: is_nsfw checks for every name that could be shown (`nsfw_checks`), the news
  choice, build, validate, R2 body, D1 row, Solana memo. `DRY_RUN` writes no edition.
- `src/site/`: the Hono site Worker (`wrangler.site.jsonc`), rendered only from
  published editions: body JSON in R2 `long-tail-times-editions`, index row in
  D1 `editions`. It also serves Collect this edition (R13, `collect.ts`): a Solana
  Action that hands the reader's wallet a Metaplex Core mint the paper has signed
  and pays for, capped per day in D1 `collect_issues`.
- `src/collect/`: the Solana transaction and Core instruction encoding for R13;
  `tools/collect.ts` makes the payer key, the collection and test mints.
- `migrations/`: D1 schema. `editions` rows are immutable by trigger.
- `builder/`: the original Python builder, kept as the reference the Unicode
  tables are generated from (`tools/unicode_tables.py`). It has no themes.
  `blocklist.txt` lives here and both builders read it.
- `test/` (vitest) for TypeScript; `tests/` (unittest) for the Python builder.
- `out/` (gitignored): draft editions and review reports.

## Commands

```sh
npm test && npm run typecheck                               # TypeScript tests and types
python3 -m unittest discover -s tests                       # Python reference builder tests
npm run edition -- --date 2026-12-03 --db <sqlite> --review 20   # build one edition (covered UTC day)
npm run deploy:collector                                    # deploy the collector Worker
npm run deploy:publisher                                    # deploy the publish job Worker
npx wrangler deploy -c wrangler.site.jsonc                  # deploy the site
npx wrangler d1 execute long-tail-times --remote -c wrangler.collector.jsonc --command "SELECT ..."
```

The builder refuses a day that is not complete (the latest poll must start
after the day ends) and exits non-zero if the validator fails.

## P0 requirements

| ID | Requirement | Acceptance check |
| --- | --- | --- |
| R1 | Collector: polls Solana new pools, stores each new base token once; 48 h backfill on first run | 24 h unattended, no gap > 10 min, no duplicate mints |
| R2 | Normalise and filter names: lowercase, strip punctuation and emoji, blocklist, `is_nsfw` for shown tokens | No published token fails the blocklist or carries the flag |
| R3 | Story builder: group names, min five tokens per story, ranked by count | On two days of data, a human agrees with 8 of the top 10 groupings |
| R4 | Headline writer: fixed template, optional model restyle, validator that the headline number equals the DB count | Validator blocks a deliberately wrong headline |
| R5 | Front page: masthead, date, lead story, 5 to 8 further stories, numbers box, follow-up box | Renders from stored data alone, no live API call |
| R6 | Story page: every token as text with name, symbol, launch time, links out | Count on the page equals the headline count |
| R7 | Archive with a permanent link per edition | All past editions load |
| R8 | Daily publish at a fixed time; immutable editions; SHA-256 written to Solana as a memo, linked from the footer | Recomputed hash matches the onchain memo |
| R9 | Method and corrections page; "Data by Coingecko API" on every page | Visible on front page, story page and archive |
