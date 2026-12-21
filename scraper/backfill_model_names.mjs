/* 用 ReRack 官方頁面的 h1 型號修正資料庫裡被爬蟲「從 slug 推導」弄錯的名稱
 *
 * 問題（使用者回報）：Storm Phaze A.I. 的名稱顯示成「Phaze A I」，
 * 而且球照抓到的是普通 Phaze（彩虹配色）的圖。
 *
 * 根因：
 *   crawl_bowling_balls.mjs 用 slug 推導型號：
 *     slug 'storm-phaze-a-i' → 'Phaze A I'（逐字首字大寫，點號與大小寫都壞掉）
 *   真正的官方名稱是 h1 的 'Phaze A.I.'。
 *
 * 修法：
 *   只在「正規化後（去掉所有非英數字元）完全相同」的情況下改寫名稱，
 *   也就是只修大小寫／標點差異，不會動到型號本體。
 *   例：'Phaze A I' → 'Phaze A.I.'、'Phaze Ii' → 'Phaze II'
 *   改寫後的前端 key 不變（'A I' 與 'A.I.' 都會 normalize 成 'a_i'），
 *   所以球照／分磅數／使用者資料的對應關係不會斷。
 *
 * 用法：node scraper/backfill_model_names.mjs [slug ...]
 *      不帶參數 = 自動挑出所有「可能從 slug 推導而來」且名稱含
 *      羅馬數字／單字母縮寫的球（Phaze A I、Phaze Ii、Rocket A I …）。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const writeAtomic = (p, s) => { const t = p + '.tmp'; fs.writeFileSync(t, s, 'utf8'); fs.renameSync(t, p); };

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* ReRack RSC payload 解碼（與 crawl_bowling_balls.mjs 相同） */
function decodeRsc(html) {
  const parts = [];
  let idx = 0;
  while ((idx = html.indexOf('self.__next_f.push(', idx)) !== -1) {
    const end = html.indexOf('])', idx);
    if (end === -1) break;
    const seg = html.slice(idx, end + 2);
    const m = seg.match(/\[1,"((?:[^"\\]|\\.)*)"\]/);
    if (m) parts.push(m[1]);
    idx = end + 2;
  }
  let buf = parts.join('');
  try { buf = JSON.parse('"' + buf + '"'); } catch { /* 保持原樣 */ }
  return buf;
}

/* h1 結構：children:[span(brand), " ", span(model)] 或 children:[span(brand), " ", "MODEL"] */
function pickH1Model(payload) {
  const a = payload.match(/"children":\[\["\$","span",null,\{[^}]*"children":"[^"]{1,40}"\}\]," ",\["\$","span",null,\{[^}]*"children":"([^"]{1,70})"\}\]\]/);
  if (a) return a[1];
  const b = payload.match(/"children":\[\["\$","span",null,\{[^}]*"children":"[^"]{1,40}"\}\]," ","([^"]{1,70})"\]/);
  return b ? b[1] : null;
}

async function officialModel(slug) {
  const res = await fetch(`https://rerackbowling.com/balls/${slug}`, {
    headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  const payload = decodeRsc(await res.text());
  return pickH1Model(payload);
}

const db = read('bowling_db.json', []);

/* 只有 ReRack 來源的球才有 h1（scope：品牌 + 型號） */
const rerack = new Set(read('bowling_balls.json', []).map(b => b.slug));

/* 羅馬數字／單字母縮寫 → 這些最容易被 slug 推導弄壞 */
const SUSPECT = /(^|[\s/])(a\.?\s*i{1,3}|i{1,3}|iv|vi{0,3}|ix|xi{0,2}|ex|v)([\s/]|$)/i;

const targets = (process.argv.slice(2).length)
  ? process.argv.slice(2)
  : db.filter(b => rerack.has(b.slug) && SUSPECT.test(b.model || '')).map(b => b.slug);

console.log(`資料庫 ${db.length} 顆，本次檢查 ${targets.length} 顆`);

let fixed = 0, checked = 0, skipped = 0;
const changes = [];

for (const slug of targets) {
  const b = db.find(x => x.slug === slug);
  if (!b) { skipped++; continue; }
  let official = null;
  try { official = await officialModel(slug); } catch (e) {
    console.log(`  ⚠️ ${slug}: ${e.message}`);
    skipped++;
    continue;
  }
  checked++;
  if (!official) { skipped++; continue; }
  /* 只在「正規化後相同」時改寫 → 純大小寫／標點修正，不動型號本體 */
  if (norm(official) === norm(b.model) && official !== b.model) {
    changes.push({ slug, from: b.model, to: official });
    b.model = official;
    b.modelFixedAt = new Date().toISOString().slice(0, 10);
    fixed++;
    console.log(`  ✏️ ${b.brand} | ${changes[changes.length - 1].from} → ${official}`);
  }
  await new Promise(r => setTimeout(r, 300));
}

if (fixed) writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));

console.log(`\n檢查 ${checked} 顆、修正 ${fixed} 顆、略過 ${skipped} 顆`);
if (fixed) {
  console.log('\n⚠️ 前端 catalog key 不變（正規化後相同），球照／分磅數對應不受影響。');
  console.log('→ scraper/bowling_db.json');
}
