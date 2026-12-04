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
    predictions. Template: "N tokens named for THEME launched in WINDOW."
  - The validator rebuilds the edition from a fresh database read and compares
    every field, then re-checks the visible numbers with independent SQL. A
    failing edition is not written. Until a model-restyle gate exists, a
    headline must equal the template exactly.
  - The blocklist runs before anything is shown. `is_nsfw` is checked for every
    displayed token before publishing.
  - No prices, charts or buy links. No token logos in P0.
  - A real public figure appears only as "tokens named after"; private
    individuals never. No stories on deaths, violence, minors or slurs.
  - Published editions are immutable; mistakes go on the corrections page.
- Every number must trace to a query on the database. Never invent data.
- "Data by Coingecko API" appears on every page.
- `collector.py` is running unattended and writing `launches.db`. Do not
  rewrite, stop or restart it, and do not change the database's schema or
  journal mode. Propose collector changes to Jason first.
- Keep database reads short: go through `builder/db.py`, where every read is
  one statement fetched in full and interrupted after 2 s. The DB is in
  rollback-journal mode: a reader holding a lock for more than 5 s makes the
  collector's commit fail and kills it.

## Layout

- `collector.py`: polls Solana `new_pools`, writes `launches.db` (tables
  `pools`, `tokens`, `polls`). Standard library only.
- `builder/`: `python3 -m builder` turns one UTC day into an edition JSON.
  Standard library only. `blocklist.txt` lives here.
- `tests/`: `unittest`, with a fixture extracted from the real database.
- `out/` (gitignored): draft editions and review reports.
- `site/`: Next.js, rendered from stored edition JSON only (later slice).

## Commands

```sh
python3 collector.py --status                       # what the database holds
python3 -m builder --date 2026-12-03                # build one edition (covered UTC day)
python3 -m builder --date 2026-12-03 --review 20    # also print/write the grouping review
python3 -m unittest discover -s tests -v            # tests
python3 tests/fixtures/make_fixture.py              # regenerate the fixture from launches.db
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
