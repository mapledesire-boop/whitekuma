#!/usr/bin/env node
/**
 * 把 bowling.com 的球目錄（含 Plastic / Spare 球）併入主球庫。
 *
 * 背景：
 *   既有球庫來自 rerackbowling.com，只涵蓋「可訂做的正式球」，
 *   缺塑膠球 / spare 球（例：Brunswick Paint Splatter Viz-A-Ball）。
 *   bowling.com 有全品牌目錄，因此以它補齊。
 *
 * 行為：
 *   1. 讀 scraper/bowling_com_balls.json
 *   2. 以「品牌 + 型號」正規化比對 bowling_db.json
 *      - 已存在 → 只補 img（若原本沒圖），不覆寫既有欄位
 *      - 不存在 → 新增一筆（status 標為 spare/plastic）
 *   3. 圖片 URL 寫進 scraper/ball_images.json，供 download_ball_thumbs.mjs 下載縮圖
 *   4. 不刪任何既有球
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; } };

const db = read('bowling_db.json');
const bc = read('bowling_com_balls.json');
const imgs = read('ball_images.json') || {};
const imgLocal = read('ball_images_local.json') || {};
if (!db) { console.error('❌ 讀不到 bowling_db.json'); process.exit(1); }
if (!bc) { console.error('❌ 讀不到 bowling_com_balls.json（先跑 crawl_bowling_com.mjs）'); process.exit(1); }

/* 正規化比對鍵：品牌 + 型號（去空白與標點） */
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 前端 ballKeyOf 規則（與 index.html 一致）：小寫 + 只留英數字與底線 */
const frontKeyOf = (brand, model) =>
  String(brand + '_' + model).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/* bowling.com 的品牌字串 → 既有球庫品牌字串 */
const BRAND_ALIAS = {
  'Brunswick': 'Brunswick', 'Storm': 'Storm', 'Hammer': 'Hammer', 'Ebonite': 'Ebonite',
  'Motiv': 'Motiv', 'Radical': 'Radical', 'Columbia 300': 'Columbia 300',
  'Roto Grip': 'Roto Grip', 'Track': 'Track', 'DV8': 'DV8', '900 Global': '900 Global',
  'KR Strikeforce': 'KR Strikeforce', 'Elite': 'Elite',
  'On The Ball Bowling': 'On The Ball Bowling', 'OnTheBallBowling': 'OnTheBallBowling',
};

const dbIndex = new Map();
for (const b of db) dbIndex.set(norm(b.brand) + '|' + norm(b.model), b);

let added = 0, imgFilled = 0, dup = 0;
const addedList = [];

for (const item of bc) {
  if (!item.model || !item.brand) continue;
  const brand = BRAND_ALIAS[item.brand] || item.brand;
  const model = String(item.model).trim();
  const key = norm(brand) + '|' + norm(model);

  /* bowling.com 的分類球名常帶系列名，跟既有庫對不上時，
     嘗試用「型號去掉第一段」再比一次（例：Paint Splatter Viz-A-Ball） */
  let hit = dbIndex.get(key);
  if (!hit) {
    const alt = model.replace(/^[^ ]+\s+/, '');
    if (alt && alt !== model) hit = dbIndex.get(norm(brand) + '|' + norm(alt));
  }

  if (hit) {
    dup++;
    /* 既有球但沒圖 → 補 bowling.com 的圖 */
    const hasImg = Array.isArray(hit.img) ? hit.img.length : !!hit.img;
    if (!hasImg && item.imageUrl) {
      hit.img = [item.imageUrl];
      imgFilled++;
    }
    /* 記錄圖片來源，供下載縮圖 */
    const fk = frontKeyOf(hit.brand, hit.model);
    if (item.imageUrl && !imgs[fk]) {
      imgs[fk] = { url: item.imageUrl, source: 'bowling.com', slug: item.slug };
    }
    continue;
  }

  /* 新增一筆 */
  const fk = frontKeyOf(brand, model);
  const spec = item.spec || {};
  /* 優先用本機縮圖（已下載的 420px WebP），沒有才用來源網址 */
  const localImg = imgLocal[fk] && imgLocal[fk].file
    ? ['/whitekuma/balls/ballimg/' + imgLocal[fk].file]
    : (item.imageUrl ? [item.imageUrl] : []);
  const rec = {
    brand: brand,
    model: model,
    slug: fk.replace(/_/g, '-'),
    img: localImg,
    weights: {},
    status: item.isSpare ? 'spare' : 'plastic',
    source: 'bowling.com',
    sourcePage: item.url,
  };
  /* bowling.com 的規格表能補上材質 / 表面處理等欄位 */
  if (spec.Coverstock) rec.coverstock = spec.Coverstock.replace(/A few tiny pit holes.*$/i, '').trim();
  if (spec['Ball Finish']) rec.finish = spec['Ball Finish'];
  if (spec['Ball Featuring']) rec.ballFeaturing = spec['Ball Featuring'];
  if (spec['Hook Potential']) rec.hookPotential = spec['Hook Potential'];
  if (spec['Recommended Lane Condition']) rec.laneCondition = spec['Recommended Lane Condition'];
  if (spec['Length']) rec.length = spec['Length'];
  if (spec.SKU) rec.sku = spec.SKU;
  db.push(rec);
  dbIndex.set(key, rec);
  added++;
  addedList.push(rec);
  if (item.imageUrl) imgs[fk] = { url: item.imageUrl, source: 'bowling.com', slug: item.slug };
}

fs.writeFileSync(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));
fs.writeFileSync(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));

console.log(`✅ 球庫 ${db.length} 顆`);
console.log(`   新增 ${added} | 補圖 ${imgFilled} | 已存在 ${dup}`);
if (addedList.length) {
  console.log('\n新增的球（前 40 顆）:');
  addedList.slice(0, 40).forEach((b) => console.log(`   ${b.brand} | ${b.model} | ${b.status}`));
}
