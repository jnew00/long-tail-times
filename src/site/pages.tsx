import type { FC } from "hono/jsx";
import { FIRST_PRINTING, ROYALTY_PERCENT } from "./collect.ts";
import { type ArchiveEntry, type Around, type Correction, type Edition, type Followup, type FollowupStory, type News, type Published, type Story, type WordDay, type XPost, FINAL, allStories, frontNames, storyHourly, storyPeak } from "./data.ts";
import { hasDeathWord } from "./death.ts";
import { Footer, Layout, Masthead } from "./layout.tsx";
import { Timeline } from "./timeline.tsx";
import { Dial, SIGNALS, aims, storyColor, storyHours, tokensPerTrack } from "./dial.tsx";
import { SITE_URL, dayMon, dayMonth, duration, hm, hms, longDate, n, pct, shortDate, shortDuration } from "./format.ts";

const NAMES_SHOWN = 12;

const posted = (x: News) => `${shortDate(x.posted_at.slice(0, 10))}, ${hm(x.posted_at)} UTC`;

/** "Posted 2 hours 10 minutes before the first of these tokens launched." */
function lag(seconds: number): string {
  if (Math.abs(seconds) < 60) return "Posted within a minute of the first of these tokens.";
  return `Posted ${duration(Math.abs(seconds))} ${seconds > 0 ? "before" : "after"} the first of these tokens launched.`;
}

const storyHref = (p: Published, s: Story) => `/edition/${p.edition.edition_date}/story/${s.rank}`;

/** Sentences of times and counts only, from the story's validated fields. */
function summary(s: Story, e: Edition): string {
  const peak = storyPeak(s);
  return `The first launched at ${hm(s.first_launch)} UTC and the latest at ${hm(s.last_launch)} UTC. ` +
    (s.half_start && s.half_end ? `The shortest stretch holding half of them ran from ${hm(s.half_start)} to ${hm(s.half_end)} UTC. ` : "") +
    `The middle 80 percent launched within ${duration(s.span80_seconds)} of each other. ` +
    `Its busiest hour, ${hh(peak.hour)} to ${hh(peak.hour + 1)} UTC, had ${n(peak.tokens)} of them.` +
    (e.compared?.length && s.days_running
      ? s.previous
        ? ` This is day ${s.days_running}${e.regulars?.includes(s) ? " or later" : ""} running as a story; the day before it had ${n(s.previous.count)} tokens.`
        : " It was not a story the day before."
      : "");
}

/** How a story stands against the day before: "New", or "Day 3" and that day's count. */
const Run: FC<{ s: Story; e: Edition }> = ({ s, e }) => {
  if (!e.compared?.length || !s.days_running) return null;
  if (!s.previous) return <p class="run"><span class="chip new" title="Not a story the day before">New</span></p>;
  return <p class="run"><span class="chip">Day {s.days_running}</span> {n(s.previous.count)} the day before</p>;
};

const label = (name: string | null, symbol: string | null) => `${name ?? "unnamed"}${symbol ? ` (${symbol})` : ""}`;

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

const f1 = (x: number) => Math.round(x * 10) / 10;

/** The story's key to the dial: a small dial in its colour with a needle aimed like its spray. */
const Needle: FC<{ color: string; deg: number }> = ({ color, deg }) => {
  const a = (deg * Math.PI) / 180;
  const [x, y] = [f1(10 + 7 * Math.sin(a)), f1(10 - 7 * Math.cos(a))];
  return (
    <svg class="needle" viewBox="0 0 20 20" aria-hidden="true" style={`--c:${color}`}>
      <circle cx="10" cy="10" r="9" />
      <line x1="10" y1="10" x2={x} y2={y} />
      <circle class="tip" cx={x} cy={y} r="1.8" />
    </svg>
  );
};

/** The story's launches per UTC hour as 24 bars, its busiest hour drawn solid. */
const Spark: FC<{ s: Story; color: string }> = ({ s, color }) => {
  const hours = storyHourly(s);
  const max = Math.max(1, ...hours);
  const peak = storyPeak(s).hour;
  return (
    <svg class="spark" viewBox="0 0 96 16" preserveAspectRatio="none" aria-hidden="true" style={`--c:${color}`}>
      {hours.map((c, i) => {
        const h = c ? Math.max(1, f1((c / max) * 16)) : 0;
        return <rect x={i * 4} y={f1(16 - h)} width="3" height={h} class={i === peak ? "peak" : undefined} />;
      })}
    </svg>
  );
};

/** A front-page story's most common names and its busiest hour, the figures its page gives.
 * deg: where its spray points on the dial, for the lead's needle. */
const Context: FC<{ s: Story; deg?: number }> = ({ s, deg }) => {
  const names = frontNames(s);
  const peak = storyPeak(s);
  const color = storyColor(s.rank);
  return (
    <p class="context">
      {names.length > 0 && (
        <span class="names">{names.map((v, i) => <><span class="n"><bdi>{v.example}</bdi> <span class="c">{n(v.count)}</span>{i < names.length - 1 && "\u00a0·"}</span>{" "}</>)}</span>
      )}
      <span class="peak">
        <span class="glyphs">{deg !== undefined && <Needle color={color} deg={deg} />}<Spark s={s} color={color} /></span>
        <span class="says">{n(peak.tokens)} in its busiest hour, <span class="t">{hh(peak.hour)}–{hh(peak.hour + 1)} UTC</span></span>
      </span>
    </p>
  );
};

/** A front-page story's first token images, in launch order, each named for its token. */
const Strip: FC<{ s: Story; max?: number }> = ({ s, max }) => {
  if (!s.images?.length) return null;
  const names = new Map(s.tokens.map((t) => [t.mint, t.name ?? t.symbol ?? ""]));
  return (
    <ul class="strip" aria-label={`Images of the first ${s.theme} tokens`}>
      {s.images.slice(0, max).map((im) => {
        const name = names.get(im.mint) ?? "";
        return <li><img src={`/img/${im.sha256}.png`} width="40" height="40" alt={name} title={name} loading="lazy" decoding="async" /></li>;
      })}
    </ul>
  );
};

/** "18h 39m after the first Quantum token" */
function gap(x: News, theme: string): string {
  const s = x.before_first_seconds;
  if (Math.abs(s) < 60) return `Within a minute of the first ${theme} token`;
  return `${shortDuration(Math.abs(s))} ${s > 0 ? "before" : "after"} the first ${theme} token`;
}

/** Marks a link that leaves the paper. */
const Out: FC = () => (
  <svg class="ext" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5h5.5V8M9.5 2.5 2.5 9.5" /></svg>
);

