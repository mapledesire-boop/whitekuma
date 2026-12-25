/* 檢查並修正保齡球資料庫裡的品牌名大小寫不一致
 *
 * 背景：
 *   來源站的品牌寫法不一致 —— ReRack / bowling.com / Bowl Revolution 用官方寫法
 *   （DV8、KR Strikeforce），但 bowwwl 系列的爬蟲把 URL slug 標題化
 *   （dv8 → Dv8、kr-strikeforce → Kr Strikeforce）。
 *   兩種寫法混在資料庫裡，會讓比較頁與「我的球庫」的品牌篩選分裂成兩組：
 *   使用者選了「DV8」只會看到一半的球。
 *
 * 這個腳本是整條每日流程的最後一道防線：
 *   - 把所有條目的 brand 正規化成唯一正寫法
 *   - 把正規化後 brand+model 重複的條目合併（保留先出現的那筆）
 *   - 順便檢查其他來源檔（ball_images / ball_weights / ball_colourways…）
 *
 * 用法：node scraper/fix_brand_casing.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { canonicalBrand, CANONICAL_BRANDS } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f, d) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return d; }
};
const writeAtomic = (file, data) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
};
/* 偵測檔案原本的縮排寬度（避免重寫 JSON 時把整份檔案的縮排改掉，
 * 造成每天產生巨大無意義 diff）。
 * 做法：看第二行的前導空格數量 → 1 或 2 個空格 → indent = 該數量。 */
function detectIndent(file) {
  try {
    const lines = fs.readFileSync(path.join(DIR, file), 'utf8').split('\n');
    for (const line of lines.slice(0, 5)) {
      if (!line.trim()) continue;
      const sp = line.match(/^( +)\S/);
      if (sp) return sp[1].length;
    }
  } catch { /* ignore */ }
  return 2;
}
/* 正規化比對鍵：品牌 + 型號（忽略大小寫與標點） */
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* ── 1. bowling_db.json ── */
{
  const db = read('bowling_db.json', []);
  let renamed = 0;
  for (const b of db) {
    if (!b || typeof b !== 'object') continue;
    const cb = canonicalBrand(b.brand);
    if (cb !== b.brand) { b.brand = cb; renamed++; }
  }
  /* 正規化後 brand+model 可能重複（只差大小寫）→ 合併保留先出現的那筆 */
  const seen = new Set();
  const dedup = [];
  let dup = 0;
  for (const b of db) {
    const k = norm(b.brand) + '|' + norm(b.model);
    if (seen.has(k)) { dup++; continue; }
    seen.add(k);
    dedup.push(b);
  }
  if (renamed || dup) {
    writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(dedup, null, detectIndent('bowling_db.json')));
    console.log(`bowling_db.json: 品牌改名 ${renamed} 筆、合併重複 ${dup} 筆（${db.length} → ${dedup.length}）`);
  } else {
    console.log('bowling_db.json: 品牌名無需修正');
  }
}

/* ── 2. 其他來源檔：把 brand 欄位一併正規化 ──
 * 這些檔案的 key 是 frontKey（已小寫化），所以只改 brand 值，
 * 不動 key → 不會影響圖片／規格的對應關係。 */
const SOURCE_FILES = [
  'ball_images.json',
  'ball_images_bowwwl.json',
  'ball_images_search.json',
  'ball_images_search_clean.json',
  'ball_images_bowwwl_aggressive.json',
  'ball_weights.json',
  'ball_colourways.json',
];
for (const f of SOURCE_FILES) {
  const data = read(f, null);
  if (!data || typeof data !== 'object') continue;
  let renamed = 0;
  if (Array.isArray(data)) {
    for (const it of data) {
      if (!it || typeof it !== 'object' || it.brand === undefined) continue;
      const cb = canonicalBrand(it.brand);
      if (cb !== it.brand) { it.brand = cb; renamed++; }
    }
  } else {
    for (const v of Object.values(data)) {
      if (!v || typeof v !== 'object' || v.brand === undefined) continue;
      const cb = canonicalBrand(v.brand);
      if (cb !== v.brand) { v.brand = cb; renamed++; }
    }
  }
  if (renamed) {
    writeAtomic(path.join(DIR, f), JSON.stringify(data, null, detectIndent(f)));
    console.log(`${f}: 品牌改名 ${renamed} 筆`);
  }
}

/* ── 3. 報告：資料庫裡剩下的品牌清單 ── */
{
  const db = read('bowling_db.json', []);
  const counts = new Map();
  for (const b of db) {
    if (!b || !b.brand) continue;
    counts.set(b.brand, (counts.get(b.brand) || 0) + 1);
  }
  const wanted = CANONICAL_BRANDS;
  const problems = [];
  for (const [brand, n] of counts) {
    if (wanted.some(w => w.toLowerCase() === brand.toLowerCase()) && brand !== wanted.find(w => w.toLowerCase() === brand.toLowerCase())) {
      problems.push(`${brand} (${n} 顆) 應為 ${wanted.find(w => w.toLowerCase() === brand.toLowerCase())}`);
    }
  }
  if (problems.length) {
    console.error('⚠️ 品牌名仍不一致：');
    for (const p of problems) console.error('   ' + p);
    process.exit(1);
  }
  console.log(`品牌檢查通過（共 ${counts.size} 個品牌，正寫法：${wanted.join(' / ')}）`);
}
