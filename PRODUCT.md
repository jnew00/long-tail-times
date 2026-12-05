# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **First: hackathon judges** (Long Tail, CoinGecko API x Superteam, Analytics, Data & Media track). They meet the site through the live link and a demo video of 3 minutes or less, and decide on usefulness, CoinGecko data at work, execution, Solana integration, and design and demo. The redesign is judged in its first 30 seconds.
- **Daily readers: people who write about crypto.** Newsletter authors and reporters who want a sourced answer to "what did the internet mint yesterday?" and cite numbers with a link back.
- **Sharers: crypto Twitter and curious outsiders.** The front page is something to screenshot and post.
- **Not for traders.** No prices, charts of price, or buy links, by design.

## Product Purpose

A daily front page generated from the names of the tokens launched on Solana in one UTC day. Tens of thousands of tokens launch each day and their names follow the news, memes and arguments of that day; nobody reads them as a record. Each edition turns them into one: every headline is a count of tokens named for a theme, linked to the tokens themselves. Success: an edition published every day without a human, every number traceable to a query, and a judge who understands and remembers it at first sight.

## Positioning

The only daily record of what people named their tokens, read as news. It publishes itself, its numbers are validated against the database before publishing, and each edition's SHA-256 is written to Solana so a past edition cannot be quietly changed.

## Operating Context

- One edition per UTC day, numbered (No. 1 covers 2 Dec 2026), published automatically around 00:20 UTC and immutable afterward; mistakes go on the corrections page.
- Surfaces: front page (`/` and `/edition/YYYY-MM-DD`), a page per story (`/edition/DATE/story/RANK`) with a per-minute launch timeline and every token as a text row, the archive, method, corrections, and the edition JSON.
- Rendered only from stored edition JSON (R2) and the editions index (D1); no page calls an API at request time.

## Capabilities and Constraints

- Front page content: masthead with edition number and date, a lead story, five to eight further stories (currently nine stories in all), a numbers box (new tokens seen, stories of 5 or more, share in any story, most copied name, busiest hour, names left out), a follow-up box (planned), and a footer with method, corrections, edition data, the Solana anchor transaction, and "Data by Coingecko API".
- A story may show news headlines from CoinGecko's `/news` feed: the outlet's own headline, linked and credited, with its posting time and the time between it and the first token. Saved news begins 3 Dec 2026; earlier editions have none.
- Headline copy is fixed by template and validated: "N tokens named for THEME launched in WINDOW." Counts, themes and times only; no causes, quotes, predictions or jokes in our copy. The tone is a deadpan broadsheet: the humour comes from treating token names as serious news.
- No prices, price charts, buy links, or token logos (logos are P2, behind an image safety filter).
- Names are filtered by a blocklist and CoinGecko's `is_nsfw` flag before anything is shown; public figures appear only as "tokens named after".
- Stack: Hono JSX server-rendered on Cloudflare Workers, one stylesheet in `public/`; no client framework.

## Brand Commitments

- Name: The Long Tail Times. Motto: "What the internet minted yesterday".
- "Data by Coingecko API" on every page.
- Visual form is open: the user released the newspaper look ("wide open"); only content, rules and the daily numbered edition are fixed.

## Evidence on Hand

- Real published editions: No. 1 (2 Dec 2026, lead "1,562 tokens named for Warren launched in 23 hours 56 minutes."), with more each day.
- Real 3 Dec stories with news: Quantum (4,022 tokens) beside Hedgeye, Coinbase Code Red and NSA headlines; OP_CAT beside StarkWare.
- No testimonials, press, users or traffic figures exist. Do not invent any.

## Product Principles

1. Every number is a query: nothing shown that the validator cannot trace to the database.
2. Deadpan record, not commentary: the names are the news; our words only count and time them.
3. The edition is fixed once published, and provably so.
4. Readable as a whole at a glance, sourced to the last token on the way down.

## Accessibility & Inclusion

WCAG AA contrast and keyboard access as the baseline; token names are arbitrary Unicode (emoji, mixed scripts, very long strings) and must never break a layout.
