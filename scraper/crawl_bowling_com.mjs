#!/usr/bin/env node
/**
 * 從 bowling.com 抓完整球目錄（含 plastic / spare 球）。
 *
 * 為什麼需要這支：
 *   既有球庫來自 rerackbowling.com，只涵蓋「可訂做的正式球」，
 *   缺少 plastic / spare 球（例如 Brunswick Paint Splatter Viz-A-Ball）。
 *   bowling.com 有全品牌目錄，且明確標示 SPARE BALL。
 *
 * 輸出：scraper/bowling_com_balls.json
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'scraper', 'bowling_com_balls.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const BRANDS = [
  'brunswick', 'storm', 'hammer', 'ebonite', 'motiv', 'radical',
  'columbia-300', 'roto-grip', 'track', 'dv8', '900-global', 'kr-strikeforce',
  'elite', 'ontheballbowling',
];
/* 額外掃描的分類（塑膠球 / spare / 特殊系列） */
const EXTRA_CATS = ['plastic-balls', 'closeouts', 'kids-balls'];

const BASE = 'https://www.bowling.com';

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function decode(s) {
  return String(s || '')
    .replace(/&#x2B;/g, '+').replace(/&#xA0;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
}

async function get(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.text();
    } catch (e) {
      if (attempt === 2) throw e;
      await sleep(2000 * (attempt + 1));
    }
  }
}

function parseListings(html) {
  const out = [];
  const seen = new Set();
  const re = /href="\/products\/([a-z0-9\-]+)\.htm"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[1];
    if (slug === 'bowling-com-email-gift-certificate') continue;
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push({ slug, url: BASE + '/products/' + slug + '.htm' });
  }
  return out;
}

/* 品牌 slug → 顯示名 */
const BRAND_NAMES = {
  'brunswick': 'Brunswick', 'storm': 'Storm', 'hammer': 'Hammer', 'ebonite': 'Ebonite',
  'motiv': 'Motiv', 'radical': 'Radical', 'columbia-300': 'Columbia 300',
  'roto-grip': 'Roto Grip', 'track': 'Track', 'dv8': 'DV8', '900-global': '900 Global',
  'kr-strikeforce': 'KR Strikeforce', 'elite': 'Elite', 'ontheballbowling': 'On The Ball Bowling',
};

/* bowling.com 的 slug 開頭就是品牌（部分品牌是兩段，如 brunswick / 900-global） */
function brandFromSlug(slug, fallback) {
  const two = slug.split('-');
  const cand2 = two.slice(0, 2).join('-');
  if (BRAND_NAMES[cand2]) return BRAND_NAMES[cand2];
  const cand1 = two[0];
  if (BRAND_NAMES[cand1]) return BRAND_NAMES[cand1];
  return BRAND_NAMES[fallback] || null;
}

function parseProduct(html, item) {
  const res = { ...item, imageUrl: '', isSpare: false, tags: [], description: '' };

  const og = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i);
  if (og) {
    let u = decode(og[1]);
    if (u.startsWith('//')) u = 'https:' + u;
    res.imageUrl = u;
  }

  const titleRaw = (() => {
    const ogT = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i);
    if (ogT) return ogT[1];
    const h1 = html.match(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i);
    if (h1) return h1[1].replace(/<[^>]+>/g, '');
    const t = html.match(/<title[^>]*>([^<]+)/i);
    return t ? t[1] : '';
  })();
  const title = decode(titleRaw).replace(/\s+/g, ' ').trim();
  res.title = title;

  /* 型號：去掉結尾的 "Bowling Balls"、"+ FREE SHIPPING" 等行銷字樣 */
  let model = title
    .replace(/\s*\|\s*.*$/, '')
    .replace(/\s*\+\s*FREE SHIPPING\s*$/i, '')
    .replace(/\s*Bowling Balls?\s*$/i, '')
    .replace(/\s*Bowling Ball\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const brand = brandFromSlug(item.slug, item.brandSlug);
  if (brand && model.toLowerCase().startsWith(brand.toLowerCase() + ' ')) {
    model = model.slice(brand.length).trim();
  }
  res.brand = brand || '';
  res.model = model || title;

  /* bowling.com 商品資訊表（<strong>欄位</strong> … <span>值</span>）
     真實欄位：Coverstock / Ball Finish / Ball Featuring / Core / …
     導覽選單裡的「Plastic / Spare」是全站選單，不能用來判定。 */
  const specRows = [];
  const specRe = /<strong>([^<]{2,30})<\/strong>\s*<\/div>\s*<div[^>]*>([\s\S]{0,400}?)<\/div>/g;
  let sm;
  while ((sm = specRe.exec(html)) !== null) {
    const val = decode(sm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    specRows.push([decode(sm[1]).trim(), val]);
  }
  const spec = {};
  specRows.forEach(([k, v]) => { if (!(k in spec) && v) spec[k] = v; });
  res.spec = spec;

  /* 塑膠球 / spare 球：Coverstock = Plastic */
  if (/^plastic/i.test(spec.Coverstock || '')) res.isSpare = true;
  if (/plastic/i.test(spec['Ball Featuring'] || '')) res.isSpare = true;
  /* 保險：商品名本身含 SPARE BALL */
  if (/\bSPARE\s*BALL\b/i.test(title)) res.isSpare = true;
  /* 保險：分類頁 URL 含 plastic-balls */
  if (/plastic-balls/.test(item.url || '')) res.isSpare = true;
  res.tags = Object.keys(spec);

  const desc = html.match(/<meta[^>]+name="description"[^>]+content="([^"]+)"/i);
  if (desc) res.description = decode(desc[1]).replace(/<[^>]+>/g, '').trim();

  return res;
}

