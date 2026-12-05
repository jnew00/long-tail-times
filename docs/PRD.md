# PRD: The Long Tail Times

Updated 3 Dec 2026 · Jason

## Summary

The Long Tail Times is a daily newspaper front page generated from the names of the tokens that launched on Solana in the previous 24 hours. It is the entry for the Analytics, Data & Media track of the Long Tail hackathon, due 15 Dec 2026 at 23:59 UTC, with a target submission of 14 Dec. The repo and working directory are named long-tail-times.

**The idea.** Tens of thousands of tokens launch on Solana every day, and their names follow the news, the memes and the arguments of that day within minutes. Nobody reads them as a record. This turns them into one: each headline is a count of tokens on a theme, linked to the tokens themselves.

**Who it is for.**

- **Primary: people who write about crypto.** Newsletter authors and reporters get a sourced daily answer to "what did the internet mint yesterday?"
- **Secondary: crypto Twitter and curious outsiders.** A front page is something to screenshot and share.
- **Not for traders.** There are no prices, charts or buy links on the front page, by design.

**How it answers the judging criteria.**

| Criterion | How this entry answers it |
| --- | --- |
| Usefulness | A daily habit with a fixed publish time, and an archive a writer can cite |
| CoinGecko data at work | The new-pools feed with token names, symbols and images; token info for descriptions and the NSFW flag; pool data for the follow-up box |
| Execution | It publishes itself every day. By submission the archive holds ten or more real editions |
| Solana integration | Solana token launches are the subject. Each edition's hash is written to Solana, so a past edition cannot be quietly changed |
| Design and demo | A newspaper layout and a 45-second video edition from your existing pipeline |
| Track lens: original, accurate, shareable | Every headline is a count that links to its tokens. The FAQ asks for the tool that makes the output, and this is that tool |

**Done means:** the collector has run without a gap since 3 Dec, an edition has been published every day since the first, and every number on any front page can be traced to a query.

## Scope

P0 is what gets submitted. The collector is the one piece that cannot start late, because the archive only reaches back to the day it begins.

