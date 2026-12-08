/** Choose which saved headlines go beside the day's front-page stories, and save the choice
 * in news_links before the edition is built. The model only chooses among candidates. */
import type { Db } from "../db/types.ts";
import { deathWords, type Blocklist } from "../builder/blocklist.ts";
import * as db from "../builder/db.ts";
import { FRONT_PAGE_STORIES, analyse, checkKeep, checkReady, earlierDays, frontPageCandidates } from "../builder/edition.ts";
import { candidates, newsTerm, NEWS_PER_STORY } from "./match.ts";

export interface Candidate extends db.NewsRow {
  id: number;
}

export interface StoryForPick {
  rank: number;
  root_key: string;
  theme: string;
  count: number;
  death: boolean; // the name has a death word: only a headline reporting the death will do
  names: [name: string, count: number][];
  first_launch: string;
  last_launch: string;
  candidates: Candidate[];
}

/** Given the stories, return the chosen candidate ids per story rank and the model that chose. */
export type Ask = (stories: StoryForPick[]) => Promise<{
  model: string;
  picks: { rank: number; ids: number[] }[];
  usage?: { input_tokens: number; output_tokens: number };
}>;

/** The front-page stories, as the builder ranks them, each with its candidate headlines. */
export async function storiesForPick(conn: Db, day: db.Day, blocklist: Blocklist, keep = FRONT_PAGE_STORIES): Promise<StoryForPick[]> {
  checkKeep(keep);
  await checkReady(conn, day); // the same complete day the build will read
  const death = deathWords(blocklist);
  const a = analyse(await db.tokensForDay(conn, day), blocklist, await db.nsfwHidden(conn));
  const news = await db.newsForDay(conn, day);
  let id = 0;
  return frontPageCandidates(a.stories, keep, blocklist, await earlierDays(conn, day), await db.droppedStories(conn, day)).map((s, i) => ({
    rank: i + 1,
    root_key: s.root_key,
    theme: s.theme!,
    count: s.count,
    death: death.hit(s.theme) !== null,
    names: s.variants.slice(0, 10).map((v) => [v.example, v.count] as [string, number]),
    first_launch: db.iso(s.tokens[0].launched),
    last_launch: db.iso(s.tokens[s.tokens.length - 1].launched),
    candidates: candidates(news, newsTerm(s, blocklist), blocklist).map((n) => ({ ...n, id: ++id })),
  }));
}

/** Choose and save. Replaces an earlier choice for the day unless its edition is published
 * (the database refuses that). Returns what was saved. */
export async function pickNews(conn: Db, day: db.Day, blocklist: Blocklist, ask: Ask, keep = FRONT_PAGE_STORIES, now = new Date()) {
  const stories = (await storiesForPick(conn, day, blocklist, keep)).filter((s) => s.candidates.length);
  let model = "none (no candidates)";
  const links: { story_key: string; urls: string[] }[] = [];
  if (stories.length) {
    const answer = await ask(stories);
    model = answer.model;
    const death = deathWords(blocklist);
    for (const s of stories) {
      const ids = new Set(answer.picks.filter((p) => p.rank === s.rank).flatMap((p) => p.ids));
      let chosen = s.candidates.filter((c) => ids.has(c.id)).slice(0, NEWS_PER_STORY); // in posting order
      // A story row prints its first headline, and a death-word story is shown only if that one
      // reports the death, so its death reports go first.
      if (s.death) chosen = [...chosen.filter((c) => death.hit(c.title)), ...chosen.filter((c) => !death.hit(c.title))];
      if (chosen.length) links.push({ story_key: s.root_key, urls: chosen.map((c) => c.url) });
    }
  }
  const candidateCount = stories.reduce((n, s) => n + s.candidates.length, 0);
  await conn.batch([
    conn.prepare("DELETE FROM news_links WHERE covers = ?").bind(day),
    conn.prepare("DELETE FROM news_picks WHERE covers = ?").bind(day),
    conn.prepare("INSERT INTO news_picks (covers, chosen_by, chosen_at, stories, candidates, stories_kept) VALUES (?,?,?,?,?,?)")
      .bind(day, model, db.iso(now), stories.length, candidateCount, keep),
    ...links.flatMap((l) => l.urls.map((url, i) =>
      conn.prepare("INSERT INTO news_links VALUES (?,?,?,?)").bind(day, l.story_key, i + 1, url))),
  ]);
  return { model, stories: stories.length, candidates: candidateCount, links };
}
