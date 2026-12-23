<h1 align="center"><img src=".github/wordmark.png" alt="The Long Tail Times" width="640"></h1>

A daily newspaper front page built from the names of the Solana tokens launched in one UTC day.
Tens of thousands of tokens launch on Solana every day, and their names follow that day's news
and memes. Each edition groups the names into stories, and each headline counts the tokens named
for one theme, linked to the tokens themselves.

It is written for whoever writes the daily recap of Solana: a newsletter, an X thread, a podcast
segment. Each story gives a count to quote, a citation to copy, every token behind the count as
a table and as CSV, and the news headlines posted about its theme with the time between them and
the tokens. The next day's follow-up lists, for every story, the tokens that still have a pool
holding more than $5,000. Editions are also in an Atom feed (`/feed.xml`).

**The paper has stopped publishing.** It ran for the hackathon and put out 21 editions; No. 21,
23 December 2026, was the last. All of them stay online. The collector and publisher Workers have
been deleted and Collect is closed. The sections below describe the paper as it ran.

Archive: https://longtailtimes.inceptyon.io

Data by Coingecko API. Built for the Long Tail hackathon (CoinGecko API x Superteam), Analytics,
Data & Media track.

## Screenshots

No. 9, covering 10 December 2026. The front page: the day's count, the lead story, and the dial,
which draws every story's tokens at their launch times around the UTC day.

![The front page of No. 9](.github/screenshots/front.png)

A story page: when its tokens launched, the citation to copy, and every token as CSV.

![The STARSHIP story page](.github/screenshots/story.png)

The same story's clues and news: the page a web search found, the posts on X its tokens link to,
and CoinGecko's news headline with the time between it and the first token.

![Clues and news for the STARSHIP story](.github/screenshots/clues.png)

Verify this edition: the browser hashes the edition and checks the Solana memo's signature.

![Verify this edition, showing Match.](.github/screenshots/verify.png)

## How it works

Three Cloudflare Workers share one D1 database:

- **Collector** (`src/collector/`): reads CoinGecko's Solana new-pools feed every 30 minutes and
  stores each new base token once, with the time its first pool was created. The feed is sorted
  by creation time, but some pools are listed minutes late, so each poll reads back to 15 minutes
  before the previous one began. It also saves
  CoinGecko's news feed at :15 and :45.
