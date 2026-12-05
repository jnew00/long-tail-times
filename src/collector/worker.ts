/** The collector Worker: a new-pools poll every five minutes, a news poll every 30 minutes. */
import type { Db } from "../db/types.ts";
import { api } from "./feed.ts";
import { pollNews } from "./news.ts";
import { acquire, poll, release } from "./poll.ts";

export const NEWS_CRON = "15,45 * * * *";

interface Env {
  DB: Db;
  CG_API_KEY: string;
  CG_API_PLAN?: string;
}

export default {
  async scheduled(controller: { cron: string }, env: Env): Promise<void> {
    if (!env.CG_API_KEY) throw new Error("CG_API_KEY is not set");
    if (controller.cron === NEWS_CRON) {
      // /news is on paid plans only; a demo key collects no news.
      if (env.CG_API_PLAN === "demo") return;
      const r = await pollNews(env.DB, api(env.CG_API_KEY, env.CG_API_PLAN));
      console.log(`news: ${r.pages} pages, ${r.newItems} new headlines${r.note ? `  [${r.note}]` : ""}`);
      return;
    }
    const holder = crypto.randomUUID();
    if (!(await acquire(env.DB, holder))) {
      console.log("poll skipped: the previous poll still holds the lease");
      return;
    }
    try {
      const r = await poll(env.DB, api(env.CG_API_KEY, env.CG_API_PLAN));
      console.log(`poll: ${r.pages} pages, ${r.newPools} new pools, ${r.newTokens} new tokens${r.note ? `  [${r.note}]` : ""}`);
    } finally {
      await release(env.DB, holder);
    }
  },
};
