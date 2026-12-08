/** Sign the publisher in to X once: opr -f env.x.op node tools/x_auth.ts
 *
 * X turned off OAuth 1.0a for new apps, so the publisher posts with OAuth 2.0. This runs the
 * browser sign-in (with PKCE) against the X app whose client id and secret are X_CLIENT_ID and
 * X_CLIENT_SECRET in the environment, on the account that will post, and saves the refresh token
 * it gets into the publisher's KV (binding X_TOKENS) with wrangler. The token goes to wrangler on
 * stdin (--path /dev/stdin), never as an argument, which wrangler would log, and is never printed
 * or written to a file. The app's callback URL must be http://127.0.0.1:8788/callback. */
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { TOKEN_KEY } from "../src/publisher/post.ts";

const PORT = 8788;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const SCOPES = "tweet.read tweet.write users.read media.write offline.access";

const id = process.env.X_CLIENT_ID;
const secret = process.env.X_CLIENT_SECRET;
if (!id || !secret) {
  console.error("X_CLIENT_ID and X_CLIENT_SECRET must be in the environment (opr -f env.x.op node tools/x_auth.ts)");
  process.exit(2);
}

const b64url = (b: Buffer) => b.toString("base64url");
const verifier = b64url(randomBytes(48));
const challenge = b64url(createHash("sha256").update(verifier).digest());
const state = b64url(randomBytes(16));
const url = "https://x.com/i/oauth2/authorize?" + new URLSearchParams({
  response_type: "code", client_id: id, redirect_uri: REDIRECT, scope: SCOPES, state,
  code_challenge: challenge, code_challenge_method: "S256",
});

const server = createServer(async (req, res) => {
  const q = new URL(req.url ?? "/", REDIRECT).searchParams;
  if (!req.url?.startsWith("/callback")) return void res.writeHead(404).end();
  const done = (code: number, text: string) => {
    res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" }).end(text);
    server.close();
    process.exitCode = code === 200 ? 0 : 1;
  };
  if (q.get("state") !== state || !q.get("code")) return done(400, `Sign-in refused or stale: ${q.get("error") ?? "no code"}`);
  const r = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code")!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: id }).toString(),
  });
  const j = await r.json() as { refresh_token?: string; scope?: string };
  if (!r.ok || !j.refresh_token) return done(500, `Token exchange failed: HTTP ${r.status}`);
  const put = spawnSync("npx", ["wrangler", "kv", "key", "put", TOKEN_KEY, "--path", "/dev/stdin", "--binding", "X_TOKENS", "--remote", "-c", "wrangler.publisher.jsonc"],
    // No debug log on disk and sanitized logs, whatever the caller's environment says.
    { input: j.refresh_token, stdio: ["pipe", "ignore", "inherit"], env: { ...process.env, WRANGLER_WRITE_LOGS: "false", WRANGLER_LOG_SANITIZE: "true", WRANGLER_LOG: "error" } });
  if (put.status !== 0) return done(500, "Saving the token to KV failed; see the terminal.");
  console.log(`Saved the refresh token to the publisher's KV (scopes: ${j.scope ?? "?"}).`);
  done(200, "Signed in. The publisher will post each edition. You can close this tab.");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Open this in a browser signed in to the account that will post:\n${url}`);
  spawnSync("open", [url]);
});
