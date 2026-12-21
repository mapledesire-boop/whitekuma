/* 球庫數量安全網
 *
 * 需求（使用者）：每日掃描只新增新球並更新，不要刪掉既有的球。
 * 個別合併腳本已加保護，但整條流程仍可能因任一步驟異常而少球。
 * 這個腳本比對「本次合併結果」與「更新前的版本」：
 *
 *   - 少掉的球數 ≤ 門檻 → 正常（來源真的下架了幾款），放行
 *   - 少掉的球數 > 門檻 → 異常（抓到空資料 / 來源站改版 / 限流），
 *     以 exit code 1 通知呼叫端還原 bowling_db.json
 *
 * 用法：node scraper/guard_ball_count.mjs
 * 退出碼：0 = 放行；1 = 異常（呼叫端應還原）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DIR = path.join(process.cwd(), 'scraper');
const DB = path.join(DIR, 'bowling_db.json');

/* 允許的最大減少量：少於 2% 或 20 顆（取較小者）視為可接受 */
const MAX_DROP_RATIO = 0.02;
const MAX_DROP_ABS = 20;

function readDb(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}

const cur = readDb(DB);
if (!cur || !Array.isArray(cur)) {
  console.error('⚠️ bowling_db.json 讀不到或格式錯誤 → 視為異常');
  process.exit(1);
}

/* 從 git 取更新前的版本（HEAD 的檔案） */
let prev = null;
try {
  const raw = execFileSync('git', ['show', 'HEAD:scraper/bowling_db.json'], {
    cwd: path.join(process.cwd()),
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'utf8',
  });
  prev = JSON.parse(raw);
} catch (e) {
  console.log('ℹ️ 取不到 git 版的 bowling_db.json（首次執行？），跳過檢查');
  process.exit(0);
}

if (!Array.isArray(prev)) {
  console.log('ℹ️ git 版格式非陣列，跳過檢查');
  process.exit(0);
}

/* 正規化鍵：用來識別「只是名稱被修正」的球（例如 'Phaze A I' → 'Phaze A.I.'）
 * 去除所有非英數字元後視為同一顆球，不算真的消失。 */
const normKey = b => `${(b.brand || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}|${(b.model || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}`;

const curKeys = new Set(cur.map(b => `${b.brand}|${b.model}`));
const curNorm = new Set(cur.map(normKey));
const missing = prev.filter(b => !curKeys.has(`${b.brand}|${b.model}`));
/* 名稱修正造成的「消失」不算真的少球 */
const renamed = missing.filter(b => curNorm.has(normKey(b)));
const trulyMissing = missing.filter(b => !curNorm.has(normKey(b)));

const allowed = Math.min(
  Math.max(1, Math.floor(prev.length * MAX_DROP_RATIO)),
  MAX_DROP_ABS,
);

console.log(`球庫數量檢查：更新前 ${prev.length} 顆 → 更新後 ${cur.length} 顆`);
console.log(`消失 ${trulyMissing.length} 顆（門檻 ${allowed} 顆）`);
if (renamed.length) console.log(`（另有 ${renamed.length} 顆只是名稱被修正，不計入消失）`);

if (trulyMissing.length > allowed) {
  console.error(`❌ 消失的球超過門檻 → 判定為異常，呼叫端應還原 bowling_db.json`);
  const byBrand = {};
  for (const b of trulyMissing) byBrand[b.brand] = (byBrand[b.brand] || 0) + 1;
  const top = Object.entries(byBrand).sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.error('消失最多的品牌：');
  for (const [k, v] of top) console.error(`  ${String(k).padEnd(18)} ${v}`);
  console.error('消失的前 15 筆：');
  for (const b of trulyMissing.slice(0, 15)) console.error(`  ${b.brand} ${b.model}`);
  process.exit(1);
}

console.log('✅ 數量變化正常，放行');
process.exit(0);
