/* bowwwl.com → 每個球款的「分磅數規格」
 *
 * bowwwl 每個球頁的「核心」區塊帶一組 core-specs 卡片，
 * 每張卡片是一個磅數（16 / 15 / 14 / 13 / 12 pounds），
 * 裡面有該磅數的 RG / Diff / MB Diff。
 *
 * 例：Storm Proton Physix（Atomic Core）
 *   16 磅 → RG 2.480、Diff 0.054、MB Diff 0.017
 *   15 磅 → RG 2.480、Diff 0.053、MB Diff 0.017
 *   14 磅 → RG 2.530、Diff 0.052、MB Diff 0.015
 *   13 磅 → RG 2.570、…
 *
 * 輸出：scraper/ball_weights.json
 *   { frontKey: { brand, model, page, weights: { "16": {rg,diff,mbDiff}, ... } } }
 */
import fs from 'node:fs';
import path from 'node:path';
import { canonicalBrand } from './brand_canonical.mjs';
import { frontKeyOf } from './ball_key.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(DIR, 'ball_weights.json');
/* 核心圖快取（只存小量資料，不存整頁 HTML） */
const CORE_CACHE = path.join(DIR, '.bowwwl_core_imgs.json');
const SITEMAP_CACHE = path.join(DIR, '.bowwwl_sitemap_cache.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };
const nb = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 前端 ballKeyOf() 規則 */
const frontKey = frontKeyOf;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 原子寫入：先寫暫存檔再 rename。
 * 爬蟲被 OOM killer 砍掉時，目標檔不會變成半截 JSON，
 * 下次執行會沿用完整的上一次結果。
 */
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.text();
      if (r.status >= 500 || r.status === 429) { await sleep(1000 * (i + 1)); continue; }
      return null;
    } catch { await sleep(1000 * (i + 1)); }
  }
  return null;
}

/* 從 HTML 抽出每個磅數的 RG / Diff / MB Diff
 *
 * 結構（core-specs 卡片）：
 *   <h2 class="h6 card-title text-center">16 pounds</h2>
 *   <div class="field__label">RG</div><div class="field__item">2.480</div>
 *   <div class="field__label">Diff</div><div class="field__item">0.054</div>
 *   <div class="field__label">MB Diff</div><div class="field__item">0.017</div>
 */
function parseWeights(html) {
  const out = {};
  /* 以 <h2 ...>N pounds</h2> 切出每一張卡片的內容 */
  const cards = [...html.matchAll(
    /<h2[^>]*>\s*(\d{2})\s*pounds?\s*<\/h2>([\s\S]{0,2600}?)(?=<h2[^>]*>\s*\d{2}\s*pounds?<\/h2>|$)/g
  )];
  for (const m of cards) {
    const lb = m[1];
    const body = m[2];
    const pick = label => {
      const re = new RegExp('field__label">' + label + '<\\/div>\\s*<div[^>]*field__item[^>]*>\\s*([0-9.]+)');
      const mm = body.match(re);
      return mm ? mm[1] : '';
    };
    const rg = pick('RG');
    const diff = pick('Diff');
    const mb = pick('MB Diff');
    if (!rg && !diff) continue;
    out[lb] = { rg, diff, mbDiff: mb };
  }
  return out;
}

/* 取品牌 / 型號 / 核心圖
 * 品牌：field--name-field-brand 區塊內的 <a href="/bowling-ball-database/{brand}">
 * 型號：h1
 * 核心圖：field--name-field-core-image 的 img src
 */
function parseNames(html, url) {
  const brandBlock = html.match(/field--name-field-brand[\s\S]{0,900}?href="\/bowling-ball-database\/([^"/]+)"/);
  /* URL 裡是小寫（storm）→ 轉成顯示用名稱（Storm / 900 Global / Roto Grip）
   * ⚠️ 標題化會把 dv8 變成 "Dv8"、kr-strikeforce 變成 "Kr Strikeforce"，
   *    與官方寫法不一致 → 一律再過一次 canonicalBrand()。
   */
  const brandSlug = brandBlock ? brandBlock[1] : '';
  const brand = brandSlug
    ? canonicalBrand(brandSlug.split('-').map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' '))
    : '';
  const t = html.match(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/);
  let model = t ? t[1].replace(/<[^>]+>/g, '').trim() : '';
  if (brand && model.toLowerCase().startsWith(brand.toLowerCase())) {
    model = model.slice(brand.length).trim();
  }
  const ci = html.match(/field--name-field-core-image[\s\S]{0,900}?src="([^"]+)"/);
  let coreImg = '';
  if (ci) {
    coreImg = ci[1].replace(/&amp;/g, '&');
    if (coreImg.startsWith('/')) coreImg = 'https://www.bowwwl.com' + coreImg;
  }
  return { brand, model, page: url, coreImg };
}

async function main() {
  /* 從 sitemap 取得所有球款頁 */
  let slugs = read('.bowwwl_sitemap_cache.json', null);
  if (!slugs || !slugs.length) {
    console.log('先抓 sitemap…');
    const idx = await get('https://www.bowwwl.com/sitemap.xml');
    const pages = idx ? [...idx.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]) : [];
    const all = [];
    for (const p of pages) {
      const t = await get(p);
      if (!t) continue;
      all.push(...[...t.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]));
      await sleep(150);
    }
    slugs = [...new Set(all.filter(u => /\/bowling-ball-database\/[^/]+\/[^/]+$/.test(u)))];
    writeAtomic(SITEMAP_CACHE, JSON.stringify(slugs));
  }
  console.log(`球款頁 ${slugs.length} 個`);

  /* 記憶體友善：一次只載一批 HTML，解析後立刻丟
   * BATCH 20 是經驗值：40 會讓 RSS 爬到 ~150MB，
   * 在有瀏覽器/伺服器同時跑的 pod 上容易撞到 960MB 上限。
   */
  let out = read('ball_weights.json', {});
  let n = 0, hit = 0, fail = 0;
  const BATCH = 20;

  for (let i = 0; i < slugs.length; i += BATCH) {
    const batch = slugs.slice(i, i + BATCH);
    const htmls = await Promise.all(batch.map(u => get(u)));
    for (let j = 0; j < batch.length; j++) {
      const url = batch[j];
      const html = htmls[j];
      n++;
      if (!html) { fail++; continue; }
      const w = parseWeights(html);
      const names = parseNames(html, url);
      if (!Object.keys(w).length) continue;
      if (!names.brand || !names.model) continue;
      out[frontKey(names.brand, names.model)] = {
        brand: names.brand, model: names.model, page: url,
        coreImg: names.coreImg, weights: w,
      };
      hit++;
    }
    /* 釋放本批 HTML，避免累積 */
    htmls.length = 0;
    if (global.gc) global.gc();
    if (i % 400 === 0) {
      console.log(`  ${n}/${slugs.length} → 解析到 ${hit} 顆`);
      writeAtomic(OUT, JSON.stringify(out, null, 1));
    }
    await sleep(200);
  }
  writeAtomic(OUT, JSON.stringify(out, null, 1));
  console.log(`\n完成：抓 ${n} 頁，解析到 ${hit} 顆球的分磅數規格，失敗 ${fail}`);
  console.log('→ scraper/ball_weights.json');
}

main();
