/* 色款（colourway）拆分：把「同一型號的多個顏色」拆成獨立條目
 *
 * 使用者需求：像 Brunswick Rhino 有 Purple / Pink / Berry 等多個版本，
 * 希望在球庫裡分開列出，不要只有一個「Rhino」。
 *
 * 資料來源：bowwwl.com
 *   - 「X (pearl, various colors)」這種彙整頁，裡面列出該型號所有顏色的
 *     實際球照（<img alt="Brunswick Rhino Purple/Pink/Berry">）＋ 該型號的規格
 *   - 單一色款頁（/brunswick/purple-rhino-pro）有該色款自己的規格與照片
 *
 * 命名規則（照使用者的說法）：<品牌> <型號> - <顏色>
 *   例：Brunswick Rhino - Purple / Pink / Berry
 *
 * 輸出：scraper/ball_colourways.json
 *   { frontKey: { brand, model, colour, baseModel, page, image, coreImg, weights, released } }
 *
 * 用法：node scraper/crawl_colourways.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { canonicalBrand } from './brand_canonical.mjs';
import { frontKeyOf } from './ball_key.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(DIR, 'ball_colourways.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

const frontKey = frontKeyOf;

const sleep = ms => new Promise(r => setTimeout(r, ms));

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
      if (r.status >= 500 || r.status === 429) { await sleep(1200 * (i + 1)); continue; }
      return null;
    } catch { await sleep(1200 * (i + 1)); }
  }
  return null;
}

const stripTags = s => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"').trim();

/* 分磅數規格 */
function parseWeights(html) {
  const out = {};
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

/* 頁面欄位 */
function parseFields(html) {
  const out = {};
  const grab = (name) => {
    const re = new RegExp('field--name-field-' + name + '[\\s\\S]{0,900}?field__item[^>]*>\\s*([\\s\\S]{0,200}?)<\\/div>');
    const m = html.match(re);
    if (!m) return '';
    const v = stripTags(m[1]);
    return v && v !== '—' ? v : '';
  };
  out.rg = grab('rg');
  out.df = grab('differential');
  out.core = grab('core');
  out.coverstock = grab('coverstock');
  out.finish = grab('factory-finish');
  out.released = grab('release-date');
  out.discontinued = grab('discontinued');
  return out;
}

function parseBrandModel(html) {
  const brandBlock = html.match(/field--name-field-brand[\s\S]{0,900}?href="\/bowling-ball-database\/([^"/]+)"/);
  const brandSlug = brandBlock ? brandBlock[1] : '';
  /* ⚠️ 標題化會把 dv8 變成 "Dv8"、kr-strikeforce 變成 "Kr Strikeforce"，
   *    與官方寫法不一致 → 一律再過一次 canonicalBrand()。 */
  const brand = brandSlug
    ? canonicalBrand(brandSlug.split('-').map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' '))
    : '';
  const t = html.match(/<h1[^>]*>([\s\S]{0,250}?)<\/h1>/);
  let model = t ? stripTags(t[1]) : '';
  if (brand && model.toLowerCase().startsWith(brand.toLowerCase())) {
    model = model.slice(brand.length).trim();
  }
  return { brand, model };
}

/* 彙整頁裡的球照 gallery：<img alt="Brand Model Colour" src=".../balls/xxx.png"> */
function parseGallery(html, brand, baseModel) {
  const items = [];
  const seen = new Set();
  const re = /<img[^>]*src="\/sites\/default\/files\/styles\/(ball_grid|ball_image_main)\/public\/balls\/([^"?]+)\.(png|webp)[^"]*"[^>]*>/g;
  for (const m of html.matchAll(re)) {
    const style = m[1];
    const file = m[2];
    /* alt 要在同一個 img 標籤裡 */
    const tag = m[0];
    const altM = tag.match(/alt="([^"]*)"/);
    if (!altM) continue;
    const alt = stripTags(altM[1]);
    if (!alt) continue;
    /* alt 應該是「Brand Model Colour」；取掉品牌與型號前綴就是顏色 */
    let colour = alt;
    const brandRe = new RegExp('^' + brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i');
    colour = colour.replace(brandRe, '');
    const passes = [
      new RegExp('^' + baseModel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'),
    ];
    for (const p of passes) colour = colour.replace(p, '');
    colour = colour.replace(/^\(|\)$/g, '').trim();
    if (!colour) continue;
    const ck = colour.toLowerCase();
    if (seen.has(ck)) continue;
    seen.add(ck);
    const imgUrl = 'https://www.bowwwl.com/sites/default/files/styles/ball_image_main/public/balls/' + file + '.png';
    items.push({ colour, image: imgUrl, file: file + '.png' });
  }
  return items;
}

/* 核心圖 */
function parseCoreImg(html) {
  const ci = html.match(/field--name-field-core-image[\s\S]{0,900}?src="([^"]+)"/);
  if (!ci) return '';
  let u = ci[1].replace(/&amp;/g, '&');
  if (u.startsWith('/')) u = 'https://www.bowwwl.com' + u;
  return u;
}