/** "a, b or c" */
const orList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs.at(-1)}`);

/** The kinds of clue a story's edition looked for: a web page and a listed coin from schema 9. */
const looked = (c: NonNullable<Story["clues"]>) => ({ web: "web" in c, listed: "listed" in c });

/** "10 seconds before the first checked token linking it" */
function postGap(x: XPost): string {
  const s = Math.round((Date.parse(x.first_link_at) - Date.parse(x.posted_at)) / 1000);
  const a = Math.abs(s);
  const days = Math.floor(a / 86400);
  const span = a < 60 ? `${a} second${a === 1 ? "" : "s"}` : a < 2 * 86400 ? shortDuration(a) : `${n(days)} days`;
  return `${span} ${s >= 0 ? "before" : "after"} the first checked token linking it`;
}

/** "11 of the 35 tokens checked link" */
const linkers = (x: XPost, checked: number) =>
  `${x.linked_by === checked ? `All ${n(checked)}` : `${x.linked_by === 1 ? "One" : n(x.linked_by)} of the ${n(checked)}`} tokens checked ${x.linked_by === 1 ? "links" : "link"}`;

/** The clue a story leads with: its first headline (always, for a death-word story, whose
 * headline is the report that let it print); else a post on X that two or more of the tokens
 * checked link, or half of them; else the page its web search found; else the coin CoinGecko
 * already lists with its most common name; else any post; else a name that spells it out. */
function firstClue(s: Story): "post" | "news" | "web" | "listed" | "spelled" | null {
  const c = s.clues;
  const x = c?.x_posts[0];
  if (s.news?.length) return "news";
  if (x && (x.linked_by >= 2 || x.linked_by * 2 >= c!.looked_up)) return "post";
  if (c?.web) return "web";
  if (c?.listed) return "listed";
  if (x) return "post";
  if (c?.spelled) return "spelled";
  return null;
}

const clueCount = (s: Story) =>
  (s.clues?.web ? 1 : 0) + (s.clues?.listed ? 1 : 0) + (s.clues?.spelled?.names.length ?? 0) + (s.clues?.x_posts.length ?? 0) + (s.news?.length ?? 0);

const poolHref = (pool: string) => `https://www.geckoterminal.com/solana/pools/${pool}`;

/** "1 of the 389 tokens launched that day with the symbol HENRY is named" */
const spelledOf = (sp: NonNullable<NonNullable<Story["clues"]>["spelled"]>, count: number) =>
  `${count === sp.symbol_tokens ? `All ${n(count)}` : `${n(count)} of the ${n(sp.symbol_tokens)}`} tokens launched that day with the symbol ${sp.symbol} ${count === 1 ? "is" : "are"} named`;

/** A spelled-out name, linked to its first token's pool when it has one. */
const SpeltName: FC<{ v: { name: string; pool: string | null }; head?: boolean }> = ({ v, head }) =>
  v.pool ? <a class={head ? "head" : undefined} href={poolHref(v.pool)} rel="nofollow noopener"><bdi>{v.name}</bdi><Out /></a> : <bdi>{v.name}</bdi>;

const coinHref = (id: string) => `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`;

/** "7 Dec" for a page from the two months before the story, "May 2025" for an older one. */
function pageWhen(published: string, first: string): string {
  const old = Date.parse(first) - Date.parse(published) > 60 * 86_400_000;
  return old
    ? new Date(published).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
    : dayMon(published);
}

/** "Adam Aron (@CEOAdam)", or "@CEOAdam" when X gave no name. */
const byline = (x: XPost) => (x.name ? `${x.name} (@${x.handle})` : `@${x.handle}`);

/** One line under a front-page story's headline: its first clue, and how many more its page has.
 * An edition from before clues shows the first headline, or nothing. */
const Clue: FC<{ p: Published; s: Story }> = ({ p, s }) => {
  const kind = firstClue(s);
  if (!kind) {
    if (!s.clues) return null;
    const l = looked(s.clues);
    const kinds = ["news", ...(l.web ? ["web page"] : []), ...(l.listed ? ["listed coin"] : []), "post on X"];
    return <p class="clue none"><span class="kicker">Clue</span>No {orList(kinds)} found for these names</p>;
  }
  const more = clueCount(s) - 1;
  const x = s.clues?.x_posts[0];
  const web = s.clues?.web;
  const coin = s.clues?.listed;
  const spelt = s.clues?.spelled;
  const news = s.news?.[0];
  return (
    <p class="clue">
      <span class="kicker">Clue</span>
      {kind === "post" && x && <>
        {linkers(x, s.clues!.looked_up)} <a href={x.url} rel="nofollow noopener">one post on X by {byline(x)}<Out /></a>,
        posted {dayMon(x.posted_at.slice(0, 10))} {hm(x.posted_at)} UTC, {postGap(x)}.
      </>}
      {kind === "web" && web && <>
        <a class="head" href={web.url} rel="nofollow noopener">{web.title}<Out /></a>{" "}
        <span class="src">{web.source}{web.published && `, ${pageWhen(web.published, s.tokens[0].launched_at)}`}</span>
      </>}
      {kind === "listed" && coin && <>
        CoinGecko already lists a coin with this name:{" "}
        <a class="head" href={coinHref(coin.id)} rel="nofollow noopener"><bdi>{coin.name}</bdi> ({coin.symbol})<Out /></a>
      </>}
      {kind === "spelled" && spelt && <>
        {spelledOf(spelt, spelt.names[0].count)} <SpeltName v={spelt.names[0]} head />.
      </>}
      {kind === "news" && news && <>
        <a class="head" href={news.url} rel="nofollow noopener">{news.title}<Out /></a>{" "}
        <span class="src">{news.source ?? "News"}, {dayMon(news.posted_at.slice(0, 10))} {hm(news.posted_at)} UTC, {gap(news, s.theme)}</span>
      </>}
      {more > 0 && <a class="more" href={storyHref(p, s)}>{more} more ›</a>}
    </p>
  );
};

/** The colour of a story's name in its headline: its colour on the dial, or ice for a story the
 * dial draws without one. */
const nameColor = (rank: number) => SIGNALS[rank - 1] ?? "var(--ice)";

/** A story's headline with its count, theme and window set apart from the template's words, and
 * the theme, the name the tokens share, set apart from those. The text is the headline unchanged;
 * one that does not follow the template prints plain. */
