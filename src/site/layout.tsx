import type { Child, FC } from "hono/jsx";
import { raw } from "hono/html";
import { FINAL, type Around, type Published } from "./data.ts";
import { dayMonth, hm, longDate, shortDate } from "./format.ts";

export const ATTRIBUTION = "Data by Coingecko API";

/** The deployed version, added to the stylesheet's URL so a deploy is not met by a cached copy
 * of the old file. The Worker sets it; empty elsewhere. The scripts are not versioned: one
 * imports the other by its plain path, so browsers revalidate them instead. */
let assetVersion = "";
export const useAssetVersion = (v: string) => { assetVersion = v; };
export const asset = (path: string) => (assetVersion ? `${path}?v=${assetVersion}` : path);

const PRELOAD = ["patua-one-400-latin", "barlow-condensed-800-latin", "barlow-semi-condensed-800-latin", "barlow-600-latin"];

/** image: the absolute URL of the share card, for social sites' link previews. shareTitle: the
 * preview's title when it is not the page's. */
export const Layout: FC<{ title: string; shareTitle?: string; description?: string; image?: string; children?: Child }> = ({ title, shareTitle, description, image, children }) => (
  <>
    {raw("<!DOCTYPE html>")}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="dark" />
        <meta name="theme-color" content="#020A12" />
        <title>{title}</title>
        {description && <meta name="description" content={description} />}
        <meta property="og:site_name" content="The Long Tail Times" />
        <meta property="og:title" content={shareTitle ?? title} />
        {description && <meta property="og:description" content={description} />}
        {image && (
          <>
            <meta property="og:image" content={image} />
            <meta property="og:image:width" content="1200" />
            <meta property="og:image:height" content="630" />
            <meta name="twitter:card" content="summary_large_image" />
          </>
        )}
        {PRELOAD.map((f) => <link rel="preload" href={`/fonts/${f}.woff2`} as="font" type="font/woff2" crossorigin="" />)}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="alternate" type="application/atom+xml" title="The Long Tail Times" href="/feed.xml" />
        <link rel="stylesheet" href={asset("/style.css")} />
      </head>
      <body>
        <a class="skip" href="#main">Skip to the content</a>
        <div class="page">{children}</div>
      </body>
    </html>
  </>
);

/** Arcs of the detector, top right of the masthead. */
const Ornament: FC = () => (
  <svg class="ornament" viewBox="0 0 344 92" aria-hidden="true">
    {[24, 44, 64, 84].map((r) => <circle cx="250" cy="6" r={r} />)}
    <line x1="0" y1="78" x2="306" y2="78" />
    <circle class="dot" cx="310" cy="78" r="4" />
  </svg>
);

/** note: shown before the covered day on the right of the dateline, as "Story 5 of 9".
 * around: the editions either side, linked from the dateline. */
export const Masthead: FC<{ p?: Published; compact?: boolean; note?: string; around?: Around }> = ({ p, compact, note, around }) => {
  const e = p?.edition;
  return (
    <header class={compact ? "masthead compact" : "masthead"}>
      <div class="mast">
        <p class="title"><a href="/">The Long Tail Times</a></p>
        {!compact && <p class="motto">What the internet minted on Solana yesterday.</p>}
        <Ornament />
      </div>
      {e && (
        <div class="dateline">
          <span class="issue">
            {around?.prev && <a class="step" rel="prev" href={`/edition/${around.prev.edition_date}`} title={`Previous edition: No. ${around.prev.edition_number}, ${longDate(around.prev.edition_date)}`} aria-label={`Previous edition, No. ${around.prev.edition_number}`}>‹</a>}
            <a href={`/edition/${e.edition_date}`}>Edition No. {e.edition_number} · <span class="long">{longDate(e.edition_date)}</span><span class="short">{shortDate(e.edition_date)}</span></a>
            {around?.next && <a class="step" rel="next" href={`/edition/${around.next.edition_date}`} title={`Next edition: No. ${around.next.edition_number}, ${longDate(around.next.edition_date)}`} aria-label={`Next edition, No. ${around.next.edition_number}`}>›</a>}
          </span>
          <span>{note && `${note} · `}Launches of {dayMonth(e.covers)} · UTC</span>
        </div>
      )}
    </header>
  );
};

const SITE = [["/archive", "Archive"], ["/search", "Search"], ["/method", "Method"], ["/corrections", "Corrections"], ["/feed.xml", "Feed"]];

/** here: the path of the page it is on, when that is one of the site's own links. */
export const Footer: FC<{ p?: Published; here?: string }> = ({ p, here }) => {
  const e = p?.edition;
  return (
    <footer class="footer">
      {p?.signature && (
        <section class="onchain" aria-label="On Solana">
          <div>
            <h2>Anchored on Solana</h2>
            <p>
              This edition's SHA-256 is in a <a href={`https://solscan.io/tx/${p.signature}`} rel="nofollow noopener">memo transaction</a> signed
              by the paper's wallet, so it cannot be changed unseen. Check it here: your browser hashes the edition data and checks the signature.
            </p>
            <div class="verify" data-anchor="" data-number={p.edition.edition_number} data-date={p.edition.edition_date} data-signature={p.signature} hidden>
              <button type="button" data-verify="">Verify this edition</button>
              <label>Check a downloaded copy<input type="file" accept=".json,application/json" data-file="" /></label>
              <div class="out" data-out="" role="status" aria-live="polite"></div>
            </div>
            <script type="module" src="/verify.js"></script>
          </div>
          {p.collectable && (
            <div>
              <h2>Collect this edition</h2>
              <p>
                A numbered copy of this front page, minted to your wallet as a Metaplex Core asset, until the next edition is published.
                {p.freeDaily ? ` The paper pays for the first ${p.freeDaily}; after that a copy costs about 0.003 SOL in Solana and Metaplex protocol fees.` : " A copy costs about 0.003 SOL in Solana and Metaplex protocol fees."}
                {" "}The paper never charges for a copy.
              </p>
              <a class="collect-go" href={`/edition/${p.edition.edition_date}/collect`}>Collect a copy</a>
            </div>
          )}
        </section>
      )}
      <nav aria-label="Site">
        {SITE.map(([href, text]) => <a href={href} aria-current={href === here ? "page" : undefined}>{text}</a>)}
        <a href="https://x.com/LongTailTimes" rel="me noopener">@LongTailTimes on X</a>
      </nav>
      {p && (
        <p class="row">
          <span class="which">No. {p.edition.edition_number}</span>
          <a href={`/edition/${p.edition.edition_date}.json`}>Edition data</a>
          {p.signature
            ? <a href={`https://solscan.io/tx/${p.signature}`} rel="nofollow noopener">Solana anchor transaction</a>
            : <span>Solana anchor pending</span>}
        </p>
      )}
      {e?.backfilled && e.method.first_live_poll && (
        <p class="fine">
          Built from the feed's history: live collection began {shortDate(e.method.first_live_poll.slice(0, 10))} at {hm(e.method.first_live_poll)} UTC.
        </p>
      )}
      {p && <p class="fine hash">Edition SHA-256 <code>{p.sha256}</code></p>}
      <p class="fine">
        No. {FINAL.edition_number}, {longDate(FINAL.edition_date)}, was the final edition. The paper no longer publishes; every edition stays in the archive.
      </p>
      <p class="credit"><a href="https://www.coingecko.com/en/api" rel="noopener">{ATTRIBUTION}</a></p>
    </footer>
  );
};
