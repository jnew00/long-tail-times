# Session Handoff: overnight PRD work (R20 to R23, R12, R14 draft)
Date: 2026-12-05 05:50 UTC

## What Was Done
- R20 name context, R21 verify button, R22 dial key, R23 inner pages and R12 share card are built, deployed and checked live. The PRD rows say what each does.
- Verify now checks the anchor wallet's Ed25519 signature in the browser and reads the memo from the signed bytes. It falls back to Tatum's gateway for old transactions. It counts another memo for the same edition only when the wallet signed it, and says "not proven" when the browser lacks Ed25519.
- Death-word rule tightened (`b2ad1db`), from Fable and Codex reviews:
  - The story's first chosen headline must report the death, since story rows print only that one.
  - `pickNews` puts death reports first.
  - Regulars are no longer offered for is_nsfw or news.
  - The card, follow-up box, archive and link previews leave such themes out, using `src/site/death.ts`. The site loads `builder/blocklist.txt` through the new entry `src/site/entry.ts`.
- Publisher `findMemo` checks the fee payer, so a copied memo sent to the wallet cannot be stored as the edition's signature.
- R14 (searched versus minted) is drafted on branch `r14-searched-vs-minted`. It is not merged, migration 0009 is not applied, and nothing from it is deployed.
- R10 and R13 were not started (see Open Questions).

## Exact Numbers & Metrics
- Tests: 103 on main, 105 on the R14 branch; typecheck clean.
- Real-day rebuild of 3 Dec from the scratch `r20.db`: "46,198 tokens, 1,125 stories, validator passed". It passes as schema 5 on main and as schema 6 on the R14 branch.
- Live verify: Match for No. 1, No. 2 and No. 3, signature checked in the browser.
- Share card: about 0.6–0.7 s on the first render, about 0.1 s from the cache, about 180 KB PNG. Site bundle is 1.13 MB gzipped.
- Deployed versions:
  - site `bafeba93-7875-40cd-b047-352659ccae2c`;
  - publisher `05d75117-61f3-4976-907d-47a72b7f0536`.
- Publisher runs were "up to date" through 05:40 UTC on the version before. 05:50 is the first run on `05d75117` and had not been checked when this was written.

## Decisions Made
| Decision | Why | Alternatives Considered |
|----------|-----|------------------------|
| Death story needs its *first* headline to report the death | Story rows print only `news[0]` | Rendering the first death report on the site (needs the blocklist in every row's logic) |
| Site checks death words itself for the card, follow-up box, archive and previews | No schema change the night before No. 4 | A `death` flag in the edition (schema change) |
| Card falls back to "N stories of 5 tokens or more." | No CJK/Cyrillic fonts are bundled; overlong words; control characters | Bundling a CJK font (MBs) |
| R14 trending list taken once, in the hour after the day ends | `/search/trending` covers the past 24 h and keeps no history | Polling all day from the collector (a collector change) |
| R14 held on a branch | CLAUDE.md: schema and collector/publisher changes go to Jason first | — |

## Conditional Logic Established
- IF a theme has a death word THEN it shows only on the front page and story page, and only when its first chosen headline reports a death. It never shows in the regulars strip, card chips, follow-up box text, archive lead or link previews.
- IF the wallet's signature list lacks the asked signature, or holds 1000 or more entries, THEN verify treats the other memos as unlisted and says so.
- R14: IF the trending call fails within the hour after the day ends THEN that day's edition waits for the next run. IF the hour passes THEN it publishes without the box.

## Open Questions
- R14, for Jason to decide:
  - Approve the new `trending` table (`migrations/0009_trending.sql`) and the publisher change.
  - Should a coin named for a public figure (e.g. "Official Trump") print as CoinGecko names it?
  - is_nsfw does not apply to listed CoinGecko coins; only the blocklist and death words are checked.
- R14 deploy order (Codex): the new publisher validates an orphaned schema-5 R2 body against a schema-6 rebuild and would stall.
  - Deploy only when the latest day's `editions` row exists and R2 holds no body without a row.
  - So between about 01:00 and 23:50 UTC, not in the 00:00–00:10 window.
- R10 video edition: runs through the separate `napkinproofs` repo (`~/Development/napkinproofs`), spends ElevenLabs credits and posts publicly. Needs Jason. Its pipeline writes scripts with an LLM, so it needs a fixed-script entry that states only counts, themes and times.
- R13 Blink: not started (only if time remains).
- Codex P3 not done: simultaneous cache misses can each render the card; coalescing, or rendering at publish time, would fix it.
- The repo has no git remote, so nothing was pushed.

## Next Steps (ordered)
1. After 00:10 UTC 6 Dec, check that No. 4 published, anchored, and verifies (first schema-5 edition: names, busiest hour, regulars, follow-up).
2. Check the publisher telemetry for the 05:50 run onward on `05d75117`.
3. Jason reviews branch `r14-searched-vs-minted` (`git diff main..r14-searched-vs-minted`). If approved:
   - apply 0009 to D1 `long-tail-times`;
   - merge;
   - deploy publisher and site in a safe window.
4. Plan R10 with Jason (napkinproofs fixed-script path, cost).

## Files to Load Next Session
- docs/PRD.md (R12, R14, R20–R23 rows and build order)
- git diff main..r14-searched-vs-minted
