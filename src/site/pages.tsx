import type { FC } from "hono/jsx";
import { type ArchiveEntry, type Around, type Correction, type Edition, type News, type Published, type Story, type WordDay, frontNames, storyHourly, storyPeak } from "./data.ts";
import { hasDeathWord } from "./death.ts";
import { Footer, Layout, Masthead, asset } from "./layout.tsx";
import { Timeline } from "./timeline.tsx";
import { Dial, SIGNALS, aims, storyColor, storyHours, tokensPerTrack } from "./dial.tsx";
import { dayMonth, duration, hm, hms, longDate, n, pct, shortDate, shortDuration } from "./format.ts";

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

/** A front-page story's key to the dial, its most common names and its busiest hour, the
 * figures its page gives. deg: where its spray points on the dial. */
const Context: FC<{ s: Story; deg: number }> = ({ s, deg }) => {
  const names = frontNames(s);
  const peak = storyPeak(s);
  const color = storyColor(s.rank);
  return (
    <p class="context">
      {names.length > 0 && (
        <span class="names">{names.map((v, i) => <>{i > 0 && "\u00a0· "}<span class="n">{v.example} <span class="c">{n(v.count)}</span></span></>)}</span>
      )}
      <span class="peak">
        <Needle color={color} deg={deg} /><Spark s={s} color={color} />
        {n(peak.tokens)} in its busiest hour, <span class="t">{hh(peak.hour)}–{hh(peak.hour + 1)} UTC</span>
      </span>
    </p>
  );
};

