/**
 * Get a fresh Cloudflare API token from the stored OAuth refresh token.
 *
 * Why: the device-flow access token expires in 1 hour. The refresh token in
 * `.secrets/cloudflare-oauth.json` is the durable credential, so every deploy
 * should mint a short-lived access token first instead of asking the human
 * to re-authorize.
 *
 * Usage:
 *   node scripts/cf-token.mjs           # print the access token
 *   eval "$(node scripts/cf-token.mjs --export)"   # export CLOUDFLARE_API_TOKEN
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SECRET_PATH = path.join(ROOT, "..", ".secrets", "cloudflare-oauth.json");
const CLIENT_ID = "54d11594-84e4-41aa-b438-e81b8fa78ee7";

export async function getAccessToken() {
  if (!fs.existsSync(SECRET_PATH)) {
    throw new Error(`找不到 Cloudflare 憑證: ${SECRET_PATH}`);
  }
  const saved = JSON.parse(fs.readFileSync(SECRET_PATH, "utf8"));
  const res = await fetch("https://dash.cloudflare.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: saved.refresh_token,
      client_id: CLIENT_ID,
    }).toString(),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`無法解析 token 回應 (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok || !body.access_token) {
    throw new Error(`refresh 失敗 (HTTP ${res.status}): ${body.error || ""} ${body.error_description || ""}`);
  }
  return { accessToken: body.access_token, accountId: saved.account_id, accountName: saved.account_name };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { accessToken, accountId, accountName } = await getAccessToken();
  if (process.argv.includes("--export")) {
    console.log(`export CLOUDFLARE_API_TOKEN=${accessToken}`);
    console.log(`export CLOUDFLARE_ACCOUNT_ID=${accountId}`);
  } else {
    console.log(accessToken);
    console.error(`account: ${accountName} (${accountId})`);
  }
}