- **Publisher** (`src/publisher/`): runs every 10 minutes. Once a UTC day is complete, it checks
  `is_nsfw` for every token that could be shown, chooses news headlines, checks each story's
  first token images and copies the ones that pass, looks up the pools of every token in the
  edition before for the follow-up, builds the edition,
  validates it, stores the edition JSON in R2 and its index row in D1, writes the edition's
  SHA-256 to Solana, and posts the edition's first headline, share card and link to X as
  [@LongTailTimes](https://x.com/LongTailTimes). The first edition, No. 1, covers 2 Dec 2026.
- **Site** (`src/site/`, Hono): renders the front page, story pages (each with a citation and
  its tokens as CSV), follow-up pages, archive, method, corrections and an Atom feed from stored
  editions only, and a search that counts, for any word, the tokens
  that used it in their name on each published day (counts saved at publish). No page calls an
  API while a reader waits.

The builder (`src/builder/`) lowercases each name and strips accents, punctuation, emoji, and
the words coin, token and official. Names that then match exactly, or differ by one typing
slip, form a story; a story needs at least 5 tokens. A blocklist of slurs, sexual terms,
violence and death runs before anything is shown.

Headlines follow a fixed template and state counts, themes and times only: "N tokens named for
THEME launched, half within WINDOW." Before an edition is published, the validator rebuilds it
from a fresh database read, compares every field, and recounts every visible number with its
own SQL. An edition that fails is not published. Published editions never change; mistakes go on
the corrections page.

## How the CoinGecko API is used

| Endpoint | Use |
| --- | --- |
| `/onchain/networks/solana/new_pools` | The census of launches: polled every 30 minutes, about 4,000 calls a day |
| `/news` | Headlines shown beside a story, saved every 30 minutes, about 200 calls a day |
| `/onchain/networks/solana/tokens/{address}/info` | The `is_nsfw` flag, checked for every name and symbol before it is shown, about 750 calls a day; for clues, the X posts and websites a story's tokens link to |
| `/onchain/networks/solana/pools/multi/{addresses}` | The follow-up: which tokens of every story in the edition before have a pool holding more than $5,000, about 80 calls a day. Nos. 4 to 6 followed up the lead story only |
| `/search` | Clues: whether CoinGecko already lists a coin with a front-page story's most common name and symbol, about 10 calls a day |
| `/coins/{id}` | Clues: the listed coin's Solana address, so a story's own tokens are never shown as the coin they copy, a few calls a day |
| `/onchain/networks/solana/trending_pools` | Trending on Solana: the tokens of the top trending Solana pools over the covered day, saved once in the hour after it ends, each beside the tokens launched under its name. Nos. 4 to 6 used `/search/trending`, what people searched for on CoinGecko |

All of it adds up to about 5,000 calls a day, about 150,000 a month.

## How Solana is used

- **Anchoring.** Each edition's SHA-256 goes into a memo transaction signed by the paper's anchor
  wallet. Each edition page has a Verify this edition button: it downloads the edition data, hashes
  it in the browser, fetches the memo transaction from a public RPC and checks its Ed25519
  signature, so the result doesn't rely on the RPC.
- **Collect this edition** (closed on 23 December 2026). A Solana Action (`/api/actions/collect/DATE`) gives the reader's
  wallet a transaction that mints the day's front page as a Metaplex Core asset in the paper's
  collection. Only the latest edition can be collected: when the next one is published, the
  one before stops handing out mints (one handed out just before can still be sent for about
  a minute) and its collect page gives the number of copies made. Copies are numbered
  within their edition, the number is in the copy's name on Solana, and copies 1 to 25 are the
  first printing. The paper signs each mint and pays for an edition's first 25 copies, at
  most three a day from one network; after that the reader pays about 0.003 SOL (Solana's
  rent and network fee, and the Metaplex protocol's fee for making a Core asset). The paper
  never charges for a copy. A copy can be kept, sent or sold; the collection asks for 5% of a resale, paid to the
  wallet that funds the free copies.
  `/edition/DATE/collect` is the paper's own page for it, using the Wallet Standard.

## Claude

Claude (Sonnet) chooses which saved news headlines report what a story's token names refer to.
It chooses only among candidates matched from the feed, and never writes text that appears on
the page. Headlines come from the template.

Claude also looks at each front-page story's first token images, about a dozen per story in one
request. It passes only images free of sexual content, violence, hate symbols, drugs, children,
photographs of real people and offensive text, and refuses anything it is unsure of. Drawings
of public figures may pass; photographs may not. A story
shows up to eight different images that passed, in launch order, each copied as an 80-pixel PNG
named by its SHA-256 and recorded in the edition, so the anchored hash covers them.

For the clue under each front-page story, Claude searches the web for what the story's names
refer to and returns one page its search found, shown with that page's own title, host and
date. A story it finds racist or hateful, sexually explicit, sexualising a minor, or naming a
private individual is kept off the front page that day and the 7 after. Claude also judges
whether each X account the tokens link to is a public figure or organisation; only those are
named, and only when X's oEmbed endpoint gives the account as the author of the linked post.

## Running it

Node 22.19 or later (wrangler needs it, and the TypeScript runs by type stripping, which releases before 22.18 leave off),
and Python 3 for the reference builder's tests.

```sh
npm install
npm test && npm run typecheck               # TypeScript tests and types
python3 -m unittest discover -s tests       # Python reference builder tests
git config core.hooksPath .githooks         # once per clone: gitleaks runs on every commit
```

Build one edition from a SQLite copy of the database (for example, `wrangler d1 export` loaded
into `sqlite3`):

```sh
npm run edition -- --date 2026-12-03 --db launches.db --review 20
```

The builder refuses a day that is not complete (the latest poll must start after the day ends)
and exits non-zero if the validator fails. Drafts and review reports go to `out/`.

### Check an edition yourself

`data/sample-2026-12-08.db.gz` holds what the builder reads for one day, 8 Dec 2026, published
as No. 7: the day's tokens, the polls, the news, the `is_nsfw`, image and clue checks and the
follow-up's pools, as they stood when No. 7 was published (10.7 MB compressed). `tools/sample.ts`
cut it from the production database. No API key is needed.

```sh
gunzip -k data/sample-2026-12-08.db.gz
npm run edition -- --date 2026-12-08 --db data/sample-2026-12-08.db     # build and validate No. 7 again
node tools/verify.ts --date 2026-12-08 --db data/sample-2026-12-08.db   # check the published No. 7
```

The edition built from the sample (in `out/editions/`) matches the published No. 7 in every field
but `generated_at` and `validation`, the time it was built. `tools/verify.ts` downloads No. 7
from the site and checks three things: its SHA-256 equals the
hash in the editions row; the Solana memo carries that hash and was signed by the anchor wallet
(the same code as the site's Verify button); and the validator passes it, rebuilding the edition
from the sample, comparing every field and recounting the visible numbers with its own SQL.

### Run the site locally

```sh
npm run local      # then open http://localhost:8787
```

This builds No. 7 from the sample as the publisher does, validator included, stores it in a
local D1 and R2 under `out/local/` (the edition body, its editions row, and the day's story and
word counts, so search works), and starts the site Worker with `wrangler dev`. It needs no API
key or Cloudflare account. Its story images are copied from the live site, each checked against
the SHA-256 it is named by. The local edition is not anchored on Solana, so its footer says the
anchor is pending, and Collect is off. Each run starts from an empty local database.

### Deploying

Each Worker has its own config: `wrangler.collector.jsonc`, `wrangler.publisher.jsonc` and
`wrangler.site.jsonc`. Apply `migrations/` to D1, set each Worker's secrets with
`wrangler secret put`, then deploy:

| Worker | Secrets |
| --- | --- |
| Collector | `CG_API_KEY` |
| Publisher | `CG_API_KEY`, `ANTHROPIC_API_KEY`, `SOLANA_RPC`, `SOLANA_SECRET_KEY` (the anchor wallet), `X_CLIENT_ID` and `X_CLIENT_SECRET` (the X app) |
| Site | `SOLANA_RPC`, `COLLECT_SECRET_KEY` (the wallet that pays for copies) |

```sh
npm run deploy:collector
npm run deploy:publisher
npx wrangler deploy -c wrangler.site.jsonc
```

`CG_API_PLAN` is `pro` by default; `demo` uses the free demo key, which gets no news. Setting
the publisher's `DRY_RUN` to `true` makes it build and validate without writing an edition.
`tools/collect.ts` creates the payer wallet and the paper's Core collection.
`tools/x_auth.ts` signs the publisher in to X once and saves the refresh token in its KV
namespace (`X_TOKENS`); without the X secrets the publisher posts nothing.

## Layout

| Path | What |
| --- | --- |
| `src/collector/` | Collector Worker |
| `src/builder/` | Edition builder and validator, the builder of record |
| `src/publisher/` | Daily publish job Worker |
| `src/site/` | Site Worker |
| `src/collect/` | Solana transaction and Metaplex Core encoding for Collect |
| `src/news/` | News matching and the Claude choice |
| `migrations/` | D1 schema; `editions` rows are immutable by trigger |
| `builder/` | The original Python builder, kept as the reference for the Unicode tables; `blocklist.txt` lives here |
| `test/`, `tests/` | Vitest and Python unittest suites |
| `tools/` | `verify.ts` and `local.ts` (above), `sample.ts` (cuts a sample day), `collect.ts` and `x_auth.ts` (setup) |

## New work

All code in this repo was written for the hackathon, starting 1 Dec 2026.

## License

[AGPL-3.0](LICENSE).
