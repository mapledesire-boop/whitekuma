/* 保齡球「真實照片」爬蟲
 *
 * 問題：ReRack 的 og/ball/<slug> 只是「規格資訊卡」，不是球的實體照片。
 *
 * 來源（依優先序）：
 *   1. bowlingballs.com  — Shopify，926 顆在售球，含真實球照（跨所有品牌）
 *   2. 各品牌官網 Shopify products.json — Hammer / Ebonite / Columbia 300 / DV8 / Swag …
 *   3. 各品牌官網 commercebuild 產品頁 og:image — Storm / Roto Grip
 *
 * 輸出：scraper/ball_images.json → { "<ballKey>": { url, brand, model, source } }
 * ballKey 規則與前端 ballKeyOf() 完全一致。
 *
 * 用法：node scraper/crawl_ball_images.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const OUT = path.join(DIR, 'ball_images.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

/* 圖片 URL 正規化：強制 https（避免主站混合內容被瀏覽器擋） */
const fixUrl = (u) => String(u || '').replace(/^http:\/\//i, 'https://').trim();

const ballKeyOf = (brand, model) =>
  String(brand + '|' + model)
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* 預先建立索引：正規化型號 → 球 */
const byModel = new Map();
for (const b of db) {
  const nm = norm(b.model);
  if (!nm) continue;
  if (!byModel.has(nm)) byModel.set(nm, []);
  byModel.get(nm).push(b);
}
/* 依型號長度由長到短，確保比對時優先取最精確（最長）的型號 */
const modelEntries = [...byModel.entries()].sort((a, b) => b[0].length - a[0].length);

/* 品牌別名：商品標題 / vendor 欄位 → 資料庫品牌名 */
const BRAND_ALIAS = new Map([
  ['storm', 'Storm'], ['roto grip', 'Roto Grip'], ['roto grip bowling', 'Roto Grip'],
  ['hammer', 'Hammer'], ['hammer bowling', 'Hammer'],
  ['ebonite', 'Ebonite'], ['motiv', 'Motiv'], ['brunswick', 'Brunswick'],
  ['radical', 'Radical'], ['track', 'Track'], ['track bowling', 'Track'],
  ['swag', 'Swag'], ['swag bowling', 'Swag'], ['dv8', 'DV8'],
  ['faball', 'Faball'], ['900 global', '900 Global'], ['900global', '900 Global'],
  ['columbia 300', 'Columbia 300'], ['columbia300', 'Columbia 300'],
]);
const brandFromText = (s) => {
  const t = norm(s);
  if (!t) return '';
  if (BRAND_ALIAS.has(t)) return BRAND_ALIAS.get(t);
  for (const [k, v] of BRAND_ALIAS) if (t.startsWith(k + ' ')) return v;
  return '';
};

/* 比對標題 → 資料庫的球
 * 官網標題常帶顏色/材質後綴：
 *   "Hammer Blacklist Bowling Ball"  → Hammer / Blacklist
 *   "Storm Pitch Black 78 Urethane Bowling Ball" → Storm / Pitch Black 78
 * 做法：去掉品牌前綴與 "bowling ball" 等尾綴，再找最長的模型匹配。 */
const NOISE = /\b(bowling ball|bowling balls|ball|balls|pro|new|oz|lbs)\b/g;

/* 型號修飾詞：官網只寫主型號時，資料庫可能多這些尾綴 */
const MODIFIERS = new Set([
  'pearl', 'solid', 'pro', 'black', 'blue', 'red', 'green', 'gold', 'silver', 'purple',
  'pink', 'gray', 'grey', 'white', 'hybrid', 'chrome', 'hybridz', 'navy', 'orange',
  'clear', 'sport', 'team', 'base', 'edition', 'b', 'c', 'p', 'ii', 'iii', 'iv',
  'a', 'i', 'xl', 'plus', 'max', 'elite', 'prime', 'xtreme', 'ex', 'lg', 'md', 'x',
  'steel', 'copper', 'bronze', 'slate', 'ruby', 'sapphire', 'emerald', 'amber',
  'violet', 'maroon', 'burgundy', 'lime', 'yellow', 'brown', 'tan', 'beige',
  'crystal', 'sparkle', 'swirl', 'scales', 'dots', 'pearl', 'solid', 'combo',
  'hybrid', 'original', 'classic', 'legacy', 'tournament', 'game', 'ball',
  '2', '3', '4', 'xl', 'xxl', 'inch', 'in',
]);

/* 官網文字是資料庫型號的前綴時，差異部分必須全部是修飾詞 */
function onlyModifiers(rest) {
  const words = rest.split(' ').filter(Boolean);
  if (!words.length) return true;
  return words.every(w => MODIFIERS.has(w));
}

/* 太短或非型號的標題不採用 */
const STOP_TITLES = new Set(['no', 'new', 'pro', 'ball', 'balls', 'bowling', 'the', 'and', 'or', 'more', 'info', 'sale', 'shop', 'now', 'add', 'cart']);
const isUsableTitle = (t) => {
  const s = norm(t);
  if (s.length < 3) return false;
  if (STOP_TITLES.has(s)) return false;
  return /[a-z]/i.test(s);
};

function matchBall(title, brandHint) {
  let t = norm(title);
  if (!t) return null;
  t = t.replace(/\s*\b(bowling ball|bowling balls)\b\s*/g, ' ');
  /* 去掉尾端的重量描述：16 lbs only / 16lb */
  t = t.replace(/\s*\b\d{1,2}\s*(lb|lbs|pound|pounds)\b.*$/i, '').trim();
  const brandNorm = brandHint ? norm(brandHint) : '';
  if (brandNorm && t.startsWith(brandNorm + ' ')) t = t.slice(brandNorm.length).trim();
  else if (brandNorm) {
    /* 品牌字樣可能不在開頭（例如 "Elite Star Ice Blue"）→ 移除標題中出現的品牌詞 */
    t = t.replace(new RegExp('\\b' + brandNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), ' ').trim();
  }

  let best = null;
  for (const [nm, list] of modelEntries) {
    let hit = false;
    if (t === nm) hit = true;
    else if (t.startsWith(nm + ' ')) {
      /* 官網文字比型號長：額外詞必須是已知修飾詞，否則視為不同球 */
      const extra = t.slice(nm.length).trim();
      hit = onlyModifiers(extra);
    }
    else if (nm.startsWith(t + ' ')) {
      /* 型號比官網文字長 → 差異必須全是修飾詞，避免 "Cherry" 誤配 "Cherry Vibe" */
      hit = onlyModifiers(nm.slice(t.length).trim());
    } else if ((' ' + t + ' ').includes(' ' + nm + ' ')) hit = true;
    if (!hit) continue;
    for (const b of list) {
      if (brandHint && b.brand !== brandHint) continue;
      const score = nm.length;
      if (!best || score > best.score) best = { ball: b, score };
    }
    if (best) break;   /* byModel 依長度無序，找到第一個完整命中即取最長者 */
  }
  return best ? best.ball : null;
}

async function shopifyProducts(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) return [];
    const j = await res.json();
    return (j.products || []).map(p => ({
      title: p.title,
      image: p.images && p.images[0] ? p.images[0].src : '',
      vendor: p.vendor || '',
    }));
  } catch { return []; }
}

