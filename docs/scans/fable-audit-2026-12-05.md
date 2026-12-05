# Fable audit, 5 Dec 2026

Report only. Nothing in the repo was changed apart from adding this file.

- **Commit audited:** `cb9b57a` (docs: mark R5, R18 and R19 as deployed). The tree was not clean when the audit started: another session was editing it and committed `a38893f` and `3fe89f9` while the audit ran. To keep line numbers stable I audited an export of `cb9b57a`; every `file:line` below is at that commit. The two later commits do not touch `src/collector`, `src/publisher`, `src/builder/blocklist.ts`, `src/builder/normalise.ts` or `migrations`, so the three findings apply to `3fe89f9` as well. I read `public/verify.js` from `3fe89f9` and found nothing to report in it.
- **Previous report:** none.
- **Production data:** read-only `SELECT`s on D1 `long-tail-times` and three R2 reads, at about 05:15 UTC on 5 Dec. No writes.
- **Result:** no critical findings. Three important findings, each reproduced with a test that fails at the assertion stating the claim. None has happened in production yet. Eight notes.

## Trust model

Three Workers on one Cloudflare account. The site is public, read-only and has no login. The collector and publisher export only `scheduled` (`src/collector/worker.ts:15`, `src/publisher/worker.ts:21`) and have `workers_dev: false`, so nothing outside reaches them.

Untrusted input: token names, symbols and mints (anyone can launch a token), news titles, outlets and URLs (third parties, through CoinGecko), the model's answer, URL parameters, and anything a Solana RPC returns about transactions other people sent. Trusted by design: Jason, the Cloudflare account, wrangler and the D1 console.

## Findings

### 1. Important: a collector failure leaves a permanent hole, and the day is still published as complete

**Label:** reproduced (tests 1 and 2 in the appendix). Confirmed independently by two skeptic passes, one of which published a gapped edition end to end with the real `poll()` and `runOnce()` against a fixture database.

**Where**