| ID | Requirement | Priority | Acceptance check | Status at 5 Dec |
| --- | --- | --- | --- | --- |
| R1 | Collector: polls Solana new pools, stores each new base token once (mint, name, symbol, image URL, pool creation time, DEX). Backfills the previous 48 hours on first run | P0 | Runs unattended for 24 hours with no gap longer than 10 minutes and no duplicate mints | **Done.** Cloudflare Worker writing to D1 since 4 Dec. Checked 5 Dec 03:48 UTC: 730 polls since the move, largest gap 121 s; 155,911 tokens, no duplicate mints |
| R2 | Normalise and filter names: lowercase, strip punctuation and emoji, apply a blocklist, and check `is_nsfw` for any token that will be shown | P0 | No published token fails the blocklist or carries the flag | **Done.** Blocklist in the builder; `is_nsfw` checked by the publish job for every name that could be shown (`nsfw_checks`) |
| R3 | Story builder: group names into stories, minimum five tokens per story, ranked by token count | P0 | On two days of data, a human agrees with at least 8 of the top 10 groupings | **Done**, with exact, near-match and theme merging. The 8-of-10 human check is not recorded here |
| R4 | Headline writer: a fixed template, optionally restyled by a model, with a validator that the number in the headline equals the count in the database | P0 | Validator blocks a deliberately wrong headline | **Done**, template only; no model restyle. Tests block a wrong headline |
| R5 | Front page: masthead, date, lead story, five to eight further stories, a numbers box and a follow-up box | P0 | Renders from stored data alone, with no live API call | **Built and deployed 5 Dec; first printed in No. 4.** The follow-up box counts tokens with a pool above $5,000 (migration 0008) |
| R6 | Story page: every token in the story as text, with name, symbol, launch time and links out | P0 | Count on the page equals the headline count | **Done** |
| R7 | Archive with a permanent link per edition | P0 | All past editions load | **Done.** Editions No. 1 to 3 load |
| R8 | Daily publish job at a fixed time. Editions are immutable, and each edition's SHA-256 hash is written to Solana in a memo transaction linked from the footer | P0 | Hash recomputed from the stored edition matches the onchain memo | **Done.** Publishes at 00:10 UTC. Checked 5 Dec: the hashes of No. 1 to 3 recompute to the stored values, and the No. 3 memo read from Solana carries the same hash. No. 1 and 2 were backfilled on 4 Dec |
| R9 | Method and corrections page, and "Data by Coingecko API" on every page | P0 | Visible on front page, story page and archive | **Done** |
| R10 | Video edition: a 45-second narrated short of each front page | P1 | One video per edition for the last five days before submission | Not started |
| R11 | Mint lag: for the top three stories, the time between the first related news item and the first token | P1 | Labelled experimental, with both timestamps shown | **Done in another form.** Every story with chosen news shows each headline's posting time and the time to the first token. Not limited to the top three and not labelled experimental |
| R12 | Share card: the front page as one image | P1 | Renders for any edition URL | **Built 5 Dec.** `/edition/DATE/card.png`, 1200 x 630: masthead, edition, the day's count, the lead headline, the next stories in their dial colours, the dial, and the attribution. Rendered in the site Worker with resvg's WebAssembly build from the edition alone, cached for a day, and set as `og:image` on edition and story pages. Fonts are the site's own, converted to TTF by `tools/card_fonts.py` |
| R13 | Collect this edition: a Blink that mints a low-cost collectible of the day's front page | P1 | Mint works on mainnet from a test wallet | Built 5 Dec. Metaplex Core asset in collection `9xr5rCpDnnnGPx6fiDBRFtN4bs18nb5SRHBPMmaHWasF`; the paper's wallet `AfE4sNfsVz9jRwtxHq5JobXAS8Wh3tsnDbbxHvM7dcXe` pays fees and rent (about 0.0031 SOL a copy) for the first 25 copies each day; after that, or past 3 free copies from one IP address, the reader pays. The footer link opens the paper's own collect page (`/edition/DATE/collect`), where the reader's wallet, found through the Wallet Standard, signs and sends the action's transaction; dial.to, Dialect's Blink client it first pointed to, was paused by its owner on 5 Dec. Test mint `2BkomvYWuH3k3Ju3AQxwWeoqmD35crwZc84u6aKwaeQAm8LPXEFhBRUp5RnP8KiGBtcVpBmiWbHU4XcvovZ9triX` |
| R14 | Searched versus minted: CoinGecko trending searches beside the day's top minted themes | P1 | Every coin's launch count equals an SQL recount | **Built 5 Dec; first printed in No. 4.** The publish job saves `/search/trending` (coins and categories, no prices) once per covered day, in the hour after the day ends, in a new `trending` table (migration 0009, rows fixed by trigger); a failed call holds the edition for the next run while that hour lasts. Schema 6 adds `searched`: the top 10 coins and 5 categories less blocked names and death words, each coin with the day's kept tokens named for its name or symbol and the front-page story listing that name. The validator checks the rows, the time taken and each count in SQL. Shown on the front page as "Searched and launched" |
| R15 | Archive search: how many tokens used a given word, by day | P2 | | Not started |
| R16 | Token logos, behind an image safety filter | P2 | | Not started |
| R17 | Email edition and RSS | P2 | | Not started |
| R18 | Day-over-day comparison: each story shows its theme's count on the previous day and a "day N" label when the theme has been a story on consecutive days. A theme that has been a story four days running moves to a "regulars" strip. Ranking stays by token count (R3). Themes are matched across days by normalised name, not display name | P1 | The validator recomputes every earlier-day count from the database | **Built and deployed 5 Dec; first printed in No. 4.** Story counts are saved at publish (migration 0007). The regulars strip shows the 6 largest |
| R19 | Headline window as a burst: WINDOW becomes the shortest span that holds half of the story's tokens, in place of first launch to last. The template wording changes to match, for example "N tokens named for THEME launched, half within WINDOW." On editions No. 1 to 3 this span runs from 26 minutes to 10 hours 46 minutes, where most current windows read about 23 hours | P1 | The validator recomputes the span from the story's launch times | **Built and deployed 5 Dec; first printed in No. 4.** Template: "N tokens named for THEME launched, half within WINDOW." |
| R20 | Name context: each front-page story shows its most common name variants and the count in its busiest hour | P1 | Figures equal those on the story page | **Built 5 Dec; first printed in No. 4.** Up to 3 names; a name with a death word is never among them (the story page still lists it). The validator re-counts each story's busiest hour in SQL (schema 5). No. 1 to 3 show their first three names and an hour counted from their tokens. The regulars strip has no context line |
| R21 | Verify button: the page hashes the edition data in the browser and shows whether it equals the hash in the Solana memo | P1 | An altered copy of the edition data shows a mismatch | **Built 5 Dec.** In the footer of every anchored edition page: "Verify this edition" hashes the served JSON, "Check a copy" hashes a file the reader picks. The raw transaction is read from publicnode, or Tatum's public gateway for transactions older than publicnode keeps (about 31 hours); api.mainnet-beta refuses browsers. The browser checks the anchor wallet's Ed25519 signature itself and reads the memo from the signed bytes, so the RPC is trusted only to say the transaction landed. The memo must name the edition and carry the hash, and no other memo from the wallet may name the edition with another hash. Checked in a browser against No. 3's real memo: match, and an altered copy shows a mismatch |
| R22 | Dial keyed to the story list: a colour chip on each story row, dial labels visible at load, an hour sparkline per story, and the same link by tap on phones | P1 | Each story can be matched to its spray without hovering | **Built 5 Dec.** Each row starts with a 3px segment in its spray's colour; beside its busiest hour, a small dial in that colour whose needle points where the spray points (so the grey sprays of stories 6 to 9 match by direction) and a 24-hour sparkline. Dial labels no longer fade in. A whole row is one link, so a tap anywhere opens the story |
| R23 | Inner pages: the archive as a grid of each day's dial, the story page opening on its timeline, and previous and next edition links | P1 | Any edition is reachable from any other in one step per day | **Built 5 Dec.** The archive shows each edition's dial (`/edition/DATE/dial.svg`, sprays and rim without labels, cached for a day). Edition and story pages link the editions either side from the dateline. A story page puts its timeline straight under the headline |