async function fetchHtml(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) return '';
    return await res.text();
  } catch { return ''; }
}

/* 從 HTML 取 og:image（優先），或第一張看起來像球的大圖 */
function ogImage(html) {
  const og = html.match(/og:image"\s*content="([^"]+)"/i);
  if (og) return og[1].replace(/&amp;/g, '&');
  return '';
}

/* ---- 來源 1：bowlingballs.com（跨品牌，量最大） ---- */
async function sourceBowlingballs(result) {
  console.log('\n=== bowlingballs.com（跨品牌） ===');
  let found = 0, seen = new Set();
  for (let page = 1; page <= 12; page++) {
    const ps = await shopifyProducts(`https://www.bowlingballs.com/collections/bowling-balls/products.json?limit=250&page=${page}`);
    if (!ps.length) break;
    for (const it of ps) {
      if (!it.image || seen.has(it.image)) continue;
      seen.add(it.image);
      /* vendor 欄位是商品品牌（跨品牌商店最可靠的線索），先用它當品牌提示 */
      const vendorBrand = brandFromText(it.vendor) || brandFromText(it.title);
      let ball = matchBall(it.title, vendorBrand || null);
      if (!ball) ball = matchBall(it.title, null);
      if (!ball) continue;
      const k = ballKeyOf(ball.brand, ball.model);
      if (result[k]) continue;
      result[k] = { url: fixUrl(it.image), brand: ball.brand, model: ball.model, source: 'bowlingballs.com', title: it.title };
      found++;
    }
    console.log(`  page ${page}: ${ps.length} 筆（累計 ${found}）`);
    if (ps.length < 250) break;
  }
  return found;
}

/* ---- 來源 2：各品牌 Shopify ---- */
const SHOPIFY = [
  { brand: 'Hammer', url: 'https://www.hammerbowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Ebonite', url: 'https://www.ebonite.com/collections/balls/products.json?limit=250' },
  { brand: 'Columbia 300', url: 'https://www.columbia300.com/collections/balls/products.json?limit=250' },
  { brand: 'Track', url: 'https://www.trackbowling.com/collections/balls/products.json?limit=250' },
];

/* WordPress / 自建平台：頁面上直接有 <img src> + <h2 class="c-tile__meta-title">型號 */
const HTML_SOURCES = [
  { brand: 'DV8', url: 'https://dv8bowling.com/products/balls/current' },
  { brand: 'DV8', url: 'https://dv8bowling.com/products/balls/retired' },
  { brand: 'Brunswick', url: 'https://brunswickbowling.com/products/balls/current' },
  { brand: 'Brunswick', url: 'https://brunswickbowling.com/products/balls/retired' },
  { brand: 'Radical', url: 'https://radicalbowling.com/products/balls/current' },
  { brand: 'Radical', url: 'https://radicalbowling.com/products/balls/retired' },
];

/* 解析 c-tile 產品卡：<img src="..."> ... <h2 class="c-tile__meta-title">型號</h2> */
function parseTiles(html) {
  const out = [];
  const re = /<figure class="c-tile__media">\s*<img src="([^"]+)"[^>]*>\s*<\/figure>\s*<div class="c-tile__meta">\s*<h2 class="c-tile__meta-title">([^<]+)<\/h2>/g;
  let m;
  while ((m = re.exec(html))) out.push({ image: m[1], title: m[2].trim() });
  return out;
}

