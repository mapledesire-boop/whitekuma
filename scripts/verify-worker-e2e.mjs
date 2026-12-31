/**
 * End-to-end verification of the oracle proxy:
 *   1. mint a real Firebase ID token with the project's Admin service account
 *   2. call the Worker with it
 *   3. confirm the Worker reaches Gemini and returns text
 *
 * Run with:
 *   NO_PROXY=127.0.0.1,localhost FIREBASE_WEB_KEY=<web api key> \
 *     node worker/verify-e2e.mjs [worker-url]
 *
 * The key never leaves this process: it is read from the environment and the
 * Worker holds its own copy as a secret.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SA = JSON.parse(
  fs.readFileSync(path.join(ROOT, "..", ".secrets", "fb-sa.json"), "utf8")
);
const WORKER = process.argv[2] || "http://127.0.0.1:3999/";
const WEB_KEY = process.env.FIREBASE_WEB_KEY || "";

const b64 = (b) => Buffer.from(b).toString("base64url");

async function googleAccessToken(scope) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64(
    JSON.stringify({
      iss: SA.client_email,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const sig = signer.sign(SA.private_key).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${sig}`,
    }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error("token: " + JSON.stringify(j).slice(0, 300));
  return j.access_token;
}

function customToken(uid) {
  const header = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64(
    JSON.stringify({
      iss: SA.client_email,
      sub: SA.client_email,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now,
      exp: now + 3600,
      uid,
    })
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(SA.private_key).toString("base64url")}`;
}

async function idToken(uid) {
  const at = await googleAccessToken(
    "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/firebase.database"
  );
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${WEB_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
      body: JSON.stringify({ token: customToken(uid), returnSecureToken: true }),
    }
  );
  const j = await res.json();
  if (!j.idToken) throw new Error("signIn " + res.status + ": " + JSON.stringify(j).slice(0, 400));
  return j.idToken;
}

async function callWorker(token, question, origin) {
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(WORKER, {
    method: "POST",
    headers,
    body: JSON.stringify({ question }),
  });
  const text = await res.text();
  return { status: res.status, text };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

// 1. no token -> 401
{
  const r = await callWorker(null, "hi", "https://mapledesire-boop.github.io");
  check("無 token → 401 not_authenticated", r.status === 401 && r.text.includes("not_authenticated"), `HTTP ${r.status} ${r.text.slice(0, 90)}`);
}

// 2. bad origin -> 403
{
  const tok = await idToken("probe-test-user");
  const r = await callWorker(tok, "hi", "https://evil.example.com");
  check("壞 origin → 403 origin_not_allowed", r.status === 403 && r.text.includes("origin_not_allowed"), `HTTP ${r.status} ${r.text.slice(0, 90)}`);
}

// 3. good origin + token -> Gemini answers
{
  const tok = await idToken("probe-test-user");
  const r = await callWorker(tok, "用一句話說明保齡球是什麼", "https://mapledesire-boop.github.io");
  const ok = r.status === 200 && r.text.includes("ok") && r.text.includes("text");
  check("合法 origin + token → Gemini 回應", ok, `HTTP ${r.status} ${r.text.slice(0, 220)}`);
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n=== ${results.length - failed} 通過，${failed} 失敗 ===`);
process.exit(failed ? 1 : 0);