**Build order from 5 Dec.** Remaining work, ordered by how much each item improves the concept:

1. R5, the follow-up box. Done 5 Dec.
2. R18, the day-over-day comparison. Done 5 Dec.
3. R19, the burst window in the headline. Done 5 Dec.
4. R20, name context on the front page. Done 5 Dec.
5. R14, searched versus minted. Done 5 Dec.
6. R21, the verify button. Done 5 Dec.
7. R12, the share card. It ranks low for concept but first for reach. Done 5 Dec.
8. R22, the dial keyed to the story list. Done 5 Dec.
9. R23, inner pages. Done 5 Dec.
10. R10, the video edition.
11. The submission checklist: README with a sample dataset, public repo, screenshots, demo video.

R13, the collectible Blink, was built 5 Dec, ahead of R10 at Jason's request.

**Out of scope:**

- Prices, charts, buy links or anything that reads as a trading signal.
- Claims about why a theme appeared. The paper reports counts.
- User accounts or comments.
- Chains other than Solana.
- The quiz game on the same dataset. If built, it is a separate Consumer entry with its own PRD.

## The edition

An edition covers one UTC day and never changes after it is published. It has three surfaces: the front page, a page per story, and the video.

### Front page, top to bottom

1. **Masthead.** The Long Tail Times, the edition date, the edition number, and the line "What the internet minted yesterday".
2. **Lead story.** The theme with the most tokens. Headline, a two-sentence summary made only of counts and times, and the first and latest token on the theme.
3. **Further stories.** Five to eight smaller stories in two or three columns, each a headline, a count and a link.
4. **Numbers box.** New tokens seen that day, number of stories, share of tokens that fell into any story, the single most-copied name, and the busiest launch hour.
5. **Follow-up box.** Yesterday's lead story a day later: how many of its tokens have a pool with more than $5,000 in reserves. The line was $1,000 until the first real check on 5 Dec: an untraded launchpad pool already reports about $1,000 to $3,000, so 2,990 of Quantum's 3,960 tokens cleared $1,000 and 70 cleared $5,000.
6. **Footer.** Method link, corrections link, the Solana transaction that anchors this edition, and "Data by Coingecko API".