async function sourceShopify(result) {
  let total = 0;
  for (const s of SHOPIFY) {
    const ps = await shopifyProducts(s.url);
    if (!ps.length) continue;
    let found = 0;
    for (const it of ps) {
      if (!it.image) continue;
      const ball = matchBall(it.title, s.brand);
      if (!ball) continue;
      const k = ballKeyOf(ball.brand, ball.model);
      if (result[k]) continue;
      result[k] = { url: fixUrl(it.image), brand: ball.brand, model: ball.model, source: s.brand + ' 官網', title: it.title };
      found++;
    }
    if (found) console.log(`  ${s.brand}: ${ps.length} 筆 → ${found} 顆`);
    total += found;
  }
  return total;
}

/* ---- 來源 2b：WordPress 品牌官網（DV8 / Brunswick / Radical）---- */
async function sourceHtmlTiles(result) {
  let total = 0;
  for (const s of HTML_SOURCES) {
    const html = await fetchHtml(s.url);
    if (!html) continue;
    const tiles = parseTiles(html);
    let found = 0;
    for (const t of tiles) {
      if (!t.image) continue;
      const ball = matchBall(t.title, s.brand);
      if (!ball) continue;
      const k = ballKeyOf(ball.brand, ball.model);
      if (result[k]) continue;
      result[k] = { url: fixUrl(t.image), brand: ball.brand, model: ball.model, source: s.brand + ' 官網', title: t.title };
      found++;
    }
    if (found) console.log(`  ${s.brand} (${s.url.split('/').slice(-2).join('/')}): ${tiles.length} 張卡 → ${found} 顆`);
    total += found;
  }
  return total;
}

/* ---- 來源 2c：sitemap 枚舉產品頁 → 取 og:image ---- */
const SITEMAP_SOURCES = [
  { brand: 'DV8', sitemap: 'https://dv8bowling.com/sitemaps-1-section-bowlerProducts-1-sitemap.xml' },
  { brand: 'Brunswick', sitemap: 'https://brunswickbowling.com/sitemaps-1-section-bowlerProducts-1-sitemap.xml' },
  { brand: 'Radical', sitemap: 'https://radicalbowling.com/sitemaps-1-section-bowlerProducts-1-sitemap.xml' },
  { brand: 'Columbia 300', sitemap: 'https://columbia300.com/sitemap_products_1.xml?from=1989847842931&to=8166012059763' },
];

