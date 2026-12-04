import type { Child, FC } from "hono/jsx";
import { raw } from "hono/html";
import type { Published } from "./data.ts";
import { longDate, shortDate, shortHash } from "./format.ts";

export const ATTRIBUTION = "Data by Coingecko API";

export const Layout: FC<{ title: string; description?: string; children?: Child }> = ({ title, description, children }) => (
  <>
    {raw("<!DOCTYPE html>")}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {description && <meta name="description" content={description} />}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&family=IBM+Plex+Mono:wght@400&display=swap" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <div class="page">{children}</div>
      </body>
    </html>
  </>
);

export const Masthead: FC<{ p?: Published; compact?: boolean }> = ({ p, compact }) => {
  const e = p?.edition;
  return (
    <header class={compact ? "masthead compact" : "masthead"}>
      {e && (
        <div class="ears">
          <span>No. {e.edition_number}</span>
          <span>{longDate(e.edition_date)}</span>
        </div>
      )}
      <h1><a href="/">The Long Tail Times</a></h1>
      {!compact && <p class="motto">What the internet minted yesterday</p>}
      {e && !compact && <p class="dateline">Solana token launches of {shortDate(e.covers)}, UTC</p>}
    </header>
  );
};

export const Footer: FC<{ p?: Published }> = ({ p }) => (
  <footer class="footer">
    <nav>
      <a href="/archive">Archive</a>
      <a href="/method">Method</a>
      <a href="/corrections">Corrections</a>
      {p && <a href={`/edition/${p.edition.edition_date}.json`}>Edition data</a>}
    </nav>
    {p && (
      <p class="anchor">
        SHA-256 <code>{shortHash(p.sha256)}</code>{" · "}
        {p.signature
          ? <>anchored on Solana in <a href={`https://solscan.io/tx/${p.signature}`} rel="nofollow noopener">{shortHash(p.signature)}</a></>
          : "Solana anchor pending"}
      </p>
    )}
    <p class="attribution"><a href="https://www.coingecko.com/en/api" rel="noopener">{ATTRIBUTION}</a></p>
  </footer>
);
