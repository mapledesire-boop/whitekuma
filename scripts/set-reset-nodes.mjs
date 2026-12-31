/**
 * 設定場次池的重置節點（1/1 與 7/1），其他欄位保持不變。
 *
 * 為什麼需要專用腳本：set-admin-setting.mjs 只會把整個節點寫成字串，
 * 而 resetNodes 必須是陣列。用 read → 改 → write 才安全。
 *
 * 用法：node scripts/set-reset-nodes.mjs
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

/* 使用者需求（2026-12-31）：重置節點 = 1/1 與 7/1。
   每個節點都是「該月的第 1 天」。 */
const TARGET_NODES = [
  { date: "2027-01-01", repeat: "half-year", enabled: true },
  { date: "2027-07-01", repeat: "half-year", enabled: true },
];

function loadSa() {
  return JSON.parse(fs.readFileSync(SA_PATH, "utf8"));
}

async function main() {
  const { initializeApp, cert } = require("firebase-admin/app");
  const { getDatabase } = require("firebase-admin/database");
  const app = initializeApp({ credential: cert(loadSa()), databaseURL: DB_URL });
  const db = getDatabase(app);
  const ref = db.ref("matchPoolsData");

  const snap = await ref.get();
  const data = snap.val() || {};

  /* 保留既有節點的「已完成」標記，避免把已經重置過的節點重新弄成未完成。 */
  const prev = new Map(
    (Array.isArray(data.resetNodes) ? data.resetNodes : []).map((n) => [n.date, n])
  );
  const resetNodes = TARGET_NODES.map((n) => ({
    ...n,
    done: prev.get(n.date)?.done === true,
  }));

  /* 舊欄位相容：指向「最接近今天的未來節點」（已過期的節點留在 resetNodes 裡當紀錄） */
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
  const sorted = resetNodes.map((n) => n.date).sort();
  const future = sorted.filter((d) => d >= today);
  const next = {
    ...data,
    resetNodes,
    resetDate: future[0] || sorted[sorted.length - 1] || "",
  };
  await ref.set(next);

  const check = (await ref.get()).val();
  console.log("已寫入 matchPoolsData.resetNodes =");
  console.log(JSON.stringify(check.resetNodes, null, 2));
  console.log("resetDate =", check.resetDate);
  console.log("lastResetDate =", check.lastResetDate);
  console.log("pools.count =", JSON.stringify((check.pools || []).map((p) => p.count)));
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