const Parts: FC<{ s: Story }> = ({ s }) => {
  const m = s.headline.match(/^([\d,]+)( tokens named for )(.+)( launched(?:, half within | in ))(.+)(\.)$/);
  if (!m || m[3] !== s.theme) return <>{s.headline}</>;
  return <><b>{m[1]}</b>{m[2]}<b class="name"><bdi>{m[3]}</bdi></b>{m[4]}<b>{m[5]}</b>{m[6]}</>;
};

export const Front: FC<{ p: Published; around?: Around; image?: string }> = ({ p, around, image }) => {
  const e = p.edition;
  const [lead, ...rest] = e.stories;
  const num = e.numbers;
  const busy = num.busiest_hour_utc.hour;
  const leftOut = e.filtered.blocklisted + (e.filtered.nsfw ?? 0) + e.filtered.unnamed;
  const hourly = num.hourly_utc;
  const perTrack = tokensPerTrack(e.stories);
  const dirs = aims(e.stories).map((a) => a.centre);
  // How far the furthest-moved spray sits from its busiest hour: 15 degrees to the hour.
  const moved = Math.max(0, ...e.stories.map((s, i) => Math.abs(dirs[i] - (storyPeak(s).hour + 0.5) * 15))) * 4;
  const f = e.followup;
  const half = Math.ceil(rest.length / 2);
  const sr = e.searched;
  const tr = e.trending;
  const rimNote = hourly ? "the red rim, all launches per hour" : `the red rim, tokens in these ${e.stories.length} stories per hour`;
  const dialLabel = `The day's stories as sprays of tracks from the centre, 00:00 at the top, each aimed at the story's busiest hour, wider and denser for more tokens, one track per ${perTrack} tokens; ${rimNote}.`;
  const busiest = <><b>{n(num.busiest_hour_utc.tokens)}</b> in the busiest hour, <span class="t">{hh(busy)}–{hh(busy + 1)} UTC</span></>;
  return (
    <Layout title={`The Long Tail Times, No. ${e.edition_number}`} description={e.stories.find((s) => !hasDeathWord(s.theme))?.headline} image={image}>
      <Masthead p={p} around={around} note={p.edition.edition_date === FINAL.edition_date ? "Final edition" : undefined} />
      <main class="front" id="main">
        <section class="event">
          <div class="tally">
            <h1 class="count">
              <span class="figure">{n(num.tokens_seen)}</span> <span class="unit">tokens launched</span>{" "}
              <span class="day">on {shortDate(e.covers)}, UTC</span>
            </h1>
            <p class="counted">Each token once, on the day its first pool was created, from CoinGecko's feed of new Solana pools.</p>
            <p class="busiest">{busiest}</p>
            <div class="tally-rule" aria-hidden="true" />
            {lead
              ? <h2 class="lead-head" style={`--name:${nameColor(lead.rank)}`}><a href={storyHref(p, lead)}><Parts s={lead} /></a></h2>
              : <h2 class="lead-head">No theme reached {e.method.min_story_tokens} tokens.</h2>}
            {lead && <Run s={lead} e={e} />}
            {lead && <Clue p={p} s={lead} />}
            {lead && <Context s={lead} deg={dirs[0]} />}
            {lead && <Strip s={lead} />}
          </div>
          <Dial stories={e.stories} hourly={hourly ?? storyHours(e.stories)} href={(s) => storyHref(p, s)} label={dialLabel} storiesOnly={!hourly} />
          <details class="key">
            <summary aria-label="How to read the dial">i</summary>
            <p>
              Each spray points to its story's busiest hour. Wider means more tokens, not more time:
              one track per {perTrack === 1 ? "token" : `${perTrack} tokens`}.
              {moved > 0 && ` Overlapping sprays are moved apart, by up to ${Math.round(moved)} minutes.`}
              {" "}Red rim: {hourly ? "all launches" : `tokens in these ${e.stories.length} stories`} per hour.
            </p>
          </details>
          <ol class="sr" aria-label={hourly ? "Launches per hour, UTC" : `Tokens in these ${e.stories.length} stories per hour, UTC`}>
            {(hourly ?? storyHours(e.stories)).map((c, i) => <li>{hh(i)}: {n(c)}</li>)}
          </ol>
        </section>
        {rest.length > 0 && (
          <section class="stories" aria-label="Further stories" style={`--rows:${half}`}>
            {[rest.slice(0, half), rest.slice(half)].map((col) => col.length > 0 && (
              <ol start={col[0].rank}>
                {col.map((s) => (
                  <li data-rank={s.rank} style={`--c:${storyColor(s.rank)};--name:${nameColor(s.rank)}`}>
                    <div class="top"><span class="rank" aria-hidden="true">{s.rank}</span><Run s={s} e={e} /><Strip s={s} max={4} /></div>
                    <h2><a href={storyHref(p, s)}><Parts s={s} /></a></h2>
                    <Clue p={p} s={s} />
                    <Context s={s} />
                  </li>
                ))}
              </ol>
            ))}
          </section>
        )}
        {e.regulars && e.regulars.length > 0 && (
          <section class="regulars" aria-label="Regulars">
            <h2>Regulars <span>stories on {e.regulars[0].days_running} days running or more</span></h2>
            <ul>
              {e.regulars.map((s) => (
                <li>
                  <a href={storyHref(p, s)}>{s.theme}</a> <span class="now">{n(s.count)}</span>
                  {s.previous && <span class="was">{n(s.previous.count)} the day before</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {f && (f.stories ? <FollowupBox p={p} f={f} stories={f.stories} /> : (
          <section class="followup" aria-label="Follow-up">
            <h2>Follow-up <span>the lead of No. {f.edition_number}, a day later</span></h2>
            <p class="figure"><b>{n(f.tokens_with_pool_over!)}</b> of {n(f.tokens!)}</p>
            <p class="text">
              tokens {hasDeathWord(f.theme!)
                ? <>in <a href={`/edition/${f.edition_date}/story/1`}>that story</a></>
                : <>named for <a href={`/edition/${f.edition_date}/story/1`}>{f.theme}</a></>}, launched on {dayMonth(f.covers)}, had a
              pool holding more than ${n(f.threshold_usd)} when checked at {hm(f.checked_at)} UTC on {dayMonth(f.checked_at.slice(0, 10))}.
              <span class="fine"> {n(f.pools_checked)} pools checked.</span>
            </p>
          </section>
        ))}
        {tr && tr.tokens.length > 0 && (
          <section class="searched" aria-label="Trending on Solana">
            <h2>
              Trending on Solana <span>the tokens of GeckoTerminal's trending Solana pools over the 24 hours to {hm(tr.taken_at)} UTC
              on {dayMonth(tr.taken_at.slice(0, 10))}, and the tokens launched on {dayMonth(e.covers)} under each one's name or symbol</span>
            </h2>
            <ol style={`--rows:${Math.ceil(tr.tokens.length / 2)}`}>
              {tr.tokens.map((t) => (
                <li value={t.rank}>
                  <span class="name"><bdi>{t.name}</bdi></span>
                  {t.symbol && <span class="sym"><bdi>{t.symbol}</bdi></span>}
                  {t.same_day && <span class="chip new" title={`Itself launched on ${dayMonth(e.covers)}`}>new</span>}
                  <span class={t.launched ? "launched" : "launched none"}>{t.launched ? `${n(t.launched)} launched` : "none launched"}</span>
                  {t.story !== null && <a href={`/edition/${e.edition_date}/story/${t.story}`}>story {t.story}</a>}
                </li>
              ))}
            </ol>
          </section>
        )}
        {!tr && sr && (sr.coins.length > 0 || sr.categories.length > 0) && (
          <section class="searched" aria-label="Searched on CoinGecko">
            <h2>
              Searched and launched <span>the coins most searched on CoinGecko in the 24 hours to {hm(sr.taken_at)} UTC
              on {dayMonth(sr.taken_at.slice(0, 10))}, and the tokens launched on {dayMonth(e.covers)} under each one's name or symbol</span>
            </h2>
            {sr.coins.length > 0 && <ol style={`--rows:${Math.ceil(sr.coins.length / 2)}`}>
              {sr.coins.map((c) => (
                <li value={c.rank}>
                  <span class="name">{c.name}</span>
                  {c.symbol && <span class="sym">{c.symbol}</span>}
                  <span class={c.launched ? "launched" : "launched none"}>{c.launched ? `${n(c.launched)} launched` : "none launched"}</span>
                  {c.story !== null && <a href={`/edition/${e.edition_date}/story/${c.story}`}>story {c.story}</a>}
                </li>
              ))}
            </ol>}
            {sr.categories.length > 0 && <p class="cats">Categories most searched: {sr.categories.map((c) => c.name).join(" · ")}</p>}
          </section>
        )}
        <dl class="tallies">
          <div><dt>stories: a name or theme used by {e.method.min_story_tokens} or more tokens</dt><dd>{n(num.stories)}</dd></div>
          <div><dt>of the day's tokens are in a story</dt><dd>{pct(num.share_in_stories)}</dd></div>
          {num.most_copied.name && (
            <div class="copied"><dt>the one name used most, {n(num.most_copied.count)} times</dt><dd><bdi>{num.most_copied.name}</bdi></dd></div>
          )}
          <div>
            <dt>names left out and never shown</dt>
            <dd>{n(leftOut)}</dd>
          </div>
        </dl>
        <p class="left-out">
          Left out: {n(e.filtered.blocklisted)} on the blocklist, {n(e.filtered.nsfw ?? 0)} flagged NSFW by CoinGecko,{" "}
          {n(e.filtered.unnamed)} with no letters or digits. <a href="/method">How names are read</a>
        </p>
      </main>
      <Footer p={p} />
    </Layout>
  );
};


/** A citation a writer can paste: the headline as printed, the edition and the day it covers, the attribution and the link. */
export const citation = (p: Published, s: Story) => {
  const e = p.edition;
  return `${s.headline} The Long Tail Times, No. ${e.edition_number}, ${shortDate(e.edition_date)}, from Solana launches of ` +
    `${shortDate(e.covers)} UTC. Data by Coingecko API. ${SITE_URL}/edition/${e.edition_date}/story/${s.rank}`;
};

const Cite: FC<{ p: Published; s: Story }> = ({ p, s }) => (
  <section class="cite" aria-label="Cite this story">
    <p class="cite-text" data-cite-text="">{citation(p, s)}</p>
    <p class="cite-do">
      <button type="button" data-cite="" hidden>Copy citation</button>
      <a href={`/edition/${p.edition.edition_date}/story/${s.rank}.csv`} download>All {n(s.tokens.length)} tokens as CSV</a>
    </p>
    <script type="module" src="/cite.js"></script>
  </section>
);

type Token = Story["tokens"][number];

const TokenRow: FC<{ t: Token; i: number; one?: boolean }> = ({ t, i, one }) => (
  <tr class={one ? "one" : undefined}>
    <td class="num">{i}</td>
    <td><bdi>{t.name}</bdi></td>
    <td class="mono">{t.symbol}</td>
    <td class="mono">{hms(t.launched_at)}</td>
    <td>{t.dex}</td>
    <td class="links">
      <a href={`https://solscan.io/token/${t.mint}`} rel="nofollow noopener" aria-label={`Explorer: ${t.name ?? t.symbol ?? "unnamed token"}`}>Explorer</a>
      {t.pool && <a href={`https://www.geckoterminal.com/solana/pools/${t.pool}`} rel="nofollow noopener" aria-label={`GeckoTerminal: ${t.name ?? t.symbol ?? "unnamed token"}`}>GeckoTerminal</a>}
    </td>
  </tr>
);

/** Every token of a story in launch order. A name and symbol used more than once is one row,
 * placed at its first launch, that opens (by its link, no script) to list each of its tokens. */
const TokenTable: FC<{ s: Story }> = ({ s }) => {
  const groups = new Map<string, [Token, number][]>();
  s.tokens.forEach((t, i) => {
    const k = `${t.name ?? ""}\u0000${t.symbol ?? ""}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push([t, i + 1]);
  });
  const repeated = [...groups.values()].some((g) => g.length > 1);
  return (
    <table class="tokens">
      <caption>
        All {n(s.tokens.length)} tokens, in launch order.
        {repeated && " A name and symbol used more than once is one row, at its first launch; open it to list each token."}
      </caption>
      <thead>
        <tr><th class="num">#</th><th>Name</th><th>Symbol</th><th>Launched (UTC)</th><th>DEX</th><th>Links</th></tr>
      </thead>
      {[...groups.values()].map((g, gi) => {
        if (g.length === 1) return <tbody><TokenRow t={g[0][0]} i={g[0][1]} /></tbody>;
        const [first] = g[0];
        const last = g[g.length - 1][0];
        const id = `names-${gi + 1}`;
        return (
          <tbody class="group" id={id}>
            <tr class="sum">
              <td class="num">×{n(g.length)}</td>
              <td><bdi>{first.name}</bdi></td>
              <td class="mono">{first.symbol}</td>
              <td class="mono">{hms(first.launched_at)} to {hms(last.launched_at)}</td>
              <td>{[...new Set(g.map(([t]) => t.dex))].join(", ")}</td>
              <td class="links"><a href={`#${id}`} aria-label={`List all ${g.length} tokens named ${first.name ?? first.symbol ?? ""}`}>List all {n(g.length)}</a></td>
            </tr>
            {g.map(([t, i]) => <TokenRow t={t} i={i} one />)}
          </tbody>
        );
      })}
    </table>
  );
};

/** 1st, 2nd, 3rd, 4th, 11th, 21st... */
export const nth = (x: number) => {
  const t = x % 100;
  return `${n(x)}${t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][x % 10] ?? "th"}`;
};

/** A follow-up story by its theme, or by its number when the theme has a death word or the
 * story is withheld (theme null), which is not linked. */
const followupLabel = (s: FollowupStory) => (s.theme === null || hasDeathWord(s.theme) ? `Story ${s.rank}` : s.theme);
const FollowupStoryLink: FC<{ f: Followup; s: FollowupStory }> = ({ f, s }) =>
  s.theme === null ? <bdi>{followupLabel(s)}</bdi> : <a href={`/edition/${f.edition_date}/story/${s.rank}`}><bdi>{followupLabel(s)}</bdi></a>;
const followupTotals = (stories: FollowupStory[]) =>
  stories.reduce(([h, t], s) => [h + s.tokens_with_pool_over, t + s.tokens], [0, 0]);
const followupWhen = (f: Followup) => <>in checks finished at {hm(f.checked_at)} UTC on {dayMonth(f.checked_at.slice(0, 10))}</>;

/** From schema 10: every story of the edition before, a day later, on the front page. */
const FollowupBox: FC<{ p: Published; f: Followup; stories: FollowupStory[] }> = ({ p, f, stories }) => {
  const [held, tokens] = followupTotals(stories);
  return (
    <section class="followup every" aria-label="Follow-up">
      <h2>Follow-up <span>the stories of No. {f.edition_number}, a day later</span></h2>
      <p class="figure"><b>{n(held)}</b> of {n(tokens)}</p>
      <p class="text">
        tokens in <a href={`/edition/${f.edition_date}`}>No. {f.edition_number}</a>'s {stories.length} stories, launched
        on {dayMonth(f.covers)}, had a pool holding more than ${n(f.threshold_usd)} {followupWhen(f)}.
        {held > 0 && <> <a href={`/edition/${p.edition.edition_date}/followup`}>Which ones, and where each came in its story's launch order</a></>}
      </p>
      <ol class="lasted" style={`--rows:${Math.ceil(stories.length / 2)}`}>
        {stories.map((s) => (
          <li>
            <FollowupStoryLink f={f} s={s} />
            <span class="held">{n(s.tokens_with_pool_over)} of {n(s.tokens)}</span>
            {s.held.length > 0 && <span class="first">earliest the {nth(s.held[0].position)} launched</span>}
          </li>
        ))}
      </ol>
    </section>
  );
};

/** From schema 10: the follow-up's tokens that held, story by story. */
export const FollowupPage: FC<{ p: Published; f: Followup; stories: FollowupStory[]; around?: Around }> = ({ p, f, stories, around }) => {
  const e = p.edition;
  const [held, tokens] = followupTotals(stories);
  return (
    <Layout title={`The stories of No. ${f.edition_number}, a day later · The Long Tail Times, No. ${e.edition_number}`}>
      <Masthead p={p} compact around={around} note="Follow-up" />
      <main class="story followup-page" id="main">
        <nav class="story-nav" aria-label={`No. ${e.edition_number}`}>
          <a href={`/edition/${e.edition_date}`}>‹ Front page of No. {e.edition_number}</a>
        </nav>
        <h1>The stories of No. {f.edition_number}, a day later</h1>
        <p class="dek">
          Of the {n(tokens)} tokens in <a href={`/edition/${f.edition_date}`}>No. {f.edition_number}</a>'s {stories.length} stories,
          launched on {dayMonth(f.covers)}, {n(held)} had a pool holding more than ${n(f.threshold_usd)} {followupWhen(f)}.
          Each is listed with its place in its story's launch order, 1 for the first launched, and its pool holding the most.
          {" "}{n(f.pools_checked)} pools checked.
        </p>
        {stories.map((s) => (
          <section class="held-story">
            <h2>
              <FollowupStoryLink f={f} s={s} />{" "}
              <span>{n(s.tokens_with_pool_over)} of {n(s.tokens)}</span>
            </h2>
            {s.held.length === 0 ? <p class="none">None had a pool holding more than ${n(f.threshold_usd)}.</p> : (
              <table class="tokens">
                <thead>
                  <tr><th class="num">Order</th><th>Name</th><th>Symbol</th><th>Launched (UTC)</th><th>Links</th></tr>
                </thead>
                <tbody>
                  {s.held.map((t) => (
                    <tr>
                      <td class="num">{nth(t.position)}</td>
                      <td>{t.name === null ? <span class="withheld">name withheld</span> : <bdi>{t.name}</bdi>}</td>
                      <td class="mono">{t.symbol}</td>
                      <td class="mono">{hms(t.launched_at)}</td>
                      <td class="links">
                        <a href={`https://solscan.io/token/${t.mint}`} rel="nofollow noopener" aria-label={`Explorer: ${t.name ?? t.symbol ?? "token"}`}>Explorer</a>
                        <a href={poolHref(t.pool)} rel="nofollow noopener" aria-label={`GeckoTerminal: ${t.name ?? t.symbol ?? "token"}`}>GeckoTerminal</a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        ))}
      </main>
      <Footer p={p} />
    </Layout>
  );
};

export const StoryPage: FC<{ p: Published; s: Story; around?: Around; image?: string }> = ({ p, s, around, image }) => {
  const e = p.edition;
  // The first names, and every name the front page prints, so its counts can be found here.
  const front = new Set(frontNames(s).map((v) => v.key));
  const listed = s.variants.filter((v, i) => i < NAMES_SHOWN || front.has(v.key));
  const all = allStories(e);
  const at = all.indexOf(s);
  const [prev, next] = [all[at - 1], all[at + 1]];
  const onDial = e.stories.includes(s);
  const peak = storyPeak(s);
  return (
    <Layout
      title={`${s.headline} The Long Tail Times`}
      // A link preview shows no news, so a death-word story's preview leaves its theme out.
      {...(hasDeathWord(s.theme) ? { shareTitle: `The Long Tail Times, No. ${e.edition_number}, story ${s.rank}` } : { description: s.headline })}
      image={image}
    >
      <Masthead p={p} compact around={around} note={e.regulars?.includes(s) ? "Regular" : `Story ${s.rank} of ${e.stories.length}`} />
      <main class="story" id="main" style={`--c:${SIGNALS[s.rank - 1] ?? "var(--steel)"};--name:${nameColor(s.rank)}`}>
        <nav class="story-nav" aria-label={`No. ${e.edition_number}`}>
          <a href={`/edition/${e.edition_date}`}>‹ Front page of No. {e.edition_number}</a>
          <span>
            {prev && <a rel="prev" href={storyHref(p, prev)}>‹ Story {prev.rank}</a>}
            {next && <a rel="next" href={storyHref(p, next)}>Story {next.rank} ›</a>}
          </span>
        </nav>
        <div class="story-top">
          <div class="lede">
            <h1><Parts s={s} /></h1>
            <Timeline
              times={s.tokens.map((t) => t.launched_at)}
              marks={(s.news ?? []).map((x) => ({ at: x.posted_at, label: `${x.source ?? "news"}: ${x.title}` }))}
            />
          </div>
          {onDial && (
            <Dial
              stories={e.stories} hourly={e.numbers.hourly_utc ?? storyHours(e.stories)} href={(x) => storyHref(p, x)} storiesOnly={!e.numbers.hourly_utc} only={s.rank}
              label={`This story's spray on the day's dial, 00:00 at the top, aimed at its busiest hour, ${hh(peak.hour)} to ${hh(peak.hour + 1)} UTC. The other stories are dimmed.`}
              caption="This story on the day's dial. The other stories are dimmed."
            />
          )}
        </div>
        <p class="summary">{summary(s, e)}</p>
        <Cite p={p} s={s} />
        {s.variants.length > 1 && (
          <p class="spellings">
            <span class="said">{s.word ? "Names in this story: " : "Spellings: "}</span>
            {listed.map((v, i) => <><span class="n"><bdi>{v.example}</bdi> <span class="num">{n(v.count)}</span>{i < listed.length - 1 && "\u00a0·"}</span>{" "}</>)}
            {s.variants.length > listed.length && <span class="said">and {n(s.variants.length - listed.length)} more</span>}
          </p>
        )}
        {s.clues && (
          <section class="clues">
            <h2>Clues</h2>
            {s.clues.web && (
              <>
                <h3>Found by web search</h3>
                <ol>
                  <li>
                    <a href={s.clues.web.url} rel="nofollow noopener">{s.clues.web.title}<Out /></a>
                    <span class="src">{s.clues.web.source}{s.clues.web.published && `, ${shortDate(s.clues.web.published)}`}</span>
                  </li>
                </ol>
              </>
            )}
            {s.clues.listed && (
              <>
                <h3>Already listed on CoinGecko</h3>
                <p>
                  <a href={coinHref(s.clues.listed.id)} rel="nofollow noopener"><bdi>{s.clues.listed.name}</bdi> ({s.clues.listed.symbol})<Out /></a>{" "}
                  has the story's most common name and symbol, on an address none of its tokens has.
                </p>
              </>
            )}
            {s.clues.spelled && (
              <>
                <h3>Spelled out</h3>
                <ul>
                  {s.clues.spelled.names.map((v) => (
                    <li>{spelledOf(s.clues!.spelled!, v.count)} <SpeltName v={v} />.</li>
                  ))}
                </ul>
              </>
            )}
            {s.clues.x_posts.length > 0 && (
              <>
                <h3>Posts on X its tokens link to</h3>
                <ol>
                  {s.clues.x_posts.map((x) => (
                    <li>
                      <a href={x.url} rel="nofollow noopener">{byline(x)}, {shortDate(x.posted_at.slice(0, 10))}, {hm(x.posted_at)} UTC<Out /></a>
                      <span class="src">{linkers(x, s.clues!.looked_up)} it. Posted {postGap(x)}.</span>
                    </li>
                  ))}
                </ol>
              </>
            )}
            {clueCount(s) === 0 && (
              <p>
                None found: {looked(s.clues).web && "no page from a web search, "}{looked(s.clues).listed && "no coin CoinGecko lists with its name, "}
                no post on X by a public account among its tokens' links, and no headline in CoinGecko's news feed.
              </p>
            )}
            <p class="fine">
              Shown beside the tokens, not as their cause.{" "}
              {looked(s.clues).web && "The page is the one a web search by a model returned, with the title and date the search engine gives for it. "}
              {looked(s.clues).listed && "A listed coin is the first CoinGecko's search gives with the same name and symbol. "}
              {s.clues.spelled && "A spelled-out name is one whose words' initials spell the story's symbol, among the day's tokens with that symbol. "}
              Links are read from CoinGecko's token info for the first token
              of each of the story's 40 most common names and symbols ({n(s.clues.looked_up)} tokens checked). A post is named only when a
              model judged its account a public figure or organisation and X gives that account as its author; its time is read
              from the post's id.
            </p>
          </section>
        )}
        {s.news && s.news.length > 0 && (
          <section class="news">
            <h2>In the news</h2>
            <ol>
              {s.news.map((x) => (
                <li>
                  <a href={x.url} rel="nofollow noopener">{x.title}<Out /></a>
                  <span class="src">{x.source}, {posted(x)}. {lag(x.before_first_seconds)}</span>
                </li>
              ))}
            </ol>
            <p class="fine">
              Headlines from CoinGecko's news feed that name this story's theme, chosen by a model to match the token names.
              They are shown beside the tokens, not as their cause.
            </p>
          </section>
        )}
        <TokenTable s={s} />
      </main>
      <Footer p={p} />
    </Layout>
  );
};

/** R15: how many tokens used a word in their name, on each published day. */
export const Search: FC<{ q?: string; word?: string; days?: WordDay[]; note?: string }> = ({ q = "", word, days, note }) => {
  const max = Math.max(1, ...(days ?? []).map((d) => d.count ?? 0));
  return (
    <Layout title={word ? `"${word}" in token names · The Long Tail Times` : "Search · The Long Tail Times"}>
      <Masthead compact />
      <main class="prose search-page" id="main">
        <h1>Words in token names</h1>
        <form class="search" action="/search" method="get" role="search">
          <label for="w">How many tokens used a word in their name, day by day</label>
          <input id="w" name="w" type="search" value={q} maxlength={40} autocomplete="off" spellcheck={false} required />
          <button type="submit">Count</button>
        </form>
        {note && <p class="note">{note}</p>}
        {word && days && (days.length ? (
          <table class="word-days">
            <caption>Tokens with “{word}” in their name, by the UTC day they launched</caption>
            <thead><tr><th scope="col">Launched</th><th scope="col">Edition</th><th scope="col">Tokens</th></tr></thead>
            <tbody>
              {days.map((d) => (
                <tr>
                  <td>{shortDate(d.covers)}</td>
                  <td><a href={`/edition/${d.edition_date}`}>No. {d.edition_number}</a></td>
                  <td class="c">
                    {d.count === null
                      ? <span class="later">not counted yet</span>
                      : <>{d.count > 0 && <span class="bar" style={`--w:${f1((100 * d.count) / max)}%`} />}{n(d.count)}</>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p>No editions yet.</p>)}
        <p class="fine">
          A token counts on the UTC day its first pool was created, if its name uses the word as the paper reads names: lowercased,
          without accents, punctuation, emoji or the words coin, token and official, and with a coin or token glued to the end taken
          off, so QuantumCoin counts for quantum. Names on the blocklist or flagged by CoinGecko's is_nsfw are left out, and words on
          the blocklist are not counted. A story's count can differ, since a story also takes in names one typing slip away.
        </p>
      </main>
      <Footer here="/search" />
    </Layout>
  );
};

export const Archive: FC<{ entries: ArchiveEntry[] }> = ({ entries }) => (
  <Layout title="Archive · The Long Tail Times">
    <Masthead compact />
    <main class="prose archive-page" id="main">
      <h1>Archive</h1>
      {entries.length ? (
        <ol class="archive">
          {entries.map((a) => (
            <li>
              <a href={`/edition/${a.edition_date}`}>
                <img src={`/edition/${a.edition_date}/dial.svg`} alt="" width="240" height="240" loading="lazy" />
                <span class="no">No. {a.edition_number} · {longDate(a.edition_date)}</span>
                {a.covers && <span class="of">Launches of {dayMonth(a.covers)}, UTC</span>}
                {a.lead && !hasDeathWord(a.lead) && <span class="lead">{a.lead}</span>}
              </a>
            </li>
          ))}
        </ol>
      ) : <p>No editions yet. The first is published after its UTC day ends.</p>}
    </main>
    <Footer here="/archive" />
  </Layout>
);

export const Method: FC<{ p: Published | null }> = ({ p }) => {
  const m = p?.edition.method;
  return (
    <Layout title="Method · The Long Tail Times">
      <Masthead compact />
      <main class="prose" id="main">
        <h1>Method</h1>
        <h2>What counts</h2>
        <p>
          Each edition covers one UTC day of new tokens on Solana, read from CoinGecko's onchain feed of new pools.
          A token counts once, on the day its first pool was created. That is the day it launched, which is not always the day it was minted.
        </p>
        <h2>How names become stories</h2>
        <p>
          Names are lowercased and stripped of accents, punctuation, emoji and the words coin, token and official.
          Names that match exactly after that, or differ by one typing slip, form a story. A story needs {m?.min_story_tokens ?? 5} or more tokens.
          Stories are ranked by token count.
        </p>
        <h2>Headlines</h2>
        <p>
          Headlines state counts, themes and times only. The time in a headline is the shortest span that holds half of the
          story's tokens. Editions No. 1 to 3 gave the time from the first launch to the last.
        </p>
        <h2>Reading the front page</h2>
        <p>
          The front page draws the day as a dial: 24 hours clockwise, with 00:00 UTC at the top. Each story is a spray of tracks
          from the centre, pointing to the hour in which most of its tokens launched. A wider, denser spray means more tokens,
          not a longer run: one track stands for the same number of tokens in every story, and the note beside the dial gives
          that number. Where two sprays would overlap, the lower-ranked one is moved aside by up to two hours, and the note says
          by how much. The five largest stories carry a label and the others carry their rank. The red bars on the rim count
          launches per hour: all of the day's launches when the edition records them, otherwise the tokens in its front-page stories.
        </p>
        <p>
          Under the stories, the first number counts every story of the day, not only those on the front page. The second is
          the share of the day's tokens that belong to a story. Names left out are those on the blocklist, those CoinGecko
          flags as NSFW, and those with no letters or digits.
        </p>
        <p>
          Each story is also set against the day before: New means it was not a story then, and Day 2 or later counts the days
          running that it has been one. A story on 4 days running moves to the regulars strip.
        </p>
        <h2>The follow-up</h2>
        <p>
          The follow-up looks again at the lead story of the edition before. While the new edition is being published, each of
          that story's tokens' pools is looked up on CoinGecko, and a token counts when one of its pools holds more than $5,000.
          A launchpad pool that nobody has traded already reports about $1,000 to $3,000, so the line sits above that.
        </p>
        <h2>Images</h2>
        <p>
          From No. 4, each front-page story shows the images of its first tokens launched, up to eight different ones; a copy
          of an image already shown is skipped. While the edition is being published, the images are fetched from GeckoTerminal
          and Claude (Sonnet) looks at them. It passes only those free of sexual content, violence, hate symbols, drugs, children,
          photographs of real people and offensive text, and anything it is unsure of is left out. A drawing of a public figure
          may pass; a photograph of anyone does not. Each image that passes is
          copied as an 80-pixel PNG named by its SHA-256, which the edition records, so the anchored hash covers the images too.
        </p>
        <h2>Before an edition is published</h2>
        <p>
          A validator rebuilds the edition from the database
          and re-counts every number with its own queries. An edition that fails is not published. Names on a blocklist of slurs,
          sexual terms, violence and death are left out before anything is shown.
        </p>
        <h2>Search</h2>
        <p>
          <a href="/search">Search</a> counts, for any word, the tokens that used it in their name on each published day. The counts are
          saved when an edition is published, from the same tokens as the edition, after the blocklist and the is_nsfw flags.
        </p>
        <h2>Checking an edition</h2>
        <p>
          Published editions never change. Each edition's SHA-256 is written to Solana in a memo transaction,
          so anyone can download the edition data, hash it and compare. Mistakes are listed on the <a href="/corrections">corrections page</a>.
        </p>
        <h2>Collecting an edition</h2>
        <p>
          Collecting closed when the paper stopped publishing. Until then the latest edition could be collected as a Solana
          collectible, a Metaplex Core asset that its holder may keep, send or sell, until the next one was published. An
          edition's collect page gives the number of copies made. One wallet could hold one copy of an edition.
        </p>
        <p>
          From No. 4, copies are numbered within their edition, and the number is part of the copy's name on Solana. Each
          new copy took the lowest number not in use. Copies 1 to {FIRST_PRINTING} are the first printing. A reservation
          whose transaction was never sent gave its number back to the next reader, so an edition's numbers can have gaps.
          A copy cost about 0.003 SOL: Solana's storage rent and network fee, and the Metaplex protocol's
          fee for making the asset. The paper paid that for the first copies of each edition, at most three a day from one
          network, and never charged for a copy. If a copy is sold on, the collection asks for {ROYALTY_PERCENT}% of the
          sale, paid to the wallet that funded the free copies.
        </p>
        {m && (
          <>
            <h2>Details from the latest edition</h2>
            <p>The method as the edition's own data records it.</p>
            <dl class="facts">
              <dt>Counted</dt><dd>{m.unit}</dd>
              <dt>Near matches</dt><dd>{m.near_exact}</dd>
              {m.themes && <><dt>Themes</dt><dd>{m.themes}</dd></>}
              {m.death_names && <><dt>Deaths</dt><dd>{m.death_names}.</dd></>}
              {m.nsfw && <><dt>NSFW flag</dt><dd>{m.nsfw}.</dd></>}
              {m.news && <><dt>News</dt><dd>{m.news.rule}. Chosen by {m.news.chosen_by}.</dd></>}
              {m.headline_window && <><dt>Headline time</dt><dd>{m.headline_window}.</dd></>}
              {m.compare && <><dt>Day to day</dt><dd>{m.compare}.</dd></>}
              {m.followup && <><dt>Follow-up</dt><dd>{m.followup}.</dd></>}
              {m.names && <><dt>Names</dt><dd>{m.names}.</dd></>}
              {m.searched && <><dt>Searched</dt><dd>{m.searched}.</dd></>}
              {m.trending && <><dt>Trending</dt><dd>{m.trending}.</dd></>}
              {m.images && <><dt>Images</dt><dd>{m.images}.</dd></>}
              {m.clues && <><dt>Clues</dt><dd>{m.clues}.</dd></>}
              <dt>Ranking</dt><dd>{m.rank}</dd>
              <dt>Collection began</dt><dd>{m.collection_started.replace("T", " ").replace("Z", " UTC")}</dd>
              <dt>Blocklist SHA-256</dt><dd class="mono">{m.blocklist_sha256}</dd>
              <dt>Tokens with a CoinGecko coin page</dt><dd>{n(m.with_coingecko_coin_id)}, probably older tokens with a new pool</dd>
            </dl>
            <h2>Where the day's tokens first appeared</h2>
            <table class="dex">
              <tbody>
                {Object.entries(m.first_dex).map(([dex, count]) => <tr><td>{dex}</td><td class="num">{n(count)}</td></tr>)}
              </tbody>
            </table>
          </>
        )}
      </main>
      <Footer here="/method" />
    </Layout>
  );
};

export const Corrections: FC<{ items: Correction[] }> = ({ items }) => (
  <Layout title="Corrections · The Long Tail Times">
    <Masthead compact />
    <main class="prose" id="main">
      <h1>Corrections</h1>
      {items.length ? (
        <ul class="corrections">
          {items.map((c) => (
            <li><a href={`/edition/${c.edition_date}`}>{longDate(c.edition_date)}</a>: {c.what} <span class="fine">Noted {c.noted_at.slice(0, 10)}.</span></li>
          ))}
        </ul>
      ) : (
        <p>
          No corrections so far. A mistake found in a published edition is listed here with its date. The edition itself is
          never changed, because its hash is anchored on Solana.
        </p>
      )}
    </main>
    <Footer here="/corrections" />
  </Layout>
);

/** Collect this edition (R13): the page's script (collect.js) finds the reader's wallets, asks
 * the action for the copy's transaction, and has the wallet sign and send it. action: the
 * action's own description, as a Blink client would show it. page: this page's absolute URL,
 * for the links that open it in a wallet app's browser. */
export const CollectPage: FC<{
  p: Published; page: string; image: string; free: boolean;
  action: { title: string; description: string; label: string; disabled?: boolean; error?: { message: string } };
}> = ({ p, page, image, free, action }) => {
  const e = p.edition;
  const ref = encodeURIComponent(new URL(page).origin);
  return (
    <Layout title={`Collect No. ${e.edition_number} · The Long Tail Times`} shareTitle={`Collect ${action.title}`} description={action.description} image={image}>
      <Masthead p={p} compact />
      <main class="prose collect-page" id="main">
        <h1>Collect No. {e.edition_number}</h1>
        <a href={`/edition/${e.edition_date}`}>
          <img class="card" src={`/edition/${e.edition_date}/card.png`} width="1200" height="630" alt={`The front page of No. ${e.edition_number}, ${longDate(e.edition_date)}`} />
        </a>
        <p>{action.description}</p>
        {action.disabled ? <p class="refused">{action.error?.message}</p> : (
          <>
            <div class="collect-box" data-collect="" data-date={e.edition_date} data-label={free ? "Collect free with" : "Collect with"} hidden>
              <div class="wallets" data-wallets=""></div>
              <p class="fine" data-none="" hidden>
                No Solana wallet found in this browser. Install a wallet extension, or open this page in a wallet app's browser:{" "}
                <a href={`https://phantom.app/ul/browse/${encodeURIComponent(page)}?ref=${ref}`} rel="noopener">Phantom</a>,{" "}
                <a href={`https://solflare.com/ul/v1/browse/${encodeURIComponent(page)}?ref=${ref}`} rel="noopener">Solflare</a>.
              </p>
              <div class="out" data-out="" role="status" aria-live="polite"></div>
            </div>
            <noscript><p class="refused">Collecting needs JavaScript and a Solana wallet.</p></noscript>
            <script type="module" src="/collect.js"></script>
          </>
        )}
      </main>
      <Footer />
    </Layout>
  );
};

/** what: the thing that is missing, as a sentence. */
export const NotFound: FC<{ what?: string }> = ({ what }) => (
  <Layout title="Not found · The Long Tail Times">
    <Masthead compact />
    <main class="prose" id="main">
      <h1>No such page.</h1>
      <p>{what ?? "Nothing is published at this address."} The <a href="/archive">archive</a> lists every edition, and the <a href="/">front page</a> is the latest.</p>
    </main>
    <Footer />
  </Layout>
);

export const Failed: FC = () => (
  <Layout title="Not available · The Long Tail Times">
    <Masthead compact />
    <main class="prose" id="main">
      <h1>This page could not be built.</h1>
      <p>The paper could not read its editions just now. Published editions are not affected. Try again in a minute.</p>
    </main>
    <Footer />
  </Layout>
);