### Headline rules

- Template: "N tokens named for THEME launched, half within WINDOW." WINDOW is the shortest span holding half of the story's tokens (R19). Editions No. 1 to 3 used "launched in WINDOW", first launch to last. The model may restyle the sentence but may not change N, add a cause or add a quote.
- Tone: a deadpan broadsheet. The humour comes from treating token names as serious news, not from jokes in the copy.
- A story about a real public figure says only that tokens were named after them.

### Story page

- The headline and count.
- A timeline of launches by the minute, so the burst is visible.
- Every token in the story as a text row: name, symbol, launch time, DEX, and links to its explorer and GeckoTerminal pages.

### Archive

- A list of editions by date, each showing its lead headline.
- Each edition has a permanent URL of the form `/edition/2026-12-04`.

### Video edition (P1)

1. Masthead and date, three seconds.
2. Lead headline with the count animating up.
3. The launch timeline for the lead story drawing itself.
4. Three further headlines in quick succession.
5. The follow-up number, then the site address.

The video uses your existing Claude, Manim, ElevenLabs and ffmpeg pipeline. The README must say that the pipeline predates the hackathon and list what was built new for it.

## Data and method

The whole paper is built from one feed: Solana's new pools, with the base token's name attached. Base URL `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`.

| Purpose | Endpoint | Notes |
| --- | --- | --- |
| Collect launches | [`/onchain/networks/solana/new_pools?include=base_token,dex&page=N`](https://docs.coingecko.com/reference/latest-pools-network) | 20 pools per page, covering the past 48 hours. Paging past page 10 needs the Analyst plan, which the hackathon key has. Included base tokens carry `name`, `symbol`, `address`, `image_url` |
| Alternative and backfill | [`/onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc&include=base_token`](https://docs.coingecko.com/reference/pools-megafilter) | 20 per page, with `pool_created_hour_min` and `pool_created_hour_max` to window by age |
| Details for shown tokens | [`/onchain/networks/solana/tokens/{address}/info`](https://docs.coingecko.com/reference/token-info-contract-address) | `description`, `is_nsfw`, `launchpad_details`, `developer_address`. Called only for tokens that appear in an edition |
| Follow-up box | Pool data for yesterday's lead-story pools | `reserve_in_usd` a day later. Batch with the multi-pool endpoint, 50 addresses per call, confirmed by the probe |
| Searched versus minted (P1) | `/search/trending` | Trending coins and categories over 24 hours |
| Mint lag (P1) | `/news`, plus a general news source such as GDELT | Earliest article time per theme |

### Pipeline

1. **Collect.** Poll every 90 seconds. Read pages until a full page holds nothing new. Save each pool and its base token.
2. **Count the right thing.** The unit is a distinct base-token mint, dated by its first pool's `pool_created_at`. The paper says "launched", meaning first pooled, and the method page explains the difference from minted.
3. **Normalise.** Lowercase, strip punctuation, emoji and filler words such as "coin", "token" and "official".
4. **Filter.** Drop names on the blocklist. Before publishing, fetch token info for every token that will be displayed and drop any with `is_nsfw` true.
5. **Group.** First merge exact and near-exact names, since most stories are copies of one name. Then cluster the remaining names by embedding similarity to catch themes. Keep groups of five or more tokens.
6. **Rank.** By token count. Break ties by how tightly the launches cluster in time.
7. **Write.** Fill the headline template. A model may restyle it. The validator rejects any headline whose number differs from the stored count, or that contains a quotation.
8. **Follow up.** Re-query yesterday's lead-story pools and count the tokens with a pool above $5,000 in reserves.
9. **Publish.** Render, hash, write the hash to Solana, archive.

### Mint lag (P1)

- The collector Worker saves CoinGecko's `/news` feed every 30 minutes (the feed itself keeps only its latest 400 headlines, about 8 hours). Saving started 4 Dec 2026; earlier editions have no news.
- For each top story, search the saved headlines for the theme's key term over the previous 72 hours and take the earliest timestamp.
- Lag is the first token's launch time minus that timestamp. Show both times and the sources.
- If no news item is found, say "no earlier news found". Do not guess.

### Call budget

Collection cannot go below about 2,500 calls a day: the feed gives 20 pools a page and a day has about 50,000. Polling every 5 minutes (from 5 Dec) adds about one page a poll to find where the last poll stopped, so collection is about 3,000 calls a day. `is_nsfw` adds about 750 a day (one call per name and symbol that could be shown; there is no batch call) and the news feed about 200. That is about 4,000 a day, or 120,000 of the key's 500,000 monthly calls. Polling every 2 minutes, until 5 Dec, cost about 800 more a day.

## Architecture, stack and Solana integration

Default stack: Python for the collector and the daily builder, Next.js for the site, and SQLite to start, with Postgres on Neon once the site needs hosting. Python keeps the data path next to your Manim pipeline and the clustering libraries. Swap any of it if your agents are faster elsewhere.

**Components:**

- **Collector.** A small always-on Python worker. It needs to run 24 hours a day, so host it on your homelab or a small VM, not on a laptop. It is already written: collector.py in the repo root, storing to a local SQLite file named launches.db and logging every poll.
- **Builder.** A daily job that normalises, filters, groups, ranks, writes headlines, runs the validator and stores the finished edition as JSON.
- **Publisher.** Hashes the edition JSON, sends the memo transaction, and stores the signature with the edition.
- **Site.** Next.js pages rendered from stored editions only. No page calls CoinGecko at request time, so the site stays up if the API or the key does not.
- **Video job (P1).** Takes an edition's JSON and produces the short through your existing pipeline.

**Tables:**

| Table | Key fields |
| --- | --- |
| `launches` | mint, name, symbol, normalised name, image URL, first pool address, pool creation time, DEX, collected at |
| `polls` | timestamp, pages read, new pools found, errors |
| `editions` | date, edition number, JSON body, SHA-256 hash, Solana signature, published at |
| `stories` | edition, rank, theme, token count, headline, first and last launch time |
| `story_tokens` | story, mint |
| `corrections` | edition, what was wrong, when it was noted |

**As built:** the collector's SQLite file has three tables. `tokens` is the launches table above, with one row per mint and its first pool. `pools` has one row per pool. `polls` logs each run.

**Solana integration:**

- **Subject matter.** Every story is made of Solana token launches read from onchain pool data.
- **Anchor (P0).** One memo transaction per edition carrying the edition's hash, sent from a dedicated wallet holding a small amount of SOL. Anyone can recompute the hash from the published JSON and compare.
- **Collectible (P1).** A Blink that mints a low-cost collectible of the front page to the reader's wallet.

**Secrets and rules:**

- The CoinGecko key, the model key and the anchoring wallet's key live only in environment variables. The CoinGecko key is CG_API_KEY, loaded from 1Password at the start of a session. Commit `.env.example`, never `.env`. A leaked key disqualifies the entry.
- The site, collector, builder and publisher are new work from 1 Dec. Only the video pipeline predates the hackathon, and the README says so.

## Milestones and submission checklist

Target submission is 14 Dec 2026. The hard deadline is 15 Dec 2026 at 23:59 UTC, which is 6:59 PM ET. Dates assume this runs alongside Last Venue Standing, with agents doing most of the build.

1. **Thu 3 Dec. Done.** The probes ran and passed. Start the collector with its 48-hour backfill if it is not already running. This is the only step that cannot slip.
2. **Fri 4 Dec. Done.** Normalise, filter and group on the first two days of data. Read the top 20 stories by eye and tune.
3. **Sat 5 to Sun 6 Dec. Done on 4 Dec.** Front page, story page and archive. Publish the first real edition by Sunday.
4. **Mon 7 Dec.** Daily publish job, the Solana anchor and the follow-up box. All done; the follow-up box was deployed on 5 Dec.
5. **Tue 8 to Wed 9 Dec.** Connect the video pipeline. Post the first shorts and tag the sponsor.
6. **Thu 10 Dec.** Mint lag for the top three stories, or cut it.
7. **Fri 11 Dec.** Accuracy and editorial day. Re-read every published edition against the rules and log corrections.
8. **Sat 12 Dec.** README, screenshots, method page, then freeze features.
9. **Sun 13 Dec.** Record the demo video.
10. **Mon 14 Dec.** Submit on Superteam Earn.

**Submission checklist:**

- [x] Live site link that works without login
- [ ] Public GitHub repo, with no key in the history
- [ ] Demo video of 3 minutes or less
- [ ] README with setup steps a judge can follow, including how to build one edition from a sample dataset without waiting a day
- [x] `.env.example`
- [ ] README section "How Coingecko API is used"
- [ ] README section "How Solana is used"
- [ ] 2 to 4 screenshots
- [x] "Data by Coingecko API" on every page
- [ ] Statement of what is new since 1 Dec and what the video pipeline reuses
- [ ] Entered in the Analytics, Data & Media track only

## Risks, editorial rules, probes and demo script

Two things can sink this: the feed not covering enough launches, and a published headline that is offensive or false. The probes address the first and the editorial rules the second.

### Probe results, 3 Dec: go

The feed covers what the paper needs. These figures come from the run at 19:48 UTC. The summary is in `docs/probe_results.json`.

- **Coverage.** Launchpad tokens are in the feed. Pump.fun bonding-curve pools were the majority on every page sampled, 19 of 20 on page 1.
- **Volume.** About 2,100 new Solana pools an hour, so roughly 50,000 a day.
- **Depth.** The feed paged back at least 2,000 pages without an error, which reached 23:56 UTC on 2 Dec, about 20 hours.
- **Names.** Every included base token carried a name, and most carried an image URL, so collection needs no per-token call.
- **Batching.** The multi-token and multi-pool endpoints accept 50 addresses per call and reject 60.
- **Token info.** `is_nsfw`, `launchpad_details` and `developer_address` are present. Descriptions are sometimes empty.
- **Second route.** The pools megafilter sorted newest first also pages past 500.
- **Extras.** `/onchain/tokens/info_recently_updated` returns 100 rows with a `metadata_updated_at` time and the description, and `/news` returns `posted_at` and related coin IDs.

**What this changes:**

- **The blocklist matters more than the flag.** A 12-name sample included profanity and a violent phrase, and the three tokens checked all had `is_nsfw` false. Do not rely on the flag alone.
- **Copies show up immediately.** The same name appeared twice within 20 consecutive pools, so exact-match merging will carry most stories.
- **Budget holds.** Polling costs about 2,500 calls a day, plus about 5,000 once for the 48-hour backfill.
- **The collector exists.** `collector.py` is now in the repo root; it first lived in Downloads under `long-tail`. It uses a local SQLite file so it can start today; load that into Postgres when the builder is written.

### Probes, run on 3 Dec

1. **Coverage.** Page through Solana new pools as far as the API allows. Record how many pools 48 hours holds, and whether launchpad bonding-curve tokens appear or only tokens that reached a DEX pool.
2. **Names in the feed.** Confirm that `include=base_token` returns name, symbol and image for each pool, so no per-token call is needed during collection.
3. **Megafilter depth.** Check how many pages `sort=pool_created_at_desc` returns for Solana, as a second route.
4. **Batching.** Find the multi-token and multi-pool endpoints and their address limits, for the NSFW check and the follow-up box.
5. **Volume.** Estimate calls per day from one hour of polling.

**Go or no-go:** proceed if the feed yields at least a few thousand distinct new Solana tokens a day with names attached. If it shows only graduated tokens, the paper still works but covers a smaller, later slice, and the method page must say so.

### Editorial rules

- Headlines state counts, themes and times. No causes, no quotes, no predictions.
- A story may show news headlines about its theme from the saved CoinGecko `/news` feed: the outlet's own headline, linked and credited, with its posting time and the time between it and the tokens. Our own text never says the news caused the tokens and never paraphrases the article. A model may choose which saved headlines belong to a story; it writes nothing that is shown.
- A real public figure appears only as "tokens named after". Private individuals do not appear at all.
- A public figure's death may be covered: tokens named after them, with the news beside it. No stories built on violence, minors, slurs or a private individual's death. The builder drops these groups; during the first week, a human reviews the lead story before each edition publishes.
- No prices and no buy links on the front page.
- Token logos stay off until an image filter exists.
- Mistakes are logged on the corrections page. Published editions are never edited, because the hash would stop matching.

### Risks

| Risk | Mitigation |
| --- | --- |
| CoinGecko's feed is not a full census, and gives pool time, not mint time | Say "launched" and define it. Report coverage honestly on the method page |
| Grouping produces nonsense stories | Exact-match merging first, a five-token minimum, and a daily eyeball check in week one |
| The model invents a detail | Template first, validator on every headline, and no free-text summaries beyond counts |
| Funny but shallow | The follow-up box and mint lag add a finding to the joke |
| Solana use looks thin | The anchor is real and checkable; the collectible Blink adds a transaction if time allows |
| The collector dies overnight | Poll log, a gap alert, and the 48-hour window to backfill from |
| Early editions are built after the fact | Label them as backfilled; daily publishing starts with the first live edition |
| Video pipeline counts as old work | Declare it in the README and list what is new |

### Decisions for you

- [x] Publish time. Decided: 00:10 UTC.
- [x] Where the collector runs. Decided: a Cloudflare Worker writing to D1.
- [ ] Keep the name and the deadpan broadsheet tone?
- [ ] Is the collectible Blink worth a day, or is the anchor enough?
- [x] R18. Decided 5 Dec: keep ranking by count; add the previous-day count, a "day N" label and a regulars strip.
- [x] R19. Decided 5 Dec: the headline window becomes the shortest span holding half the tokens.

### Demo script, 3 minutes

1. **0:00 to 0:20.** Open on today's front page. Read the lead headline straight.
2. **0:20 to 0:50.** Click the lead story. Show the launch timeline bursting, then scroll the list of real tokens.
3. **0:50 to 1:20.** The numbers box and the follow-up box: what happened to yesterday's lead story.
4. **1:20 to 1:45.** The archive: an edition for every day since launch.
5. **1:45 to 2:10.** Play fifteen seconds of a video edition.
6. **2:10 to 2:35.** Footer: click the Solana transaction and show the hash matching.
7. **2:35 to 3:00.** How it is made: the CoinGecko feed, the pipeline, and the one-command build in the README.
