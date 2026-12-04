/** CoinGecko's Solana new-pools feed: request and parse one page. */

export const FEED = "/onchain/networks/solana/new_pools";
const PAUSE_MS = 200; // between calls
const RETRIES = 5;

export interface Api {
  base: string;
  header: string;
  key: string;
}

/** plan "pro" (default) or "demo", the free key the hackathon hands out. */
export function api(key: string, plan = "pro"): Api {
  return plan === "demo"
    ? { base: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key", key }
    : { base: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key", key };
}

export interface Pool {
  pool_address: string;
  base_mint: string | null;
  quote_mint: string | null;
  dex: string | null;
  pool_name: string | null;
  pool_created_at: string | null;
  reserve_in_usd: number | null;
  fdv_usd: number | null;
}

export interface TokenAttrs {
  name?: string | null;
  symbol?: string | null;
  image_url?: string | null;
  decimals?: number | null;
  coingecko_coin_id?: string | null;
}

export interface Options {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Return [status, parsed JSON or error text]. Backs off on 429, 5xx and network errors. */
export async function get(a: Api, path: string, params: Record<string, string | number>, o: Options = {}): Promise<[number, unknown]> {
  const doFetch = o.fetch ?? fetch;
  const sleep = o.sleep ?? wait;
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const url = `${a.base}${path}?${qs}`;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    await sleep(PAUSE_MS);
    const last = attempt === RETRIES - 1;
    try {
      const resp = await doFetch(url, {
        headers: { [a.header]: a.key, accept: "application/json" },
        signal: AbortSignal.timeout(40_000),
      });
      if (resp.ok) return [resp.status, await resp.json()];
      const body = (await resp.text()).slice(0, 200);
      if ([429, 500, 502, 503, 504].includes(resp.status) && !last) {
        await sleep(Math.min(60_000, 5_000 * 2 ** attempt));
        continue;
      }
      return [resp.status, body];
    } catch (e) {
      if (!last) {
        await sleep(Math.min(60_000, 5_000 * 2 ** attempt));
        continue;
      }
      return [0, `${(e as Error).name}: ${(e as Error).message}`];
    }
  }
  return [0, "no response"];
}

/** 'solana_<mint>' -> '<mint>' */
export function stripNet(id: unknown): string | null {
  if (typeof id !== "string" || !id) return null;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

type Json = Record<string, any>;

function relId(pool: Json, name: string): unknown {
  return pool.relationships?.[name]?.data?.id ?? null;
}

const orNull = <T>(v: T | undefined): T | null => (v === undefined ? null : v);

/** One feed page -> its pools and the base tokens it includes, keyed by mint. */
export function parsePage(body: Json): { pools: Pool[]; tokens: Map<string, TokenAttrs> } {
  const tokens = new Map<string, TokenAttrs>();
  for (const inc of body.included ?? []) {
    if (inc?.type !== "token") continue;
    const a = inc.attributes ?? {};
    const mint = a.address || stripNet(inc.id);
    if (mint) tokens.set(mint, a);
  }
  const pools: Pool[] = [];
  for (const p of body.data ?? []) {
    const a = p?.attributes ?? {};
    if (!a.address) continue;
    pools.push({
      pool_address: a.address,
      base_mint: stripNet(relId(p, "base_token")),
      quote_mint: stripNet(relId(p, "quote_token")),
      dex: orNull(relId(p, "dex") as string | undefined),
      pool_name: orNull(a.name),
      pool_created_at: orNull(a.pool_created_at),
      reserve_in_usd: num(a.reserve_in_usd),
      fdv_usd: num(a.fdv_usd),
    });
  }
  return { pools, tokens };
}
