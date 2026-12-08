/** The publisher Worker: one run of the daily publish job every ten minutes (see job.ts). */
import blocklistText from "../../builder/blocklist.txt";
import { Blocklist } from "../builder/blocklist.ts";
import type { Db } from "../db/types.ts";
import { api } from "../collector/feed.ts";
import { claudeAsk } from "../news/claude.ts";
import { runOnce, type Store } from "./job.ts";
import { rpc, signer } from "./solana.ts";
import { THUMB_PX, claudeSee, type ImageStore } from "./images.ts";
import { claudeFind, claudeJudge } from "./clues.ts";
import type { Tokens } from "./post.ts";
import { thumbnail } from "../site/png.ts";
import wasm from "../../node_modules/@resvg/resvg-wasm/index_bg.wasm";

interface Env {
  DB: Db;
  EDITIONS: Store & ImageStore;
  CG_API_KEY?: string;
  CG_API_PLAN?: string;
  ANTHROPIC_API_KEY?: string;
  SOLANA_SECRET_KEY?: string;
  SOLANA_RPC?: string;
  DRY_RUN?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  X_TOKENS?: Tokens; // KV: the X refresh token
}

export default {
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const result = await runOnce({
      db: env.DB,
      store: env.EDITIONS,
      blocklist: await Blocklist.fromText(blocklistText),
      cg: env.CG_API_KEY ? api(env.CG_API_KEY, env.CG_API_PLAN) : null,
      ask: env.ANTHROPIC_API_KEY ? claudeAsk(env.ANTHROPIC_API_KEY) : null,
      images: env.ANTHROPIC_API_KEY
        ? { store: env.EDITIONS, see: claudeSee(env.ANTHROPIC_API_KEY), thumb: (b, t) => thumbnail(b, t, THUMB_PX, wasm) }
        : null,
      judge: env.ANTHROPIC_API_KEY ? claudeJudge(env.ANTHROPIC_API_KEY) : null,
      find: env.ANTHROPIC_API_KEY ? claudeFind(env.ANTHROPIC_API_KEY) : null,
      solana: env.SOLANA_SECRET_KEY && env.SOLANA_RPC
        ? { rpc: rpc(env.SOLANA_RPC), signer: await signer(env.SOLANA_SECRET_KEY) }
        : null,
      x: env.X_CLIENT_ID && env.X_CLIENT_SECRET && env.X_TOKENS
        ? { clientId: env.X_CLIENT_ID, clientSecret: env.X_CLIENT_SECRET, tokens: env.X_TOKENS }
        : null,
      dryRun: env.DRY_RUN !== "false",
    });
    console.log(result);
  },
};
