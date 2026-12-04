import type { FC } from "hono/jsx";
import type { ArchiveEntry, Correction, News, Published, Story } from "./data.ts";
import { Footer, Layout, Masthead } from "./layout.tsx";
import { Timeline } from "./timeline.tsx";
import { duration, hm, hms, longDate, n, pct, shortDate } from "./format.ts";

const NAMES_SHOWN = 12;

const posted = (x: News) => `${shortDate(x.posted_at.slice(0, 10))}, ${hm(x.posted_at)} UTC`;

/** "Posted 2 hours 10 minutes before the first of these tokens launched." */
function lag(seconds: number): string {
  if (Math.abs(seconds) < 60) return "Posted within a minute of the first of these tokens.";
  return `Posted ${duration(Math.abs(seconds))} ${seconds > 0 ? "before" : "after"} the first of these tokens launched.`;
}

const storyHref = (p: Published, s: Story) => `/edition/${p.edition.edition_date}/story/${s.rank}`;

/** Two sentences of times only, from the story's validated fields. */
const summary = (s: Story) =>
  `The first launched at ${hm(s.first_launch)} UTC and the latest at ${hm(s.last_launch)} UTC. ` +
  `The middle 80 percent launched within ${duration(s.span80_seconds)} of each other.`;

const label = (name: string | null, symbol: string | null) => `${name ?? "unnamed"}${symbol ? ` (${symbol})` : ""}`;

export const Front: FC<{ p: Published }> = ({ p }) => {
  const e = p.edition;
  const [lead, ...rest] = e.stories;
  const num = e.numbers;
  return (
    <Layout title={`The Long Tail Times, No. ${e.edition_number}`} description={lead?.headline}>
      <Masthead p={p} />
      <main class="front">
        {lead ? (
          <article class="lead">
            <p class="kicker">Lead story</p>
            <h2><a href={storyHref(p, lead)}>{lead.headline}</a></h2>
            <p class="summary">{summary(lead)}</p>
            {lead.news?.[0] && (
              <p class="in-news">
                <span class="label">In the news</span> <a href={lead.news[0].url} rel="nofollow noopener">{lead.news[0].title}</a>
                {" "}<span class="src">{lead.news[0].source}, {posted(lead.news[0])}. {lag(lead.news[0].before_first_seconds)}</span>
              </p>
            )}
            <dl class="bookends">
              <dt>First</dt>
              <dd>{label(lead.tokens[0].name, lead.tokens[0].symbol)}, {hm(lead.first_launch)} UTC</dd>
              <dt>Latest</dt>
              <dd>{label(lead.tokens.at(-1)!.name, lead.tokens.at(-1)!.symbol)}, {hm(lead.last_launch)} UTC</dd>
            </dl>
            <a class="more" href={storyHref(p, lead)}>All {n(lead.count)} tokens</a>
          </article>
        ) : (
          <article class="lead"><h2>No theme reached {e.method.min_story_tokens} tokens.</h2></article>
        )}
        <aside class="numbers">
          <h3>The day in numbers</h3>
          <dl>
            <dt>New tokens seen</dt><dd>{n(num.tokens_seen)}</dd>
            <dt>Stories of {e.method.min_story_tokens} or more</dt><dd>{n(num.stories)}</dd>
            <dt>Share in any story</dt><dd>{pct(num.share_in_stories)}</dd>
            {num.most_copied.name && <><dt>Most copied name</dt><dd>{num.most_copied.name}, {n(num.most_copied.count)} times</dd></>}
            <dt>Busiest hour</dt>
            <dd>{String(num.busiest_hour_utc.hour).padStart(2, "0")}:00 UTC, {n(num.busiest_hour_utc.tokens)} tokens</dd>
          </dl>
          <p class="fine">
            Left out: {n(e.filtered.blocklisted)} names that failed the blocklist,
            {e.filtered.nsfw ? ` ${n(e.filtered.nsfw)} that CoinGecko flags as NSFW,` : ""} and {n(e.filtered.unnamed)} with no letters or digits.
          </p>
        </aside>
        {rest.length > 0 && (
          <section class="stories">
            {rest.map((s) => (
              <article class="story-card">
                <p class="count">{n(s.count)}</p>
                <h3><a href={storyHref(p, s)}>{s.headline}</a></h3>
                {s.news?.[0] && (
                  <p class="in-news card">
                    <span class="label">In the news</span> <a href={s.news[0].url} rel="nofollow noopener">{s.news[0].title}</a>
                    {" "}<span class="src">{s.news[0].source}, {posted(s.news[0])}. {lag(s.news[0].before_first_seconds)}</span>
                  </p>
                )}
                <a class="more" href={storyHref(p, s)}>The list</a>
              </article>
            ))}
          </section>
        )}
        {e.backfilled && e.method.first_live_poll && (
          <p class="note">
            This edition was built from the feed's history: live collection began {shortDate(e.method.first_live_poll.slice(0, 10))} at {hm(e.method.first_live_poll)} UTC.
          </p>
        )}
      </main>
      <Footer p={p} />
    </Layout>
  );
};

export const StoryPage: FC<{ p: Published; s: Story }> = ({ p, s }) => {
  const e = p.edition;
  return (
    <Layout title={`${s.headline} The Long Tail Times`} description={s.headline}>
      <Masthead p={p} compact />
      <main class="story">
        <p class="kicker">
          <a href={`/edition/${e.edition_date}`}>No. {e.edition_number}, {longDate(e.edition_date)}</a> · Story {s.rank} of {e.stories.length}
        </p>
        <h2>{s.headline}</h2>
        <p class="summary">{summary(s)}</p>
        {s.variants.length > 1 && (
          <p class="spellings">
            {s.word ? "Names in this story: " : "Spellings: "}
            {s.variants.slice(0, NAMES_SHOWN).map((v, i) => <>{i > 0 && " · "}{v.example} <span class="num">{n(v.count)}</span></>)}
            {s.variants.length > NAMES_SHOWN && ` · and ${n(s.variants.length - NAMES_SHOWN)} more`}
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
        <Timeline
          times={s.tokens.map((t) => t.launched_at)}
          marks={(s.news ?? []).map((x) => ({ at: x.posted_at, label: `${x.source ?? "news"}: ${x.title}` }))}
        />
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

export const Archive: FC<{ entries: ArchiveEntry[] }> = ({ entries }) => (
  <Layout title="Archive · The Long Tail Times">
    <Masthead compact />
    <main class="prose">
      <h2>Archive</h2>
      {entries.length ? (
        <ol class="archive">
          {entries.map((a) => (
            <li>
              <a href={`/edition/${a.edition_date}`}>No. {a.edition_number}, {longDate(a.edition_date)}</a>
              {a.lead && <p>{a.lead}</p>}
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
        <h2>Method</h2>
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
          Headlines state counts, themes and times only. Before an edition is published, a validator rebuilds it from the database
          and re-counts every number with its own queries. An edition that fails is not published. Names on a blocklist of slurs,
          sexual terms, violence and death are left out before anything is shown.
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
      <h2>Corrections</h2>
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

export const NotFound: FC = () => (
  <Layout title="Not found · The Long Tail Times">
    <Masthead compact />
    <main class="prose"><h2>No such page.</h2><p><a href="/archive">See the archive</a>.</p></main>
    <Footer />
  </Layout>
);
