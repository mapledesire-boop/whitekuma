/* 把分磅數規格與核心圖併入 bowling_db.json
 *
 * 來源：
 *   - scraper/ball_weights.json      美國球（bowwwl）分磅數規格 + 核心圖 URL
 *   - scraper/japan_core_imgs.json   日本球（ABS 日本站）核心圖 URL
 *
 * 對應鍵：前端 ballKeyOf() 規則（品牌 + 型號）
 *
 * 用法：node scraper/merge_ball_weights.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };

/* 原子寫入： bowling_db.json 是整個網站的資料來源，
 * 被砍掉時不能留下半截 JSON（那會讓比較頁整頁空白）。
 */
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

const db = read('bowling_db.json', []);
const weights = read('ball_weights.json', {});
const japanCore = read('japan_core_imgs.json', {});
const coreLocal = read('ball_core_local.json', {});

console.log(`資料庫 ${db.length} 顆`);
console.log(`分磅數來源 ${Object.keys(weights).length} 筆、日本核心圖 ${Object.keys(japanCore).length} 筆`);
console.log(`本機核心圖縮圖 ${Object.keys(coreLocal).length} 張`);

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

let wCount = 0, cCount = 0, localCount = 0;
for (const b of db) {
  const k = frontKey(b.brand, b.model);

  /* 分磅數規格 */
  const w = weights[k];
  if (w && w.weights && Object.keys(w.weights).length) {
    b.weights = w.weights;
    wCount++;
    if (w.coreImg) b.coreImg = w.coreImg;
  }

  /* 日本球核心圖 */
  if (!b.coreImg && japanCore[k] && japanCore[k].url) {
    b.coreImg = japanCore[k].url;
    cCount++;
  } else if (b.coreImg) {
    cCount++;
  }

  /* 圖片一律指向本機縮圖 */
  const loc = coreLocal[k];
  if (loc && loc.file) {
    b.coreImg = '/whitekuma/balls/ballimg/' + loc.file;
    localCount++;
  }
}

writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));

const withW = db.filter(b => b.weights && Object.keys(b.weights).length).length;
const withC = db.filter(b => b.coreImg).length;
const localC = db.filter(b => (b.coreImg || '').includes('/ballimg/')).length;
console.log(`\n合併結果：`);
console.log(`  分磅數規格 ${withW} 顆`);
console.log(`  核心圖 ${withC} 顆（其中 ${localC} 顆用本機縮圖）`);
console.log(`→ scraper/bowling_db.json`);
