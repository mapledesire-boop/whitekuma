/* 把 Swag 塑膠 spare 球併入 bowling_db.json
 *
 * 這些球只存在於 Swag 官網（swagbowling.com），其他來源都沒有：
 *   - bowling.com 沒有 Swag 分類頁 → 之前的塑膠球補齊完全漏掉 Swag
 *   - ReRack / bowwwl 只有正式球
 *
 * 合併規則（與其他 merge 腳本一致，只新增不刪除）：
 *   1. 已有同 brand+model → 只補圖片與規格，不覆蓋既有值
 *   2. 沒有 → 新增一列，status 標 spare/plastic
 *   3. 原子寫入
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';
import { canonicalBrand } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const writeAtomic = (file, data) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
};

const db = read('bowling_db.json', []);
const swag = read('swag_spare_balls.json', []);
const imgs = read('ball_images.json', {});
const imgsLocal = read('ball_images_local.json', {});

if (!swag.length) {
  console.log('⚠️ 沒有 Swag spare 資料，沿用既有資料庫');
  process.exit(0);
}

const slugify = s => String(s || '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/* Swag 官網只寫「Weights 16-12 pounds」→ 前端需要的是逐磅物件
 * { "16": {rg,diff,mbDiff}, "12": {...} }。
 * 塑膠 spare 球的 RG / Diff 各磅一致（官網只給一個值），
 * 所以把球級的 rg / diff 展開到每一磅。 */
function weightsToObject(spec) {
  const out = {};
  const w = String(spec.weights || '');
  const m = w.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (!m) return out;
  const rg = spec.rg || '';
  const diff = spec.diff || '';
  for (const lb of [Number(m[1]), Number(m[2])]) {
    if (!lb || lb <= 0) continue;
    out[String(lb)] = { rg, diff, mbDiff: '' };
  }
  return out;
}

let added = 0, enriched = 0;
const before = db.length;
/* 把球照 URL 也寫進 ball_images.json，
 * 否則 download_ball_thumbs.mjs 不知道要抓哪些圖（它只認 ball_images.json）。 */
let imgAdded = 0;

for (const s of swag) {
  const key = frontKeyOf(s.brand, s.model);
  const file = slugify(s.brand + '_' + s.model) + '.webp';
  const localPath = imgsLocal[key]?.file
    ? '/whitekuma/balls/ballimg/' + imgsLocal[key].file
    : (imgsLocal[s.slug]?.file ? '/whitekuma/balls/ballimg/' + imgsLocal[s.slug].file : '');

  /* 記錄球照 URL 給縮圖下載器（ball_images.json 是它的唯一來源） */
  if (s.imgUrl && !imgs[key]) {
    imgs[key] = {
      url: s.imgUrl, brand: canonicalBrand(s.brand), model: s.model,
      source: 'swagbowling.com', page: s.url, title: `${s.brand} ${s.model} Bowling Ball`,
    };
    imgAdded++;
  }

  const existing = db.find(b => frontKeyOf(b.brand, b.model) === key);
  if (existing) {
    if (!existing.img && (localPath || s.imgUrl)) { existing.img = localPath || s.imgUrl; enriched++; }
    if (!existing.coverstock && s.spec.coverstock) existing.coverstock = s.spec.coverstock;
    if (!existing.core && s.spec.core) existing.core = s.spec.core;
    if (!existing.coreType && s.spec.coreType) existing.coreType = s.spec.coreType;
    if (!existing.finish && s.spec.finish) existing.finish = s.spec.finish;
    if (!existing.rg && s.spec.rg) existing.rg = s.spec.rg;
    if (!existing.differential && s.spec.diff) existing.differential = s.spec.diff;
    /* 舊版寫入的是字串 "16-12"，前端需要逐磅物件 → 轉換 */
    if (typeof existing.weights === 'string') {
      const obj = weightsToObject({ weights: existing.weights, rg: existing.rg || s.spec.rg, diff: existing.differential || s.spec.diff });
      if (Object.keys(obj).length) { existing.weights = obj; enriched++; }
    }
    continue;
  }

  db.push({
    slug: slugify(s.brand + '-' + s.model),
    img: localPath || s.imgUrl || '',
    brand: canonicalBrand(s.brand),
    model: s.model,
    rg: s.spec.rg || '',
    differential: s.spec.diff || '',
    intDiff: '',
    core: s.spec.core || '',
    coreType: s.spec.coreType || '',
    coverstock: s.spec.coverstock || '',
    coverType: 'Plastic',
    finish: s.spec.finish || '',
    massBias: '',
    usbcApproved: s.spec.usbc ? 'Yes' : '',
    released: '',
    status: 'spare / plastic',
    isSpare: true,
    source: 'swagbowling.com',
    sourceUrl: s.url,
    weights: weightsToObject(s.spec),
  });
  added++;
  console.log(`  + ${s.brand} | ${s.model} | ${s.spec.coverstock} | RG ${s.spec.rg} | ${s.imgUrl ? '🖼' : '❌'}`);
}

/* 排序：品牌 → 型號，維持穩定輸出避免巨大 diff */
db.sort((a, b) => {
  const ba = String(a.brand || '').toLowerCase(), bb = String(b.brand || '').toLowerCase();
  if (ba !== bb) return ba < bb ? -1 : 1;
  const ma = String(a.model || '').toLowerCase(), mb = String(b.model || '').toLowerCase();
  if (ma !== mb) return ma < mb ? -1 : 1;
  return 0;
});

writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));
writeAtomic(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));
console.log(`\n✅ 球數 ${before} → ${db.length}（新增 ${added}、補圖 ${enriched}、球照記錄 ${imgAdded}）`);
