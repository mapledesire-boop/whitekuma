/* 把色款（colourway）資料併入 bowling_db.json
 *
 * 背景：ReRack 的球款頁只有 6.3% 有色款清單，導致像 Brunswick Rhino
 *      的 Purple / Pink / Berry 三個版本只會出現一個「Rhino」。
 *      bowwwl.com 有完整色款資料，crawl_colourways.mjs 抓成 ball_colourways.json。
 *
 * 合併策略：
 *   1. 色款條目以「<品牌> <型號> - <顏色>」為 model 新增為獨立球廠
 *   2. 型號已存在（同 brand+model）→ 不重複新增，只補規格與圖片
 *   3. 沒有分磅數規格但基底型號有的 → 沿用基底型號的規格
 *   4. 圖片優先：色款自己的照片 > 本機縮圖 > 來源 OG 圖
 *
 * 用法：node scraper/merge_colourways.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';
import { canonicalBrand } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

const db = read('bowling_db.json', []);
const cols = read('ball_colourways.json', {});
const imgMap = read('ball_images.json', {});
const imgLocal = read('ball_images_local.json', {});
const coreLocal = read('ball_core_local.json', {});

console.log(`資料庫 ${db.length} 顆、色款來源 ${Object.keys(cols).length} 筆`);

const frontKey = frontKeyOf;

/* slug 產生器：跟 merge_bowling_balls 的規則一致 */
const slugify = (s) => String(s || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

/* 以「去掉色系字」的基底型號找回原型號，重點是能對上現有條目的規格 */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const baseIndex = new Map();
for (const b of db) {
  const k = norm(b.model);
  if (!baseIndex.has(k)) baseIndex.set(k, b);
}

let added = 0, enriched = 0, specFromBase = 0;
const seenKeys = new Set(db.map(b => frontKey(b.brand, b.model)));

for (const [key, c] of Object.entries(cols)) {
  if (!c || !c.brand || !c.model) continue;

  /* 型號已經在資料庫裡（例：Purple Rhino Pro）→ 只補分磅數與圖片 */
  const existing = db.find(b => frontKey(b.brand, b.model) === key);
  if (existing) {
    let changed = false;
    if (c.weights && Object.keys(c.weights).length && !(existing.weights && Object.keys(existing.weights).length)) {
      existing.weights = c.weights; changed = true; enriched++;
    }
    if (!existing.img && c.image) { existing.img = c.image; changed = true; }
    if (!existing.coreImg && c.coreImg) { existing.coreImg = c.coreImg; changed = true; }
    if (!existing.core && c.core) { existing.core = c.core; changed = true; }
    if (!existing.coverstock && c.coverstock) { existing.coverstock = c.coverstock; changed = true; }
    if (!existing.released && c.released) { existing.released = c.released; changed = true; }
    if (changed) enriched++;
    continue;
  }

  /* 新增色款條目 */
  const entry = {
    brand: canonicalBrand(c.brand),
    model: c.model,
    /* slug 先用基底型號產生；若基底型號在資料庫中不存在（只有色款頁），
       沿用基底 slug 會變成空字串 → 改用色款自己的品牌+型號產生 */
    slug: slugify(c.brand + '-' + (c.baseModel || c.model)) || slugify(c.brand + '-' + c.model),
    colourway: c.colour || '',
    baseModel: c.baseModel || c.model,
    source: 'bowwwl',
    sourcePage: c.page || '',
  };

  /* 借基底型號的規格（RG / Diff / 核心 / 外殼 / 上市日） */
  const base = baseIndex.get(norm(c.baseModel)) || baseIndex.get(norm(c.model));
  if (base) {
    entry.rg = base.rg || '';
    entry.differential = base.differential || '';
    entry.core = base.core || '';
    entry.coreType = base.coreType || '';
    entry.coverstock = base.coverstock || '';
    entry.coverType = base.coverType || '';
    entry.finish = base.finish || '';
    entry.released = base.released || '';
    entry.intDiff = base.intDiff || '';
    /* base.slug 可能是空字串（基底型號只有色款頁），這時保留自己產生的 slug */
    if (base.slug) entry.slug = base.slug;
    specFromBase++;
  }
  /* 色款頁自己的值優先 */
  if (c.rg) entry.rg = c.rg;
  if (c.df) entry.differential = c.df;
  if (c.core) entry.core = c.core;
  if (c.coverstock) entry.coverstock = c.coverstock;
  if (c.finish) entry.finish = c.finish;
  if (c.released) entry.released = c.released;
  if (c.weights && Object.keys(c.weights).length) entry.weights = c.weights;

  /* 圖片：色款自己的照片優先 */
  if (c.image) entry.img = c.image;
  const loc = imgLocal[key];
  if (!entry.img && loc && loc.file) entry.img = '/whitekuma/balls/ballimg/' + loc.file;
  if (!entry.img && imgMap[key] && imgMap[key].url) entry.img = imgMap[key].url;

  if (c.coreImg) entry.coreImg = c.coreImg;
  const cloc = coreLocal[key];
  if (cloc && cloc.file) entry.coreImg = '/whitekuma/balls/ballimg/' + cloc.file;

  db.push(entry);
  seenKeys.add(key);
  added++;
}

writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));

/* ── 品牌名正規化（防線）──
 * 既有資料庫裡可能已經有舊寫法（Dv8 / Kr Strikeforce），
 * 這裡統一成正寫法，避免比較頁與品牌篩選分裂。 */
{
  let renamed = 0;
  for (const b of db) {
    const cb = canonicalBrand(b.brand);
    if (cb !== b.brand) { b.brand = cb; renamed++; }
  }
  if (renamed) console.log(`品牌名正規化: 改名 ${renamed} 筆`);
}

/* ── 補上歷史條目的空 slug ──
 * 早期版本新增色款時直接沿用基底型號的 slug，
 * 若基底型號只存在於色款頁（基底本身没入库），slug 就會是空字串。
 * 這裡為這些條目補上「品牌-基底型號」形式的 slug。 */
let slugFixed = 0;
for (const b of db) {
  if (b.slug && String(b.slug).trim()) continue;
  const s = slugify(b.brand + '-' + (b.baseModel || b.model)) || slugify(b.brand + '-' + b.model);
  if (s) { b.slug = s; slugFixed++; }
}

writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));

const total = db.length;
const withImg = db.filter(b => b.img).length;
const withW = db.filter(b => b.weights && Object.keys(b.weights).length).length;
console.log(`\n合併結果：`);
console.log(`  新增色款條目 ${added} 筆`);
console.log(`  補齊既有條目 ${enriched} 筆`);
console.log(`  從基底型號沿用規格 ${specFromBase} 筆`);
console.log(`  補上空 slug ${slugFixed} 筆`);
console.log(`  資料庫總數 ${total} 顆（原本 ${total - added}）`);
console.log(`  有球圖 ${withImg} 顆、有分磅數規格 ${withW} 顆`);
console.log(`→ scraper/bowling_db.json`);