async function main() {
  let urls = [];
  try { urls = JSON.parse(fs.readFileSync(path.join(DIR, '.bowwwl_sitemap_cache.json'), 'utf8')); }
  catch { /* ignore */ }
  urls = (urls || []).filter(u => /\/bowling-ball-database\/[^/]+\/[^/]+$/.test(u));
  if (!urls.length) {
    console.error('找不到 sitemap 快取');
    process.exit(1);
  }
  /* 只抓「彙整頁」＋「名稱含顏色字」的單頁 */
  const COLOUR_RE = /(various-colors|black|blue|gold|green|pink|purple|red|teal|ivory|pearl|silver|violet|royal|navy|amber|magenta|orange|bronze|copper|clear|hybrid)/i;
  const targets = urls.filter(u => /various-colors/i.test(u) || COLOUR_RE.test(u.split('/').pop()));

  let out = {};
  try { out = JSON.parse(fs.readFileSync(OUT, 'utf8')) || {}; } catch { out = {}; }

  console.log(`彙整頁 / 色款頁目標：${targets.length} 頁`);
  let n = 0, hit = 0, fail = 0;
  const BATCH = 8;
  for (let i = 0; i < targets.length; i += BATCH) {
    const batch = targets.slice(i, i + BATCH);
    const htmls = await Promise.all(batch.map(u => get(u)));
    for (let j = 0; j < batch.length; j++) {
      const url = batch[j];
      const html = htmls[j];
      n++;
      if (!html) { fail++; continue; }
      const { brand, model } = parseBrandModel(html);
      if (!brand || !model) continue;
      const f = parseFields(html);
      const weights = parseWeights(html);
      const coreImg = parseCoreImg(html);

      /* 彙整頁：基底型號去掉 "(pearl, various colors)" 之類的註記 */
      let baseModel = model;
      if (/various colors/i.test(baseModel)) {
        baseModel = baseModel.replace(/\s*\([^)]*various colors[^)]*\)/i, '').trim();
      }
      const isGallery = /various colors/i.test(model);
      const gallery = isGallery ? parseGallery(html, brand, baseModel) : [];

      if (gallery.length) {
        for (const g of gallery) {
          const name = baseModel + ' - ' + g.colour;
          const key = frontKey(brand, name);
          if (out[key]) continue;
          out[key] = {
            brand, model: name, baseModel, colour: g.colour,
            page: url, image: g.image, coreImg,
            weights, rg: f.rg, df: f.df,
            core: f.core, coverstock: f.coverstock, finish: f.finish,
            released: f.released, discontinued: f.discontinued,
            groupUrl: url,
          };
          hit++;
        }
      } else {
        /* 單一色款頁：名稱本身就含顏色 */
        const name = model;
        const key = frontKey(brand, name);
        if (!out[key] && (weights && Object.keys(weights).length)) {
          let image = '';
          const og = html.match(/property="og:image" content="([^"]+)"/);
          if (og) image = og[1].replace(/&amp;/g, '&');
          out[key] = {
            brand, model: name, baseModel, colour: '', page: url, image, coreImg,
            weights, rg: f.rg, df: f.df,
            core: f.core, coverstock: f.coverstock, finish: f.finish,
            released: f.released, discontinued: f.discontinued,
          };
          hit++;
        }
      }
    }
    if (Math.floor(n / BATCH) % 5 === 0) {
      console.log(`  ${n}/${targets.length}（新增 ${hit}，失敗 ${fail}）`);
      writeAtomic(OUT, JSON.stringify(out, null, 2));
    }
  }
  writeAtomic(OUT, JSON.stringify(out, null, 2));
  console.log(`\n完成：抓 ${n} 頁，新增色款 ${hit} 筆，失敗 ${fail}`);
  console.log(`→ ${OUT}`);
}

await main();