const items = new Map();

/* 分頁偵測：分類頁有 ?page=N，每頁約 42 筆
 * plastic-balls / spare-balls 各有 20 頁、kids-balls 19 頁，
 * 只抓第 1 頁會漏掉 500+ 顆球。 */
function lastPage(html) {
  const ps = [...html.matchAll(/[?&]page=(\d+)/g)].map((m) => +m[1]);
  return ps.length ? Math.max(...ps) : 1;
}

console.log('抓 bowling.com 分類頁…');
for (const brand of BRANDS) {
  const base = `${BASE}/shopping/${brand}/bowling-balls/all`;
  let found = 0;
  try {
    const first = await get(base);
    const pages = lastPage(first);
    for (let p = 1; p <= pages; p++) {
      const html = p === 1 ? first : await get(`${base}?page=${p}`);
      const list = parseListings(html);
      for (const it of list) if (!items.has(it.slug)) { it.brandSlug = brand; items.set(it.slug, it); }
      found += list.length;
      if (p < pages) await sleep(350);
    }
  } catch (e) {
    console.log(`  ⚠️  ${base} → ${e.message}`);
  }
  console.log(`  ${brand}: ${found} 連結（累計 ${items.size}）`);
  await sleep(400);
}

/* 全站塑膠球 / 特殊分類（spare 球主要集中在此） */
console.log('\n抓全站 plastic / spare 分類…');
for (const cat of EXTRA_CATS) {
  const base = `${BASE}/shopping/all/bowling-balls/${cat}`;
  try {
    const first = await get(base);
    const pages = lastPage(first);
    let n = 0;
    for (let p = 1; p <= pages; p++) {
      const html = p === 1 ? first : await get(`${base}?page=${p}`);
      const list = parseListings(html);
      for (const it of list) if (!items.has(it.slug)) { it.brandSlug = 'all'; items.set(it.slug, it); }
      n += list.length;
      if (p < pages) await sleep(350);
    }
    console.log(`  ${cat}: ${pages} 頁 / ${n} 連結（累計 ${items.size}）`);
  } catch (e) {
    console.log(`  ⚠️  ${base} → ${e.message}`);
  }
  await sleep(400);
}

/* 詳情快取：只抓沒見過的 slug。
 *
 * 為什麼需要： bowling.com 有 900+ 個產品，逐頁抓詳情要 35 分鐘。
 * 每日流程的 workflow timeout 只有 90 分鐘，扣掉其他步驟就很緊。
 * 而實際上每天新上架的球只有 0~5 顆。
 * 快取 key 用 slug + 產品頁 URL（URL 變了就是內容變了，要重抓）。
 *
 * TTL：球頁的規格／圖片偶爾會更新（改 SKU、換照片），只靠 URL 比對
 * 抓不到這種變動 → 每 TTL 天全量重抓一次當作定期校準。
 * 快取檔放 scraper/.bowling_com_cache.json（點檔，workflow 會一起 commit）。 */
const CACHE_FILE = path.join(ROOT, 'scraper', '.bowling_com_cache.json');
const TTL_DAYS = 7;
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { cache = {}; }

/* 過期的快取項目強制重抓 */
const now = Date.now();
let expired = 0;
for (const [k, v] of Object.entries(cache)) {
  /* 舊快取檔沒有 __fetchedAt → 視為剛抓過（不重抓，否則一次要 35 分鐘） */
  if (!v.__fetchedAt) { v.__fetchedAt = now; continue; }
  const age = now - v.__fetchedAt;
  if (age > TTL_DAYS * 86400000) {
    delete cache[k];
    expired++;
  }
}
if (expired) console.log(`  （${expired} 筆快取已過 ${TTL_DAYS} 天 → 重抓）`);

console.log(`\n共 ${items.size} 個產品，抓詳情…`);
const out = [];
let i = 0;
let cached = 0, fetched = 0;
for (const item of items.values()) {
  i++;
  const ck = item.slug + '|' + item.url;
  if (cache[ck]) {
    const { __fetchedAt, ...rec } = cache[ck];
    out.push(rec);
    cached++;
    if (i % 40 === 0) console.log(`  ${i}/${items.size}`);
    continue;
  }
  try {
    const html = await get(item.url);
    const parsed = parseProduct(html, item);
    out.push(parsed);
    cache[ck] = { ...parsed, __fetchedAt: now };
    fetched++;
    if (i % 40 === 0) console.log(`  ${i}/${items.size}`);
  } catch (e) {
    console.log(`  ⚠️  ${item.slug}: ${e.message}`);
  }
  await sleep(220);
}

/* 只保留這次用到的快取項目（清掉已下架的） */
const keep = {};
for (const item of items.values()) {
  const ck = item.slug + '|' + item.url;
  if (cache[ck]) keep[ck] = cache[ck];
}
fs.writeFileSync(CACHE_FILE, JSON.stringify(keep, null, 0));
console.log(`  快取命中 ${cached} | 新抓 ${fetched}`);

/* 輸出不含快取專用欄位 */
fs.writeFileSync(OUT, JSON.stringify(out.map(({ __fetchedAt, ...r }) => r), null, 2));
const spares = out.filter((x) => x.isSpare);
console.log(`\n✅ 寫入 ${OUT}`);
console.log(`   總數 ${out.length} | SPARE ${spares.length}`);
console.log('\nSpare 球（前 40 顆）:');
spares.slice(0, 40).forEach((s) => console.log(`   ${s.brand} | ${s.model} | ${s.imageUrl ? '🖼' : '—'}`));
console.log('\n有圖片的比例:', (out.filter((x) => x.imageUrl).length * 100 / out.length).toFixed(1) + '%');
