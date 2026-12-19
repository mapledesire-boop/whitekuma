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

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const OUT = path.join(DIR, 'ball_images.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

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

/* 比對標題 → 資料庫的球
 * 官網標題常帶顏色/材質後綴：
 *   "Hammer Blacklist Bowling Ball"  → Hammer / Blacklist
 *   "Storm Pitch Black 78 Urethane Bowling Ball" → Storm / Pitch Black 78
 * 做法：去掉品牌前綴與 "bowling ball" 等尾綴，再找最長的模型匹配。 */
const NOISE = /\b(bowling ball|bowling balls|ball|balls|pro|new|oz|lbs)\b/g;

function matchBall(title, brandHint) {
  let t = norm(title);
  if (!t) return null;
  t = t.replace(/\s*\b(bowling ball|bowling balls)\b\s*/g, ' ');
  const brandNorm = brandHint ? norm(brandHint) : '';
  if (brandNorm && t.startsWith(brandNorm + ' ')) t = t.slice(brandNorm.length).trim();

  let best = null;
  for (const [nm, list] of byModel) {
    let hit = false;
    if (t === nm) hit = true;
    else if (t.startsWith(nm + ' ')) hit = true;
    else if (nm.startsWith(t + ' ')) hit = true;
    else if ((' ' + t + ' ').includes(' ' + nm + ' ')) hit = true;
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
      const ball = matchBall(it.title, null);
      if (!ball) continue;
      const k = ballKeyOf(ball.brand, ball.model);
      if (result[k]) continue;
      result[k] = { url: it.image, brand: ball.brand, model: ball.model, source: 'bowlingballs.com', title: it.title };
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
  { brand: 'Columbia 300', url: 'https://www.columbia300.com/collections/bowling-balls/products.json?limit=250' },
  { brand: 'Columbia 300', url: 'https://www.columbia300.com/collections/balls/products.json?limit=250' },
  { brand: 'DV8', url: 'https://www.dv8bowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Swag', url: 'https://www.swagbowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Brunswick', url: 'https://www.brunswickbowling.com/collections/bowling-balls/products.json?limit=250' },
  { brand: 'Motiv', url: 'https://www.motivbowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Track', url: 'https://www.trackbowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Radical', url: 'https://www.radicalbowling.com/collections/balls/products.json?limit=250' },
  { brand: 'Faball', url: 'https://www.faball.com/collections/balls/products.json?limit=250' },
  { brand: '900 Global', url: 'https://www.900global.com/collections/balls/products.json?limit=250' },
  { brand: 'Roto Grip', url: 'https://www.stormbowling.com/collections/roto-grip/products.json?limit=250' },
  { brand: 'Storm', url: 'https://www.stormbowling.com/collections/storm/products.json?limit=250' },
];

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
      result[k] = { url: it.image, brand: ball.brand, model: ball.model, source: s.brand + ' 官網', title: it.title };
      found++;
    }
    if (found) console.log(`  ${s.brand}: ${ps.length} 筆 → ${found} 顆`);
    total += found;
  }
  return total;
}

/* ---- 來源 3：commercebuild 官網（Storm / Roto Grip）—— 猜產品頁 URL 再取 og:image ---- */
async function sourceCommerceBuild(result) {
  console.log('\n=== Storm / Roto Grip 官網（commercebuild） ===');
  let found = 0, checked = 0;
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
          result[k] = { url: img, brand: b.brand, model: b.model, source: 'stormbowling.com', title: b.model };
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
const c = await sourceCommerceBuild(result);
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');

const brands = {};
for (const v of Object.values(result)) brands[v.brand] = (brands[v.brand] || 0) + 1;
console.log(`\n完成：共 ${Object.keys(result).length} 顆有真實球照（本次 +${a + b + c}）`);
console.log('品牌分布：', Object.entries(brands).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join('、'));
