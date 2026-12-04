/** The collector Worker: one poll every two minutes, on a cron trigger. */
import type { Db } from "../db/types.ts";
import { api } from "./feed.ts";
import { acquire, poll, release } from "./poll.ts";

interface Env {
  DB: Db;
  CG_API_KEY: string;
  CG_API_PLAN?: string;
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    if (!env.CG_API_KEY) throw new Error("CG_API_KEY is not set");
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