- `src/collector/poll.ts:58-82`: a poll that gets a non-200 on page 3 or later (after `get`'s five tries) has already stored pages 1 and 2. It writes its `polls` row as usual, with the failure only in `note`. The next poll starts at page 1 and stops at the first page with nothing new (`poll.ts:74-77`), which is the block the failed poll stored. The pools below that block are never fetched. The news poll has a guard for exactly this (`src/collector/news.ts:63,70-71,85` rescans after an incomplete poll); the pools poll has none.
- `src/builder/edition.ts:134-146` with `src/builder/db.ts:176-181`: a day is complete when `MAX(started_at) FROM polls` is at least 10 minutes after the day ended. The query does not look at `note`, `pages` or `kind`, and `polls` is read nowhere else. A poll that failed on page 1 and collected nothing satisfies it.
- `src/collector/poll.ts:5,79`: a poll that reads 400 pages without reaching known pools writes `WARNING: no overlap` to `note` and stops. Nothing reads that note. The Worker has no backfill: every poll starts at page 1, and the 48-hour backfill exists only in the retired `collector.py`.
- Nothing in the builder, validator or publisher checks for a gap inside the day. The validator rebuilds from the same tables, so it agrees with a gapped edition.

**Who and what it costs.** No attacker is needed. Any of these does it: a CoinGecko error or rate limit that outlasts five tries on one page, an outage longer than about 3.8 hours (400 pages of 20 pools at about 2,100 pools an hour), the key's monthly quota running out, a bad collector deploy. The result is an edition whose `tokens_seen`, story counts, hourly counts and rankings are all understated, published immutably and hashed to Solana, with nothing on the page saying so. That breaks "every number must trace to a query" in the sense that matters: the query runs, on incomplete rows.

**Scenarios**

1. At 14:00 a poll has 5 pages of new pools and page 3 returns 503 five times. Pages 1 and 2 are stored. Every later poll stops at those 40 pools. The roughly 60 pools from pages 3 to 5 are gone for good, and the 00:10 edition is published without them. A failure on page 2 usually heals itself, because a single stored page rarely lines up with a page boundary.
2. CoinGecko's new-pools endpoint is down from 19:00 to 00:15. The 00:12 poll fails on page 1 and writes its row. If the publisher's own CoinGecko calls succeed on its next run before a catch-up poll has finished, the edition is built from a day that ends at 19:00.
3. The collector is down for six hours. The first poll back reads 400 pages, about the latest 3.8 hours, and stops with the warning. The first 2.2 hours of the outage are never collected.

**In production so far:** not triggered. 0 of 970 Worker polls have a note, the largest gap between polls since 4 Dec 04:00 is 121 s, no token of a published day was first seen after its edition was published, and `tokens_seen` in all three published bodies equals today's SQL count (46,477, 46,198, 46,230).

**Variants.** The repo has two paging loops. The other one, the news poll, has the rescan guard. No other "ready" decision reads a bare timestamp: `followups.completed_at` is set only when every pool has a row, and `news_picks` is written only on success.

**Fix sketch.** (a) In the pools poll, when the previous poll's note is non-empty, do not stop at the first known page: keep going until a page's pools are older than the last clean poll's start, as the news poll does with `rescan`. (b) In `checkReady`, require a clean poll (empty note) started after day end plus the settle time, no noted poll since the last clean one, and no gap between consecutive polls inside the day above a limit such as 10 minutes. (c) Decide what a day with a known hole does: wait for a backfill (the megafilter route in the PRD can window by pool age) or publish with the hole stated on the page. (a) and (b) change the collector and how `polls` is read, which CLAUDE.md says to propose first.

### 2. Important: the blocklist does not survive simple respellings, the printed name keeps invisible characters, and nobody reviews an edition before it publishes

**Label:** reproduced. Test 3 shows the blocklist bypass. A skeptic pass then ran the real `runOnce` on the fixture database with 200 tokens under one such name and a stand-in CoinGecko answering `is_nsfw: false`: the job published, the validator found 0 problems, and the lead headline held the name with the U+200B (and, in a second run, the Cyrillic letter) intact. The plain spelling was blocked in the control run. Whether CoinGecko's real `is_nsfw` flag catches such names cannot be read from source: see "Needs a deployment test".

**Where**

- `src/builder/blocklist.ts:69-82` matches on `normalise()` (`src/builder/normalise.ts:20-29`), which lowercases, folds compatibility forms and accents, and turns every non-alphanumeric character into a space. It does not fold look-alike letters from other scripts or digits used as letters, and a zero-width space becomes a word break. `word` entries then no longer match as whole words. `stem` entries still match after a zero-width space or dots, because stems are tested with spaces removed.
- `src/builder/normalise.ts:41-45,51-60`: `display()` and `printableTheme()` remove only quotation marks and collapse whitespace. The theme printed in the headline keeps the zero-width space, so a reader sees the plain word.
- `src/builder/validate.ts:257,313,365` applies the same blocklist, so it passes what the builder passed.
- `wrangler.publisher.jsonc:13` sets `DRY_RUN` to `"false"` and `src/publisher/job.ts:96-200` has no hold step. The PRD's rule "during the first week, a human reviews the lead story before each edition publishes" is not in the pipeline.

**Measured against the 151 non-death terms in `builder/blocklist.txt`** (counts only, by a scratch script that prints no terms):

| Respelling | Terms tried | Pass the blocklist and print as a theme | Slur `word` entries passing | Slur `stem` entries passing |
| --- | --- | --- | --- | --- |
| Plain, upper case, full-width letters, added accent | 151 | 0 | 0 of 23 | 0 of 13 |
| Zero-width space inside the word | 151 | 99 | 22 of 23 | 0 of 13 |
| Dots between letters | 150 | 98 | 22 of 23 | 0 of 13 |
| A suffix glued on (by design for `word` entries) | 150 | 98 | 22 of 23 | 0 of 13 |
| One Cyrillic look-alike letter | 149 | 148 | 22 of 23 | 13 of 13 |
| One digit for a letter | 145 | 144 | 22 of 23 | 13 of 13 |
| One doubled letter | 151 | 150 | 22 of 23 | 13 of 13 |

`printableTheme()` also keeps a right-to-left override (U+202E), bidi isolates, control characters, soft hyphens, Unicode tag characters, 30 stacked combining marks and a 500-character name. Those reach the headline, the page `<title>` and the story page as text. Hono escapes them, so this is not script injection; it is text that can reverse, hide or overflow what is printed.

**Who and what it costs.** Anyone who launches about 200 tokens under one name: the ninth story had 194, 197 and 217 tokens on 2, 3 and 4 Dec. With a zero-width space the name groups under one key, becomes a story, and is printed as "N tokens named for THEME launched, half within WINDOW." on the front page, in the archive list and on a story page. The edition cannot be edited afterwards, and its hash is on Solana. The PRD names an offensive published headline as one of the two things that can sink the entry.

**Fix sketch.** Before matching and before display: drop format and control characters (Unicode Cf, Cc, tag characters), cap combining marks per letter and the name's length, and refuse a theme whose word mixes scripts. For matching only: fold confusable letters to one form and map the common digit substitutions. Then add the hold the PRD promises, for example: an edition whose lead or front-page themes were not on yesterday's front page waits for an approval flag until a set hour.

### 3. Important: an edition's anchor signature can be someone else's transaction, and it cannot be changed afterwards

**Label:** reproduced with a stand-in RPC (test 4). The RPC behaviour it depends on is documented: `getSignaturesForAddress` returns transactions that include the address in their account keys, not only ones it signed.

**Where**

- `src/publisher/solana.ts:116-126`: before sending, `anchor()` calls `findMemo()`, which takes the first of the wallet's 50 newest signatures whose transaction succeeded and whose memo `includes` the expected text. It does not check who signed or paid, and the code never calls `getTransaction`.
- `src/publisher/job.ts:62-80`: the signature it returns is written to `editions.signature`.
- `migrations/0002_editions.sql:18`: a signature, once set, cannot change.

**Who and what they gain.** Anyone watching the site. The memo text is "The Long Tail Times No. N, DATE, sha256:HASH", and all three values are public from the moment the row is inserted: the footer shows the hash beside "Solana anchor pending" and `/edition/DATE.json` is served. If the publisher's own memo has not confirmed by the end of that run (`anchor()` gives up after 40 seconds, and an RPC error is caught and logged), the next run is 10 minutes later. In between, the person sends a 1-lamport transfer to the anchor wallet with a memo that contains that text plus anything they like. Results come newest first, so their transaction is found ahead of the paper's own if it landed later. The paper then never sends its own memo for that edition if it had not landed.

The footer's "Solana anchor transaction" link then opens their transaction, showing their extra text, for good. At `3fe89f9` the new Verify button would also read "Mismatch" on that edition for good, because `public/verify.js:34,36` requires the anchor wallet as payer and an exact memo.

The precondition has already happened once: commit `24cf8b3` moved to a keyed RPC because the public one throttled the Worker.

**Related note.** `runOnce` calls `anchorPending` twice (`job.ts:103,199`). If the first send has not confirmed, the second call can send the memo again with a new blockhash. Both can land. The cost is a second 5,000-lamport fee and a duplicate memo.

**Fix sketch.** Either confirm a found signature with `getTransaction` (fee payer is the anchor wallet, memo equals the text exactly) before storing it, or save the signature the publisher itself produced before sending and only ever check that signature's status. The second needs a column, so it is a schema change to propose.

## Notes

1. **A body in R2 without its row can stop publishing.** `src/publisher/job.ts:183-197`. If a run stores the body and stops before the `editions` insert, the next run re-validates the stored body against a fresh build (`job.ts:187-190`). If any row the edition is built from changed in between, it throws on every run, and nothing in the code replaces the body. Nothing is published wrongly; publishing stops, for that day and every later one, until the object is removed by hand. A skeptic pass reproduced it with the real `runOnce`: with the database unchanged the next run recovers and publishes; after one late token in the day, or one token's first pool moving to an earlier day, every later run throws at `job.ts:190`. The trigger is wider than the day's own rows, because `method.collection_started` is the earliest pool over all tokens (`src/builder/db.ts:176-177`). Still narrow: it needs a failure between two adjacent writes plus a changed row.
2. **One token can stall publishing.** `src/publisher/nsfw.ts:39-52`, `job.ts:127`. A token whose info call returns 200 without a boolean `is_nsfw`, or a status other than 200 or 404 on every try, is never saved, so the day waits and every later day waits behind it. It fails closed, and costs a handful of calls per run. In production all 3,163 checks returned a boolean.
3. **The most-copied name is not covered by the `is_nsfw` check.** `src/builder/edition.ts:240`, `src/builder/validate.ts:151,168-180`. `checkNsfw` covers story and regular tokens only. The name in the numbers box has passed the blocklist, and its pair has an `is_nsfw` row only if its story is a front-page candidate. It is not one when it is the seventh or later regular. That cannot happen before regulars exist (No. 4), and needs six larger regulars above it.
4. **The death gate in code is weaker than the rule.** `src/builder/edition.ts:171,178-179`. A story named with a death word reaches the front page when any chosen headline contains a death word. Whether that headline reports that person's death, and whether the person is a public figure, is the model's decision alone (`src/news/claude.ts:19`). Token names are in the model's input.
5. **Call budget.** The PRD says to keep this project under 60,000 CoinGecko calls a month. The collector alone made 3,829 calls on 4 Dec, about 115,000 a month, and the publisher adds about 1,000 a day for `is_nsfw`. The key has 500,000 a month (`docs/probe_results.json`) and, as far as I can tell from the project notes, is shared with the other entry. Running out leads straight to finding 1.
6. **Settle margin.** Since live collection began, the slowest token appeared in the feed 390 s after its pool was created (242 of 48,448 took over 5 minutes, none over 10). The 10-minute settle has held, with about 3.5 minutes to spare on the worst case seen in one day.
7. **No security headers on the site.** No CSP, `X-Content-Type-Options` or frame policy. There is no login or cookie to protect. From `3fe89f9` the site serves one script, which writes with `textContent` only.
8. **Corrections have no writer.** No code inserts into `corrections`; a correction is a manual SQL insert. Fine while Jason is the only editor.

## Needs a deployment test

- **`is_nsfw` on respelled names.** Whether CoinGecko's keyword list flags a name with a zero-width space or a Cyrillic letter. Until tested, treat finding 2 as having no second gate. The PRD's own probe found three tokens with profanity and a violent phrase, all with `is_nsfw` false.
- **A 404 from the multi-pool endpoint.** `src/publisher/followup.ts:79-82` saves all 50 pools of a batch as "no reserve" on a 404, and those rows are permanent. If the endpoint can return 404 for a reason other than "none of these pools exist", the follow-up count is understated. No follow-up has run yet (`followup_pools` is empty).

## Unresolved

None.

## Not investigated

None cut by ranking. See Coverage for what was out of scope.

## Promises

| Promise (CLAUDE.md, PRD, method page) | Verdict | What decides it |
| --- | --- | --- |
| The validator rebuilds from a fresh read and compares every field; a failing edition is not written | Kept | `src/builder/validate.ts:123-125`, `src/publisher/job.ts:166-170` |
| A headline equals the template exactly | Kept | `validate.ts:38-39` |
| The blocklist runs before anything is shown | Kept as written, weak in effect | `src/builder/edition.ts:220`; finding 2 |
| `is_nsfw` is checked for every displayed token | Kept for token rows; not for the most-copied name | `validate.ts:168-180`; note 3 |
| No prices, charts, buy links or logos | Kept | No price field in the edition; headlines with prices are not candidates (`src/news/match.ts:15,35`); `image_url` is never read by the builder |
| Published editions are immutable | Kept | `migrations/0002_editions.sql:14-26`; R2 put is `If-None-Match: *` (`job.ts:183-186`); the site refuses a body that does not hash to its row (`src/site/data.ts:138`) |
| The stored edition's SHA-256 matches the memo | Kept in code and in production for the hash; the signature's origin is not checked | R2 bodies of No. 1 to 3 hash to their D1 values; finding 3 |
| The site renders from stored data alone | Kept | The site Worker has only the D1 and R2 bindings and makes no outbound call |
| "Data by Coingecko API" on every page | Kept | `src/site/layout.tsx:73`, in the footer every page uses |
| Only the pools poll writes `polls` | Kept | The only insert is `src/collector/poll.ts:80` |
| The key is never printed, logged, written or committed | Kept | Sent only as a header (`src/collector/feed.ts:57`); 24 commits searched with 12 patterns, no hits; `docs/probe_results.json` holds the usage response, not the key |
| The model writes nothing that is shown | Kept | It returns ids only (`src/news/claude.ts:25-40`); `src/news/pick.ts:63-64` keeps only offered candidates; `validate.ts:332-335` re-checks |
| A human reviews the lead story before each edition publishes, in the first week (PRD) | Not kept | `wrangler.publisher.jsonc:13`; no hold step in `job.ts` |
| A gap alert and a 48-hour backfill cover a collector outage (PRD risks table) | Not kept | Neither exists in the Worker; finding 1 |
| Keep under 60,000 calls a month (PRD) | Not kept | Note 5 |
| Private individuals never appear | Not enforceable in code | Depends on the review that is not there |

## Coverage

- **Domains audited:** secrets, keys and paid-call spend; editorial gates; the publish state machine; the public site and output encoding; the news-choice model surface; collector integrity and day completeness.
- **How:** five Sonnet scouts inventoried the first, second, third, fourth and sixth domains. I read the model surface myself (three small files). I then read every guard in full: `src/publisher/*`, `src/collector/*`, `src/news/{claude,pick,match}.ts`, `src/builder/{db,blocklist,headline,normalise,edition,validate}.ts`, `src/builder/group.ts:150-313`, `src/site/{worker,data,layout}.tsx`, `src/site/pages.tsx:255-330`, all eight migrations and the three wrangler configs. Independent searches for routes, handlers, env reads, logging, writes, outbound URLs and raw HTML sinks matched the scout tables. Five Fable skeptics each got one claim and its location, without my reasoning. All five returned STANDS with a line-by-line trace; three of them also ran the real code against the fixture database.
- **Invariants checked:** an edition is inserted at most once per day; a signature is set at most once; the hash stored, served and anchored is of the same bytes; a failed gate never publishes (blocklist, `is_nsfw`, validator, `DRY_RUN` all deny on failure); a day is built only when complete (broken: finding 1); nothing shown skips the blocklist.
- **Variant sweeps:** done by reading, not by scouts, because each root cause had at most two candidate sites in the whole repo.
- **Chains:** one, folded into finding 1 (quota or outage, then a hole, then publication when calls work again).
- **Not read:** `src/site/dial.tsx`, `src/site/timeline.tsx` and `src/site/format.ts` beyond the scout's attribute inventory; `src/builder/group.ts:1-149`; `src/builder/{py,unicode,unicode_data,review,cli}.ts`; `src/news/cli.ts`; `src/db/local.ts`; the Python builder and `collector.py`; tests.
- **Skipped on purpose:** dependencies, supply chain and CI (`repo-scan` and `repo-tidy` own those). The Cloudflare account's own settings (who can log in, token scopes, whether the R2 bucket has a public URL) were not checked.

## Remaining risk

- Finding 1 has not fired, so the archive is sound today. That depends on CoinGecko and the collector staying healthy, and on the 3.5-minute settle margin holding.
- The blocklist is a list. Anything not on it, in any spelling, is printed. Finding 2's fix narrows that; only a review step closes it.
- `builder/blocklist.txt` is bundled into the Worker as text. An empty or truncated file allows everything and nothing checks for it; `blocklist_sha256` in the edition records which file was used but is not compared with anything.
- The model's judgement is the only check that a death story is about a public figure who died.
- The anchor wallet's key, the RPC URL and both API keys were checked only for how the code handles them, not for how they are stored in Cloudflare or 1Password.

## Appendix: repro tests

Run from an export of `cb9b57a` with `node_modules` linked, as `test/audit-repro.test.ts`:

```sh
npx vitest run test/audit-repro.test.ts
```

Output (4 failed of 4, each at its assertion):

```
collector > a poll after a partly failed poll collects the pools the failed poll did not reach
  AssertionError: expected 70 to be 110
collector > a day is not complete when the only poll after it ended failed on page 1
  AssertionError: promise resolved "[ '2026-12-01T00:00:00Z', '2026-12-04T23:00:00Z', '2026-12-05T00:12:00Z' ]" instead of rejecting
blocklist > blocks a slur written with a zero-width space inside it
  AssertionError: expected 22 to be +0
anchor > does not take a transaction from another wallet as the edition's anchor
  AssertionError: expected 'SIG_FROM_ANOTHER_WALLET' not to be 'SIG_FROM_ANOTHER_WALLET'
```

Source:

```ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { localDb } from "../src/db/local.ts";
import { api } from "../src/collector/feed.ts";
import { poll } from "../src/collector/poll.ts";
import { checkReady } from "../src/builder/edition.ts";
import { Blocklist, namesBlocklist, parse } from "../src/builder/blocklist.ts";
import { printableTheme } from "../src/builder/normalise.ts";
import { anchor, type Rpc, type Signer } from "../src/publisher/solana.ts";

const SCHEMA = ["0001_schema.sql", "0003_news.sql"].map((f) => readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8")).join("\n");
const db = () => { const d = localDb(); d.exec(SCHEMA); return d; };
const pool = (i: number) => ({
  id: `solana_P${i}`, type: "pool",
  attributes: { address: `P${i}`, name: `M${i} / SOL`, pool_created_at: "2026-12-04T23:30:00Z", reserve_in_usd: "1", fdv_usd: "" },
  relationships: { base_token: { data: { id: `solana_M${i}`, type: "token" } }, quote_token: { data: { id: "solana_SOL", type: "token" } }, dex: { data: { id: "pump-fun", type: "dex" } } },
});
const page = (ids: number[]) => ({
  data: ids.map(pool),
  included: ids.map((i) => ({ id: `solana_M${i}`, type: "token", attributes: { address: `M${i}`, name: `Name ${i}`, symbol: "S" } })),
});
/** The feed newest first, 20 pools a page; failAt: the page number that answers 503. */
function feed(newest: number, failAt = 0) {
  const fetch = (async (url: string) => {
    const n = Number(new URL(url).searchParams.get("page"));
    if (n === failAt) return new Response("upstream", { status: 503 });
    const ids = Array.from({ length: 20 }, (_, k) => newest - (n - 1) * 20 - k).filter((i) => i >= 1);
    return Response.json(page(ids));
  }) as typeof globalThis.fetch;
  return { fetch, sleep: async () => {} };
}
const KEY = api("test-key");

describe("collector", () => {
  it("a poll after a partly failed poll collects the pools the failed poll did not reach", async () => {
    const d = db();
    await poll(d, KEY, feed(20));     // pools 1..20 saved
    await poll(d, KEY, feed(100, 3)); // pools 21..100 are new; pages 1-2 save 61..100, page 3 fails
    await poll(d, KEY, feed(110));    // ten more arrive; nothing fails
    const have = (await d.prepare("SELECT COUNT(*) AS c FROM pools").first<{ c: number }>())!.c;
    expect(have).toBe(110);           // pools 21..60 are never fetched
  });

  it("a day is not complete when the only poll after it ended failed on page 1", async () => {
    const d = db();
    d.exec("INSERT INTO tokens VALUES ('M0','n','s',NULL,NULL,NULL,'P0','2026-12-01T00:00:00Z','pump-fun','2026-12-01T00:00:10Z')");
    d.exec("INSERT INTO polls VALUES ('2026-12-04T23:00:00Z','poll',4,70,70,4,'')");
    d.exec("INSERT INTO polls VALUES ('2026-12-05T00:12:00Z','poll',0,0,0,0,'page 1 status 503: upstream')");
    await expect(checkReady(d, "2026-12-04")).rejects.toThrow();
  });
});

describe("blocklist", () => {
  it("blocks a slur written with a zero-width space inside it", async () => {
    const text = readFileSync(new URL("../builder/blocklist.txt", import.meta.url), "utf8");
    const names = namesBlocklist(await Blocklist.fromText(text));
    const slurs = parse(text).filter(([c, m, t]) => c === "slur" && m === "word" && !t.includes(" ")).map(([, , t]) => t);
    const passed = slurs.map((t) => t.slice(0, 2) + "​" + t.slice(2)).filter((v) => names.hit(v) === null && printableTheme(v) !== null);
    expect(passed.length).toBe(0);
  });
});

describe("anchor", () => {
  it("does not take a transaction from another wallet as the edition's anchor", async () => {
    const memo = "The Long Tail Times No. 4, 2026-12-06, sha256:abc";
    const rpc: Rpc = async (method) => {
      // getSignaturesForAddress lists every transaction that names the address, whoever signed it.
      if (method === "getSignaturesForAddress") return [{ signature: "SIG_FROM_ANOTHER_WALLET", memo: `[80] ${memo} visit example.invalid`, err: null }];
      if (method === "getLatestBlockhash") return { value: { blockhash: "11111111111111111111111111111111" } };
      if (method === "getSignatureStatuses") return { value: [{ err: null, confirmationStatus: "confirmed" }] };
      return "ok";
    };
    const signer: Signer = { address: "PAPER", publicKey: new Uint8Array(32), sign: async () => new Uint8Array(64) };
    const signature = await anchor(rpc, signer, memo, { sleep: async () => {} });
    expect(signature).not.toBe("SIG_FROM_ANOTHER_WALLET");
  });
});
```