/** A front-page story's first token images, in launch order, each named for its token. */
const Strip: FC<{ s: Story }> = ({ s }) => {
  if (!s.images?.length) return null;
  const names = new Map(s.tokens.map((t) => [t.mint, t.name ?? t.symbol ?? ""]));
  return (
    <ul class="strip" aria-label={`Images of the first ${s.theme} tokens`}>
      {s.images.map((im) => {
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

/** A saved headline in the outlet's own words, credited, with its time beside the tokens'. */
const Wire: FC<{ x: News; theme: string; small?: boolean }> = ({ x, theme, small }) => (
  <article class={small ? "wire small" : "wire"}>
    <p class="source">{x.source ?? "News"} · {hm(x.posted_at)}{small && <span class="gap"><span class="sep"> · </span>{gap(x, theme)}</span>}</p>
    <h3><a href={x.url} rel="nofollow noopener">{x.title}</a></h3>
    {!small && <p class="gap">{gap(x, theme)}</p>}
  </article>
);

/** Stories that launched within a few hours show their times. */
const BRIEF_MINUTES = 6 * 60;

export const Front: FC<{ p: Published; around?: Around; image?: string }> = ({ p, around, image }) => {
  const e = p.edition;
  const [lead, ...rest] = e.stories;
  const num = e.numbers;
  const busy = num.busiest_hour_utc.hour;
  const leftOut = e.filtered.blocklisted + (e.filtered.nsfw ?? 0) + e.filtered.unnamed;
  const hourly = num.hourly_utc;
  const perTrack = tokensPerTrack(e.stories);
  const dirs = aims(e.stories).map((a) => a.centre);
  const f = e.followup;
  const sr = e.searched;
  const rimNote = hourly ? "the red rim, all launches per hour" : `the red rim, tokens in these ${e.stories.length} stories per hour`;
  const dialLabel = `The day's stories as sprays of tracks from the centre, 00:00 at the top, each aimed at the story's busiest hour, one track per ${perTrack} tokens; ${rimNote}.`;
  return (
    <Layout title={`The Long Tail Times, No. ${e.edition_number}`} description={e.stories.find((s) => !hasDeathWord(s.theme))?.headline} image={image}>
      <Masthead p={p} around={around} />
      <main class="front">
        <section class="event">
          <div class="tally">
            <h1 class="count"><span class="figure">{n(num.tokens_seen)}</span> <span class="unit">tokens launched</span></h1>
            <div class="tally-rule" aria-hidden="true" />
            {lead
              ? <h2 class="lead-head"><a href={storyHref(p, lead)}>{lead.headline}</a></h2>
              : <h2 class="lead-head">No theme reached {e.method.min_story_tokens} tokens.</h2>}
            {lead && <Run s={lead} e={e} />}
            {lead && <Context s={lead} deg={dirs[0]} />}
            {lead && <Strip s={lead} />}
            {hourly
              ? <a class="busiest" href="#hours">Busiest {hh(busy)}–{hh(busy + 1)} UTC</a>
              : <p class="busiest">Busiest {hh(busy)}–{hh(busy + 1)} UTC</p>}
            <p class="key">Each spray points to its story's busiest hour, one track per {perTrack === 1 ? "token" : `${perTrack} tokens`}. Red rim: {hourly ? "all launches" : `tokens in these ${e.stories.length} stories`} per hour.</p>
          </div>
          <Dial stories={e.stories} hourly={hourly ?? storyHours(e.stories)} href={(s) => storyHref(p, s)} label={dialLabel} />
        </section>
        {hourly && (
          <ol class="hours" id="hours" aria-label="Launches per hour, UTC">
            {hourly.map((c, i) => (
              <li class={i === busy ? "peak" : undefined}><span class="h">{hh(i)}</span> <span class="c">{n(c)}</span></li>
            ))}
          </ol>
        )}
        {lead?.news && lead.news.length > 0 && (
          <section class="wires" aria-label={`Headlines naming ${lead.theme}`}>
            {lead.news.slice(0, 3).map((x) => <Wire x={x} theme={lead.theme} />)}
          </section>
        )}
        {rest.length > 0 && (
          <ol class="stories" start={2} style={`--rows:${Math.ceil(rest.length / 2)}`}>
            {rest.map((s, i) => (
              <li class={i % Math.ceil(rest.length / 2) === 0 ? "top" : undefined} data-rank={s.rank} style={`--c:${storyColor(s.rank)}`}>
                <h3><a href={storyHref(p, s)}>{s.headline}</a></h3>
                <Run s={s} e={e} />
                <Context s={s} deg={dirs[i + 1]} />
                <Strip s={s} />
                {s.news?.[0]
                  ? <Wire x={s.news[0]} theme={s.theme} small />
                  : s.window_minutes < BRIEF_MINUTES && <p class="span">{hm(s.first_launch)}–{hm(s.last_launch)} UTC</p>}
              </li>
            ))}
          </ol>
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
        {f && (
          <section class="followup" aria-label="Follow-up">
            <h2>Follow-up <span>the lead of No. {f.edition_number}, a day later</span></h2>
            <p class="figure"><b>{n(f.tokens_with_pool_over)}</b> of {n(f.tokens)}</p>
            <p class="text">
              tokens {hasDeathWord(f.theme)
                ? <>in <a href={`/edition/${f.edition_date}/story/1`}>that story</a></>
                : <>named for <a href={`/edition/${f.edition_date}/story/1`}>{f.theme}</a></>}, launched on {dayMonth(f.covers)}, had a
              pool holding more than ${n(f.threshold_usd)} when checked at {hm(f.checked_at)} UTC on {dayMonth(f.checked_at.slice(0, 10))}.
              <span class="fine"> {n(f.pools_checked)} pools checked.</span>
            </p>
          </section>
        )}
        {sr && (sr.coins.length > 0 || sr.categories.length > 0) && (
          <section class="searched" aria-label="Searched on CoinGecko">
            <h2>
              Searched and launched <span>the coins most searched on CoinGecko in the 24 hours to {hm(sr.taken_at)} UTC
              on {dayMonth(sr.taken_at.slice(0, 10))}, and the tokens launched on {dayMonth(e.covers)} under each one's name or symbol</span>
            </h2>
            {sr.coins.length > 0 && <ol>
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
          <div><dt>stories of {e.method.min_story_tokens} or more</dt><dd>{n(num.stories)}</dd></div>
          <div><dt>in any story</dt><dd>{pct(num.share_in_stories)}</dd></div>
          {num.most_copied.name && (
            <div class="copied"><dt>{n(num.most_copied.count)} times · most copied name</dt><dd>{num.most_copied.name}</dd></div>
          )}
          <div>
            <dt title={`${n(e.filtered.blocklisted)} failed the blocklist, ${n(e.filtered.nsfw ?? 0)} flagged NSFW, ${n(e.filtered.unnamed)} had no letters or digits`}>names left out</dt>
            <dd>{n(leftOut)}</dd>
          </div>
        </dl>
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
  return (
    <Layout
      title={`${s.headline} The Long Tail Times`}
      // A link preview shows no news, so a death-word story's preview leaves its theme out.
      {...(hasDeathWord(s.theme) ? { shareTitle: `The Long Tail Times, No. ${e.edition_number}, story ${s.rank}` } : { description: s.headline })}
      image={image}
    >
      <Masthead p={p} compact around={around} note={e.regulars?.includes(s) ? "Regular" : `Story ${s.rank} of ${e.stories.length}`} />
      <main class="story" style={`--c:${SIGNALS[s.rank - 1] ?? "var(--steel)"}`}>
        <h1>{s.headline}</h1>
        <Timeline
          times={s.tokens.map((t) => t.launched_at)}
          marks={(s.news ?? []).map((x) => ({ at: x.posted_at, label: `${x.source ?? "news"}: ${x.title}` }))}
        />
        <p class="summary">{summary(s, e)}</p>
        {s.variants.length > 1 && (
          <p class="spellings">
            {s.word ? "Names in this story: " : "Spellings: "}
            {listed.map((v, i) => <>{i > 0 && " · "}{v.example} <span class="num">{n(v.count)}</span></>)}
            {s.variants.length > listed.length && ` · and ${n(s.variants.length - listed.length)} more`}
          </p>
        )}
        {s.news && s.news.length > 0 && (
          <section class="news">
            <h3>In the news</h3>
            <ol>
              {s.news.map((x) => (
                <li>
                  <a href={x.url} rel="nofollow noopener">{x.title}</a>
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
        <table class="tokens">
          <caption>All {n(s.tokens.length)} tokens, in launch order</caption>
          <thead>
            <tr><th class="num">#</th><th>Name</th><th>Symbol</th><th>Launched (UTC)</th><th>DEX</th><th>Links</th></tr>
          </thead>
          <tbody>
            {s.tokens.map((t, i) => (
              <tr>
                <td class="num">{i + 1}</td>
                <td>{t.name}</td>
                <td class="mono">{t.symbol}</td>
                <td class="mono">{hms(t.launched_at)}</td>
                <td>{t.dex}</td>
                <td class="links">
                  <a href={`https://solscan.io/token/${t.mint}`} rel="nofollow noopener">Explorer</a>
                  {t.pool && <a href={`https://www.geckoterminal.com/solana/pools/${t.pool}`} rel="nofollow noopener">GeckoTerminal</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
      <main class="prose search-page">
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
      <Footer />
    </Layout>
  );
};

export const Archive: FC<{ entries: ArchiveEntry[] }> = ({ entries }) => (
  <Layout title="Archive · The Long Tail Times">
    <Masthead compact />
    <main class="prose archive-page">
      <h1>Archive</h1>
      {entries.length ? (
        <ol class="archive">
          {entries.map((a) => (
            <li>
              <a href={`/edition/${a.edition_date}`}>
                <img src={`/edition/${a.edition_date}/dial.svg`} alt={`The dial of No. ${a.edition_number}`} width="240" height="240" loading="lazy" />
                <span class="no">No. {a.edition_number}, {longDate(a.edition_date)}</span>
              </a>
              {a.lead && !hasDeathWord(a.lead) && <p>{a.lead}</p>}
            </li>
          ))}
        </ol>
      ) : <p>No editions yet.</p>}
    </main>
    <Footer />
  </Layout>
);

export const Method: FC<{ p: Published | null }> = ({ p }) => {
  const m = p?.edition.method;
  return (
    <Layout title="Method · The Long Tail Times">
      <Masthead compact />
      <main class="prose">
        <h1>Method</h1>
        <p>
          Each edition covers one UTC day of new tokens on Solana, read from CoinGecko's onchain feed of new pools.
          A token counts once, on the day its first pool was created. That is the day it launched, which is not always the day it was minted.
        </p>
        <p>
          Names are lowercased and stripped of accents, punctuation, emoji and the words coin, token and official.
          Names that match exactly after that, or differ by one typing slip, form a story. A story needs {m?.min_story_tokens ?? 5} or more tokens.
          Stories are ranked by token count.
        </p>
        <p>
          The time in a headline is the shortest span that holds half of the story's tokens. Editions No. 1 to 3 gave the time
          from the first launch to the last. Each story is also set against the day before: New means it was not a story then,
          and Day 2 or later counts the days running that it has been one. A story on 4 days running moves to the regulars strip.
        </p>
        <p>
          The follow-up looks again at the lead story of the edition before. While the new edition is being published, each of
          that story's tokens' pools is looked up on CoinGecko, and a token counts when one of its pools holds more than $5,000.
          A launchpad pool that nobody has traded already reports about $1,000 to $3,000, so the line sits above that.
        </p>
        <p>
          From No. 4, each front-page story shows the images of its first tokens launched, up to eight different ones; a copy
          of an image already shown is skipped. While the edition is being published, the images are fetched from GeckoTerminal
          and Claude (Sonnet) looks at them. It passes only those free of sexual content, violence, hate symbols, drugs, children,
          photographs of real people and offensive text, and anything it is unsure of is left out. A drawing of a public figure
          may pass; a photograph of anyone does not. Each image that passes is
          copied as an 80-pixel PNG named by its SHA-256, which the edition records, so the anchored hash covers the images too.
        </p>
        <p>
          Headlines state counts, themes and times only. Before an edition is published, a validator rebuilds it from the database
          and re-counts every number with its own queries. An edition that fails is not published. Names on a blocklist of slurs,
          sexual terms, violence and death are left out before anything is shown.
        </p>
        <p>
          <a href="/search">Search</a> counts, for any word, the tokens that used it in their name on each published day. The counts are
          saved when an edition is published, from the same tokens as the edition, after the blocklist and the is_nsfw flags.
        </p>
        <p>
          Published editions never change. Each edition's SHA-256 is written to Solana in a memo transaction,
          so anyone can download the edition data, hash it and compare. Mistakes are listed on the <a href="/corrections">corrections page</a>.
        </p>
        {m && (
          <>
            <h3>Details from the latest edition</h3>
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
              {m.images && <><dt>Images</dt><dd>{m.images}.</dd></>}
              <dt>Ranking</dt><dd>{m.rank}</dd>
              <dt>Collection began</dt><dd>{m.collection_started.replace("T", " ").replace("Z", " UTC")}</dd>
              <dt>Blocklist SHA-256</dt><dd class="mono">{m.blocklist_sha256}</dd>
              <dt>Tokens with a CoinGecko coin page</dt><dd>{n(m.with_coingecko_coin_id)}, probably older tokens with a new pool</dd>
            </dl>
            <h3>Where the day's tokens first appeared</h3>
            <table class="dex">
              <tbody>
                {Object.entries(m.first_dex).map(([dex, count]) => <tr><td>{dex}</td><td class="num">{n(count)}</td></tr>)}
              </tbody>
            </table>
          </>
        )}
      </main>
      <Footer />
    </Layout>
  );
};

export const Corrections: FC<{ items: Correction[] }> = ({ items }) => (
  <Layout title="Corrections · The Long Tail Times">
    <Masthead compact />
    <main class="prose">
      <h1>Corrections</h1>
      {items.length ? (
        <ul class="corrections">
          {items.map((c) => (
            <li><a href={`/edition/${c.edition_date}`}>{longDate(c.edition_date)}</a>: {c.what} <span class="fine">Noted {c.noted_at.slice(0, 10)}.</span></li>
          ))}
        </ul>
      ) : <p>No corrections so far.</p>}
    </main>
    <Footer />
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
      <main class="prose collect-page">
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
            <script type="module" src={asset("/collect.js")}></script>
          </>
        )}
      </main>
      <Footer />
    </Layout>
  );
};

export const NotFound: FC = () => (
  <Layout title="Not found · The Long Tail Times">
    <Masthead compact />
    <main class="prose"><h1>No such page.</h1><p><a href="/archive">See the archive</a>.</p></main>
    <Footer />
  </Layout>
);
