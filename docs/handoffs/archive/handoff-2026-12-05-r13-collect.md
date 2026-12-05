# Session Handoff: R13 Collect this edition, after R14
Date: 2026-12-05 14:30 UTC

## What Was Done
- R14 (searched vs minted) built, deployed 14:15 UTC (site and publisher); first printed in No. 4, which publishes 00:10 UTC 6 Dec. First publisher run on the R14 version logged "up to date".
- R13 built, deployed (site version 3bf24dba) and committed (8d45e8e). Mainnet test mint landed.
- Two Codex security passes on R13; all P1/P2 findings fixed (see Decisions).

## Exact Numbers & Metrics
- Tests: 109 vitest pass; typecheck clean.
- Collection: 9xr5rCpDnnnGPx6fiDBRFtN4bs18nb5SRHBPMmaHWasF (created in 44D1Yewfn7vsJTNME5MFYBfgiLarCd2NUcUVvEkiDzFNT79mkzF4MsM3R1WMa9vc65yRMf7ry5RYmS6997J72AU2).
- Payer: AfE4sNfsVz9jRwtxHq5JobXAS8Wh3tsnDbbxHvM7dcXe, funded 0.25 SOL by Jason; 0.2456 after the collection and one copy.
- One copy costs about 0.0031 SOL (asset rent 0.00305448 plus fees). 25 free a day (3 per IP), so the paper spends at most about 0.078 SOL a day; past that the reader pays (simulated on mainnet: ok, 44,487 units).
- Test mint: copy GqnoUrg3vH9fzpvdx8SZcueRiUnBZH9cFd4SsAujNXXn to throwaway 4pwZPbbNarkM4gVKwmsBdWmwtXhEWpxRALDrzMD6jkaF in 2BkomvYWuH3k3Ju3AQxwWeoqmD35crwZc84u6aKwaeQAm8LPXEFhBRUp5RnP8KiGBtcVpBmiWbHU4XcvovZ9triX.

## Decisions Made
| Decision | Why | Alternatives Considered |
|----------|-----|------------------------|
| Separate hot payer wallet (1P Dev item h6myjwlfgwe6k7bx366q6r4htq), not the anchor wallet | A site leak must not touch the edition anchors | Reusing the anchor key |
| Copy address = HMAC(payer seed, edition, wallet[, attempt]); up to 3 attempts | One copy per wallet per edition on chain; Core uses create_account, so SOL sent to an address blocks it | Single address (griefable) |
| Every signed tx is a row in collect_issues, reserved by one INSERT...SELECT WHERE count < cap | Closes the cap race; re-signing is counted | Count-then-insert (raced) |
| Same tx handed out again for 45 s (LIVE_MS) | Blockhash lasts at least 60 s, so a re-served tx is never expired | 120 s (could serve expired bytes) |
| Per-IP: 12 POSTs/min (Workers rate limit) and 10 issues/day (hash of IP and day); all requesters: 30 RPC lookups/min | Helius quota is shared with the publisher | D1 RPC budget table |
| No proof of wallet control | Accepted residual: many IPs can use up the 50/day cap, a denial of the free mint, not extra spend | Sign-message action chaining |

## Conditional Logic Established
- IF the edition is not anchored THEN the action is disabled and the footer link hidden.
- IF COLLECT_DAILY_CAP is not digits THEN nothing is issued ("Collecting is paused.").
- IF a Core account sits at any candidate or previously issued address THEN "already holds its copy".

## Open Questions
- ASSUMED: dial.to renders the action; not yet opened in a browser with a real wallet.
- Fee sponsorship is "for the hackathon" per Jason; to make readers pay later, make the reader the fee payer in mintTransaction.

## Next Steps (ordered)
1. After 00:10 UTC 6 Dec: check No. 4 published, anchored, with the searched box (first schema 6).
2. Open /edition/2026-12-04/collect in a browser with a wallet to check the dial.to Blink.
3. R10 video edition (Jason: wait until the end), then the submission checklist.

## Files to Load Next Session
- docs/PRD.md (R13, R14 rows; build order)
- src/site/collect.ts, src/collect/core.ts
