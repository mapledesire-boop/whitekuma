/**
 * Write a value into the live Firebase RTDB as the admin, bypassing security
 * rules.
 *
 * Why this file exists: the Admin service account
 * (`~/.openclaw/workspace/.secrets/fb-sa.json`) is the only credential in this
 * workspace that can write venue-wide settings, so configuring the oracle
 * Worker URL should not require the human to click through the dashboard.
 *
 * Note on the REST API: `?auth=<idToken>` and `Authorization: Bearer <OAuth
 * token>` are both rejected with 401 "Unauthorized request" for a service
 * account that owns the database — neither carries the Firebase `admin` claim.
 * The Firebase Admin SDK knows how to mint a proper credential, so use it.
 *
 * Usage:
 *   node scripts/set-admin-setting.mjs settings/aiWorkerUrl https://x.workers.dev
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SA_PATH = path.join(ROOT, "..", ".secrets", "fb-sa.json");
const DB_URL =
  process.env.FIREBASE_RTDB_URL ||
  "https://bowling-team-default-rtdb.asia-southeast1.firebasedatabase.app";

const require = createRequire(import.meta.url);

function loadSa() {
  if (!fs.existsSync(SA_PATH)) {
    throw new Error(`找不到 service account: ${SA_PATH}`);
  }
  return JSON.parse(fs.readFileSync(SA_PATH, "utf8"));
}

/** Open an admin database handle (lazy, so a missing package only fails on use). */
async function adminDb() {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getDatabase } = require("firebase-admin/database");
  const app = initializeApp({ credential: cert(loadSa()), databaseURL: DB_URL });
  return getDatabase(app);
}

export async function setAdminValue(dbPath, value) {
  const db = await adminDb();
  await db.ref(dbPath).set(value);
  const snap = await db.ref(dbPath).get();
  return snap.val();
}

async function main() {
  const [dbPath, ...rest] = process.argv.slice(2);
  if (!dbPath) {
    console.error("用法: node scripts/set-admin-setting.mjs <path> <value>");
    process.exit(1);
  }
  const value = rest.join(" ");
  const readBack = await setAdminValue(dbPath, value);
  console.log(`已寫入 ${dbPath} = ${JSON.stringify(readBack)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e?.message || e);
    process.exit(1);
  });
}
