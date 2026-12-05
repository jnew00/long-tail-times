# Session Handoff: fable audit fixes
Date: 2026-12-05 15:30 UTC

## What Was Done
- Fixed every open item of `docs/scans/fable-audit-2026-12-05.md` (Jason approved the collector change and said to skip the human blocklist review):
  - Finding 1, collector holes: the poll row goes in first as RUNNING and is updated at the end (ERROR note on a throw). After an unfinished poll the next one reads back to the last finished poll's start minus 15 min. A 200 page without `data` is a failed read. Reading stops after 10 min (READ_BUDGET_MS) or 400 pages with `WARNING: no overlap ... (read back to T)`. Poll and publish leases are 16 min.
  - `checkReady` needs a poll with an empty note started after day end + 10 min, and refuses a day touched by a hole: [last finished poll before the warning − 10 min, read-back time], counted only if the read-back time is after that bound.
  - Finding 2, blocklist respellings: invisible characters, look-alike letters, digits and signs, joined single letters, stretched letters (slur, sexual, profanity), glued endings (not on death words), each `1` as i or l. Themes that mix Latin/Cyrillic/Greek or run over 60 characters do not print, and shared-word themes must print. The file must end with `# end of blocklist` and hold 150+ entries.
  - Note 1: an unpublished R2 body that fails the validator is replaced. Story counts and the editions row go in one batch.
  - Note 3: the most-copied name's tokens are checked for is_nsfw (publisher and validator).
  - Small: a 200 without `is_nsfw` saves NULL (hidden); a memo is sent once a run; site security headers (CSP, nosniff, frame denial), set on a copy so cached images work.
- Codex reviewed twice. Round 1: 15 findings, all fixed except Pussycat being blocked (a harmless false positive). Round 2: theme words now come from the raw name (keys and words split alike); the hole rule uses SETTLE_MS (10 min, the most a pool takes to appear) as the previous poll's sure coverage. Not fixed: a pool inserted into a page already read during a long scan (normal polls carry the same risk); a later catch-up does not clear a recorded hole (rare; manual fix is Jason's call).

## Exact Numbers & Metrics
- 125 vitest tests pass; typecheck clean; Python tests OK.
- 3 Dec build from launches.db: 46,198 tokens, 1,124 stories (was 1,125), blocklisted 1,325 (was 1,309), front page identical, validator passed, 7.2 s.
- CoinGecko calls: 4 Dec 3,829 pool pages for 49,474 pools (floor about 2,474), is_nsfw 2,426 (4 Dec) and 737 (5 Dec), news about 190 a day; this month 24,906 of 500,000.

## Decisions Made
| Decision | Why | Alternatives Considered |
|----------|-----|------------------------|
| normalise() keeps Cf characters as word breaks | story ids and death-word boundaries stay as before | dropping them changed ids (Glova<ZWSP>Coin) and hid RIP<ZWSP>Buffett |
| Hole counts only if read-back passes the last finished poll's start | a capped scan that reached saved pools recovered them | always a hole on the cap (stalls a healthy day) |
| Leases 16 min | Workers cron wall limit is 15 min, so runs never overlap | conditional R2 puts on etag |

- Jason approved polling every 5 minutes: committed 7b105ad, collector deployed (version 6ff2b7a1). PRD call budget now about 120,000 a month.
- dial.to (Dialect's Blink client) was paused by its owner; Collect now runs on the paper's own page (bf2c3ad, site version af2c77ab): `public/collect.js` uses the Wallet Standard and the existing action. Tested with a stand-in wallet and a mocked POST, not yet with a real wallet.
- is_nsfw decomposition (reuse clean name and clean symbol results) measured and not done: it would save 295 of 2,426 calls (4 Dec) and 85 of 737 (5 Dec), about 12%, with 0 wrong inferences.

## Next Steps (ordered)
1. Done: audit fixes committed (2e3291b) and deployed; 5-minute polling (7b105ad) deployed.
2. Check No. 4 after 00:10 UTC 6 Dec (first schema-6 edition).
3. R10 (video) waits until the end.

## Files to Load Next Session
- `docs/scans/fable-audit-2026-12-05.md`, `src/collector/poll.ts`, `src/builder/edition.ts` (checkReady), `src/builder/blocklist.ts`
