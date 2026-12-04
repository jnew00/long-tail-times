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

| ID | Requirement | Priority | Acceptance check |
| --- | --- | --- | --- |
| R1 | Collector: polls Solana new pools, stores each new base token once (mint, name, symbol, image URL, pool creation time, DEX). Backfills the previous 48 hours on first run | P0 | Runs unattended for 24 hours with no gap longer than 10 minutes and no duplicate mints |
| R2 | Normalise and filter names: lowercase, strip punctuation and emoji, apply a blocklist, and check `is_nsfw` for any token that will be shown | P0 | No published token fails the blocklist or carries the flag |
| R3 | Story builder: group names into stories, minimum five tokens per story, ranked by token count | P0 | On two days of data, a human agrees with at least 8 of the top 10 groupings |
| R4 | Headline writer: a fixed template, optionally restyled by a model, with a validator that the number in the headline equals the count in the database | P0 | Validator blocks a deliberately wrong headline |
| R5 | Front page: masthead, date, lead story, five to eight further stories, a numbers box and a follow-up box | P0 | Renders from stored data alone, with no live API call |
| R6 | Story page: every token in the story as text, with name, symbol, launch time and links out | P0 | Count on the page equals the headline count |
| R7 | Archive with a permanent link per edition | P0 | All past editions load |
| R8 | Daily publish job at a fixed time. Editions are immutable, and each edition's SHA-256 hash is written to Solana in a memo transaction linked from the footer | P0 | Hash recomputed from the stored edition matches the onchain memo |
| R9 | Method and corrections page, and "Data by Coingecko API" on every page | P0 | Visible on front page, story page and archive |
| R10 | Video edition: a 45-second narrated short of each front page | P1 | One video per edition for the last five days before submission |
| R11 | Mint lag: for the top three stories, the time between the first related news item and the first token | P1 | Labelled experimental, with both timestamps shown |
| R12 | Share card: the front page as one image | P1 | Renders for any edition URL |
| R13 | Collect this edition: a Blink that mints a low-cost collectible of the day's front page | P1 | Mint works on mainnet from a test wallet |
| R14 | Searched versus minted: CoinGecko trending searches beside the day's top minted themes | P1 | |
| R15 | Archive search: how many tokens used a given word, by day | P2 | |
| R16 | Token logos, behind an image safety filter | P2 | |
| R17 | Email edition and RSS | P2 | |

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
5. **Follow-up box.** Yesterday's lead story a day later: how many of its tokens still have a pool with more than $1,000 in reserves.
6. **Footer.** Method link, corrections link, the Solana transaction that anchors this edition, and "Data by Coingecko API".

### Headline rules

- Template: "N tokens named for THEME launched in WINDOW." The model may restyle the sentence but may not change N, add a cause or add a quote.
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
8. **Follow up.** Re-query yesterday's lead-story pools and count those still above $1,000 in reserves.
9. **Publish.** Render, hash, write the hash to Solana, archive.

### Mint lag (P1)

- The collector Worker saves CoinGecko's `/news` feed every 30 minutes (the feed itself keeps only its latest 400 headlines, about 8 hours). Saving started 4 Dec 2026; earlier editions have no news.
- For each top story, search the saved headlines for the theme's key term over the previous 72 hours and take the earliest timestamp.
- Lag is the first token's launch time minus that timestamp. Show both times and the sources.
- If no news item is found, say "no earlier news found". Do not guess.

### Call budget

Roughly 1,500 to 3,000 calls a day for collection, depending on launch volume, plus a few hundred for token info and follow-ups. Keep this project under 60,000 of the key's 500,000 monthly calls.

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

1. **Thu 3 Dec, today.** The probes ran and passed. Start the collector with its 48-hour backfill if it is not already running. This is the only step that cannot slip.
2. **Fri 4 Dec.** Normalise, filter and group on the first two days of data. Read the top 20 stories by eye and tune.
3. **Sat 5 to Sun 6 Dec.** Front page, story page and archive. Publish the first real edition by Sunday.
4. **Mon 7 Dec.** Daily publish job, the Solana anchor and the follow-up box.
5. **Tue 8 to Wed 9 Dec.** Connect the video pipeline. Post the first shorts and tag the sponsor.
6. **Thu 10 Dec.** Mint lag for the top three stories, or cut it.
7. **Fri 11 Dec.** Accuracy and editorial day. Re-read every published edition against the rules and log corrections.
8. **Sat 12 Dec.** README, screenshots, method page, then freeze features.
9. **Sun 13 Dec.** Record the demo video.
10. **Mon 14 Dec.** Submit on Superteam Earn.

**Submission checklist:**

- [ ] Live site link that works without login
- [ ] Public GitHub repo, with no key in the history
- [ ] Demo video of 3 minutes or less
- [ ] README with setup steps a judge can follow, including how to build one edition from a sample dataset without waiting a day
- [ ] `.env.example`
- [ ] README section "How Coingecko API is used"
- [ ] README section "How Solana is used"
- [ ] 2 to 4 screenshots
- [ ] "Data by Coingecko API" on every page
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

- [ ] Publish time. I suggest 00:05 UTC, which is 7:05 PM ET, so each edition lands in your evening.
- [ ] Where the collector runs: homelab or a small VM?
- [ ] Keep the name and the deadpan broadsheet tone?
- [ ] Is the collectible Blink worth a day, or is the anchor enough?

### Demo script, 3 minutes

1. **0:00 to 0:20.** Open on today's front page. Read the lead headline straight.
2. **0:20 to 0:50.** Click the lead story. Show the launch timeline bursting, then scroll the list of real tokens.
3. **0:50 to 1:20.** The numbers box and the follow-up box: what happened to yesterday's lead story.
4. **1:20 to 1:45.** The archive: an edition for every day since launch.
5. **1:45 to 2:10.** Play fifteen seconds of a video edition.
6. **2:10 to 2:35.** Footer: click the Solana transaction and show the hash matching.
7. **2:35 to 3:00.** How it is made: the CoinGecko feed, the pipeline, and the one-command build in the README.