async function sourceSitemap(result) {
  let total = 0;
  for (const s of SITEMAP_SOURCES) {
    const xml = await fetchHtml(s.sitemap);
    if (!xml) continue;
    const urls = [...new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&')))];
    let found = 0, checked = 0;
    const CONC = 6;
    let idx = 0;
    async function worker() {
      while (idx < urls.length) {
        const u = urls[idx++];
        if (!/\/products?\//i.test(u)) continue;
        const kGuess = ballKeyOf(s.brand, decodeURIComponent(u.split('/').pop().replace(/[-_]+/g, ' ')));
        if (result[kGuess]) continue;
        checked++;
        const html = await fetchHtml(u);
        const img = ogImage(html);
        if (!img || !/^https?:/i.test(img)) continue;
        const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
        const title = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        const label = (h1 ? h1[1] : title ? title[1] : '').trim();
        const ball = matchBall(label, s.brand)
          || matchBall(decodeURIComponent(u.split('/').pop().replace(/[-_]+/g, ' ')), s.brand);
        if (!ball) continue;
        const k = ballKeyOf(ball.brand, ball.model);
        if (result[k]) continue;
        result[k] = { url: fixUrl(img), brand: ball.brand, model: ball.model, source: s.brand + ' 官網', title: label };
        found++;
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));
    if (found) console.log(`  ${s.brand}: sitemap ${urls.length} 筆（查 ${checked} 頁）→ ${found} 顆`);
    total += found;
  }
  return total;
}

/* ---- 來源 3：commercebuild 官網（Storm / Roto Grip）—— 猜產品頁 URL 再取 og:image ---- */
async function sourceCommerceBuild(result) {
  console.log('\n=== Storm / Roto Grip 官網（commercebuild） ===');
  let found = 0, checked = 0;
  /* commercebuild 官網：直接解析商品列表頁的 data-itemno + 圖片路徑 + 型號文字 */
  const LIST_PAGES = [
    'https://www.stormbowling.com/products/equipment/bowling-balls/',
    'https://www.stormbowling.com/products/equipment/bowling-balls/?page=2',
  ];
  for (const lu of LIST_PAGES) {
    const html = await fetchHtml(lu);
    if (!html) continue;
    const items = html.split(/<li class="item variant"/).slice(1);
    for (const chunk of items) {
      const sku = chunk.match(/data-itemno="([^"]+)"/)?.[1];
      if (!sku) continue;
      const imgPath = chunk.match(/src="(https?:\/\/assets\.1\.commercebuild\.com\/[^"]+\.(?:png|jpe?g|webp))"/i)?.[1];
      if (!imgPath) continue;
      const texts = [...chunk.matchAll(/>([^<>]{2,40})</g)]
        .map(m => m[1].trim())
        .filter(t => t && !/^(Add to cart|New|More Info|Quick View|\$)/i.test(t) && /[A-Za-z]/.test(t));
      checked++;
      for (const t of texts) {
        const ball = matchBall(t, null);
        if (!ball) continue;
        const k = ballKeyOf(ball.brand, ball.model);
        if (result[k]) break;
        result[k] = { url: fixUrl(imgPath), brand: ball.brand, model: ball.model, source: 'stormbowling.com', title: t };
        found++;
        break;
      }
    }
  }
  console.log(`  列表頁解析 ${checked} 個商品 → ${found} 顆`);
  if (found) return found;

  const targets = db.filter(b => b.brand === 'Storm' || b.brand === 'Roto Grip');
  const CONC = 8;
  let idx = 0;
  async function worker() {
    while (idx < targets.length) {
      const b = targets[idx++];
      const k = ballKeyOf(b.brand, b.model);
      if (result[k]) continue;
      const slug = norm(b.model).replace(/ /g, '-');
      const brandSlug = norm(b.brand).replace(/ /g, '-');
      for (const path of [`${brandSlug}-${slug}-bowling-ball`, `${slug}-bowling-ball`]) {
        checked++;
        const html = await fetchHtml(`https://www.stormbowling.com/${path}`);
        const img = ogImage(html);
        if (img && /commercebuild/.test(img)) {
          result[k] = { url: fixUrl(img), brand: b.brand, model: b.model, source: 'stormbowling.com', title: b.model };
          found++;
          break;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(`  檢查 ${checked} 個網址 → ${found} 顆`);
  return found;
}

/* ---- 主流程 ---- */
let result = {};
try { result = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { result = {}; }
console.log(`既有 ${Object.keys(result).length} 顆`);

const a = await sourceBowlingballs(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
const b = await sourceShopify(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
const b2 = await sourceHtmlTiles(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
const b3 = await sourceSitemap(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
const c = await sourceCommerceBuild(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');

const brands = {};
for (const v of Object.values(result)) brands[v.brand] = (brands[v.brand] || 0) + 1;
console.log(`\n完成：共 ${Object.keys(result).length} 顆有真實球照（本次 +${a + b + b2 + b3 + c}）`);
console.log('品牌分布：', Object.entries(brands).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join('、'));
