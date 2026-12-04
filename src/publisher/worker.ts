/** The publisher Worker: one run of the daily publish job every ten minutes (see job.ts). */
import blocklistText from "../../builder/blocklist.txt";
import { Blocklist } from "../builder/blocklist.ts";
import type { Db } from "../db/types.ts";
import { api } from "../collector/feed.ts";
import { claudeAsk } from "../news/claude.ts";
import { runOnce, type Store } from "./job.ts";
import { rpc, signer } from "./solana.ts";

interface Env {
  DB: Db;
  EDITIONS: Store;
  CG_API_KEY?: string;
  CG_API_PLAN?: string;
  ANTHROPIC_API_KEY?: string;
  SOLANA_SECRET_KEY?: string;
  SOLANA_RPC?: string;
  DRY_RUN?: string;
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const result = await runOnce({
      db: env.DB,
      store: env.EDITIONS,
      blocklist: await Blocklist.fromText(blocklistText),
      cg: env.CG_API_KEY ? api(env.CG_API_KEY, env.CG_API_PLAN) : null,
      ask: env.ANTHROPIC_API_KEY ? claudeAsk(env.ANTHROPIC_API_KEY) : null,
      solana: env.SOLANA_SECRET_KEY && env.SOLANA_RPC
        ? { rpc: rpc(env.SOLANA_RPC), signer: await signer(env.SOLANA_SECRET_KEY) }
        : null,
      dryRun: env.DRY_RUN !== "false",
    });
    console.log(result);
  },
};
