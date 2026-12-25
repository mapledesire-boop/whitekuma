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
import { canonicalBrand } from './brand_canonical.mjs';
import { imgList, primaryImg } from './ball_img.mjs';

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
  if (!item.model) continue;
  /* bowling.com 有些商品不標品牌（例如 "Exclusive Purple Tie-Dye"、
     "Bowling Ball - Undrilled"）。這些不能直接丟掉，
     否則會漏掉整個 Exclusive 系列。
     處理方式：品牌未知 → 用模型名第一段當品牌（實務上這些系列的
     第一段就是系列名，例如 Exclusive / Bowling Ball）。 */
  let brand = BRAND_ALIAS[item.brand] || item.brand;
  /* 品牌名一律過 canonicalBrand()（DV8 / KR Strikeforce 的唯一寫法） */
  brand = canonicalBrand(brand);
  if (!brand) {
    const modelAll = String(item.model).trim();
    const first = modelAll.split(/\s+/)[0];
    /* 「Retractable Handle」這類是配件不是球 → 跳過
     *
     * ⚠️ 這裡要比對「整個 model」而不是只有第一個詞：
     * 原先寫 first（= "Retractable"）去比 /^(retractable\s+handle|...)/，
     * 兩詞片語永遠不會命中 → 「Other | Retractable Handle」被當成球加進球庫。
     * 球庫裡確實有 Ebonite | Pin Slasher 這種「Pin 開頭的真球」，
     * 所以也不能用單字比對 → 一律比整個 model。 */
    if (/^(retractable\s*handle|handle|grip|thumb|glove|ball\s*bag|kit|tool|sleeve|tote|holder|ball\s*rack|ball\s*return|wrist\s*guard|shoe|cover\s*bag)/i.test(modelAll)) {
      continue;
    }
    brand = /^(exclusive|bowling|ball|plastic|house|pro|pro[- ]?shop)/i.test(first)
      ? first
      : 'Other';
  }
  const model = String(item.model).trim();
  const key = norm(brand) + '|' + norm(model);

  /* bowling.com 的型號有時會重複品牌前綴（例：900Global Portal、
     品牌為 900 Global 而型號又寫成 900Global Portal）。
     這種情況去掉第一段就能對上既有球。
     ⚠️ 但不能無條件去前綴：「Brunswick | Tiger Viz-A-Ball」去掉第一段
     會變成「Viz-A-Ball」，而既有庫有「Brunswick | Viz A Ball」——
     那是不同的球，誤併會讓新球消失。
     判準：只有當第一段本身就是「品牌名（去掉空格）」時才去前綴。 */
  let hit = dbIndex.get(key);
  if (!hit) {
    const firstWord = model.split(/\s+/)[0];
    const brandNoSpace = brand.replace(/\s+/g, '');
    const firstNoSpace = firstWord.replace(/[^a-z0-9]/gi, '');
    const brandCmp = norm(brand);
    if (firstNoSpace && (firstNoSpace === brandNoSpace || norm(firstWord) === brandCmp)) {
      const alt = model.slice(firstWord.length).trim();
      if (alt) hit = dbIndex.get(norm(brand) + '|' + norm(alt));
    }
  }

  if (hit) {
    dup++;
    const fk = frontKeyOf(hit.brand, hit.model);
    /* 既有球但沒圖 → 補 bowling.com 的圖
     * img 欄位一律寫成字串（統一形狀，見 scraper/ball_img.mjs） */
    const hasImg = imgList(hit.img).length > 0;
    if (!hasImg && item.imageUrl) {
      hit.img = item.imageUrl;
      imgFilled++;
    }
    /* 既有球但 bowling.com 沒這款（停產款）→ 用 ball_images.json 裡
       品牌官網抓到的圖（crawl_missing_ball_images.mjs 寫進來的） */
    if (!hasImg && !item.imageUrl) {
      const src = imgs[fk];
      if (src && src.url) {
        hit.img = src.url;
        hit.imgSource = src.source || 'brand-site';
        imgFilled++;
      }
    }
    /* 已經有 bowling.com 遠端網址的，但本機縮圖已存在 →
       換成本機 420px WebP（優先序：RTDB > 本機縮圖 > 來源網址） */
    if (fk && imgLocal[fk] && imgLocal[fk].file) {
      const localPath = '/whitekuma/balls/ballimg/' + imgLocal[fk].file;
      const cur = imgList(hit.img);
      if (cur.some(u => typeof u === 'string' && u.includes('cdn-images.bowling.com'))
          && !cur.includes(localPath)) {
        hit.img = localPath;
        imgFilled++;
      }
    }
    /* 記錄圖片來源，供下載縮圖 */
    if (item.imageUrl && !imgs[fk]) {
      imgs[fk] = { url: item.imageUrl, source: 'bowling.com', slug: item.slug };
    }
    /* 既有球但來源標為 spare/plastic → 補上 status
     * （原本只寫球庫新增的球，會讓撞到既有球的 spare 沒有標記） */
    if (item.isSpare && !hit.status) {
      hit.status = 'spare';
      hit.source = hit.source || 'bowling.com';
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

/* 清掉 bowling.com 帶進來的「非球」商品（配件、把手…）。
 * 只動 source === 'bowling.com' 的項目 — 使用者自己上傳 / 其他來源的球不碰。 */
const isNonBall = (b) =>
  b.source === 'bowling.com' &&
  /^(retractable\s+handle|handle|grip|thumb|glove|ball\s*bag|kit|tool|sleeve|tote|holder)\b/i
    .test(String(b.model || '').trim());
const beforeLen = db.length;
const kept = db.filter((b) => !isNonBall(b));
const dropped = beforeLen - kept.length;
if (dropped) console.log(`   移除 bowling.com 的非球商品 ${dropped} 筆`);
db.length = 0;
db.push(...kept);

/* ─────────────────────────────────────────────────────────────────────
 * 補圖：所有「還是沒圖」的球 → 從 ball_images.json 拿圖
 *
 * 這一段處理的不只是 bowling.com 的球：
 * bowling.com 沒有已停產的舊款（Columbia 300 Icon / Storm Super Son Q…），
 * 那些球的圖是 crawl_missing_ball_images.mjs 從品牌官網抓的，
 * 存在 ball_images.json 裡，但不會經過上面的 bowling.com 迴圈。
 * ───────────────────────────────────────────────────────────────────── */
{
  let filled = 0;
  for (const b of db) {
    const has = imgList(b.img).length > 0;
    if (has) continue;
    const fk = frontKeyOf(b.brand, b.model);
    const src = imgs[fk];
    if (!src || !src.url) continue;
    b.img = src.url;
    b.imgSource = src.source || 'brand-site';
    filled++;
  }
  if (filled) console.log(`   從 ball_images.json 補圖 ${filled} 顆`);

  /* 已補圖的球：若本機縮圖已存在 → 換成本機路徑
   * （避免線上依賴來源站，來源站的圖檔名可能改或檔案被清掉） */
  let localized = 0;
  for (const b of db) {
    const arr = imgList(b.img);
    if (!arr.length) continue;
    const first = String(primaryImg(b.img));
    if (!first.startsWith('http')) continue;
    const fk = frontKeyOf(b.brand, b.model);
    const loc = imgLocal[fk];
    if (!loc || !loc.file) continue;
    const localPath = '/whitekuma/balls/ballimg/' + loc.file;
    b.img = localPath;
    localized++;
  }
  if (localized) console.log(`   圖片換成本機縮圖 ${localized} 顆`);

  /* ─────────────────────────────────────────────────────────────────────
   * 形狀統一：把舊資料裡的陣列形 img 收斂成字串。
   *
   * 為什麼需要：merge_bowling_com 早期版本寫入的是陣列
   *   （hit.img = [localPath, ...]），其他 merge 腳本寫入的是字串
   *   → 同一欄位兩種形狀並存（實測 757 顆是陣列）。
   * 陣列會讓「字串專用」的守衛失效，例如
   *   (b.img || '').includes('/ballimg/')
   * 對陣列是「有沒有這個元素」，不是「字串有沒有包含」
   * → 這 757 顆球全部被誤判成「還沒有本機縮圖」。
   *
   * 保留哪一個？優先留本機縮圖（/ballimg/），因為線上不依賴來源站，
   * 來源站的圖檔名可能改或檔案被清掉。
   * ───────────────────────────────────────────────────────────────────── */
  let normalized = 0;
  for (const b of db) {
    if (!Array.isArray(b.img)) continue;
    const p = primaryImg(b.img);
    b.img = p;
    normalized++;
  }
  if (normalized) console.log(`   img 欄位形狀統一（陣列 → 字串）${normalized} 顆`);
}

fs.writeFileSync(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));
fs.writeFileSync(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));

console.log(`✅ 球庫 ${db.length} 顆`);
console.log(`   新增 ${added} | 補圖 ${imgFilled} | 已存在 ${dup}`);
if (addedList.length) {
  console.log('\n新增的球（前 40 顆）:');
  addedList.slice(0, 40).forEach((b) => console.log(`   ${b.brand} | ${b.model} | ${b.status}`));
}
