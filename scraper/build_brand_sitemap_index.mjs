/* 建立「品牌官網 sitemap 圖片索引」（球名 → 官方球照）
 *
 * 為什麼需要：
 *   使用者回報「滑到不是球的圖片」。來源站（bowlersparadise 等）的
 *   featured_image 本身配錯 —— Storm Fast 拿到 KR Strikeforce 球包圖、
 *   Swag Ace 拿到 ELITE 球包圖、Columbia 300 World Beater 拿到 Wired 圖。
 *   爬蟲層級擋不掉，必須「換一個來源重新取圖」。
 *
 *   品牌官網的 Shopify sitemap 同時提供 <image:title>（球名）與
 *   <image:loc>（圖片 URL），可以精準比對型號 → 最不容易配錯。
 *
 * 支援的 sitemap 格式：
 *   - sitemapindex → 找 products / images 子 sitemap
 *   - urlset + <image:image><image:loc> + <image:title>
 *   - urlset + <url><loc> + <image:loc>（無 title → 用 URL slug 當型號）
 *
 * 快取：.brand_sitemap_index_cache.json（一天）
 *
 * 用法：node scraper/build_brand_sitemap_index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const CACHE = path.join(DIR, '.brand_sitemap_index_cache.json');
const UA = 'Mozilla/5.0 (compatible; whitekuma-index-builder/1.0)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return '';
    return await r.text();
  } catch { return ''; }
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 品牌官網 → sitemap 入口 */
const SITEMAP_ROOTS = {
  'Columbia 300': ['https://columbia300.com/sitemap.xml'],
  'Swag': ['https://www.swagbowling.com/wp-sitemap.xml'],
  'Storm': ['https://stormbowling.com/sitemap_index.xml', 'https://www.stormbowling.com/sitemap_index.xml'],
  'Motiv': ['https://www.motivbowling.com/sitemap.xml'],
  'Brunswick': ['https://www.brunswick.com/sitemap.xml'],
  'Ebonite': ['https://ebonite.com/sitemap.xml'],
  'Hammer': ['https://hammerbowling.com/sitemap.xml'],
  'Track': ['https://trackbowling.com/sitemap.xml'],
  'Radical': ['https://radicalbowling.com/sitemap.xml'],
  'Roto Grip': ['https://www.rotogrip.com/sitemap.xml'],
  '900 Global': ['https://www.900global.com/sitemap.xml'],
  'DV8': ['https://dv8bowling.com/sitemap.xml'],
  'KR Strikeforce': ['https://krstrikeforce.com/sitemap.xml'],
  'On The Ball Bowling': ['https://ontheballbowling.com/sitemap.xml'],
};

const dayKey = new Date().toISOString().slice(0, 10);
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
if (cache.day === dayKey && cache.index && Object.keys(cache.index).length) {
  console.log(`快取命中：${Object.keys(cache.index).length} 筆（${cache.day}）`);
  process.exit(0);
}

const index = {};

function addRecord(brand, title, url, page) {
  const key = norm(brand + ' ' + title);
  if (!key || !url) return;
  if (!index[key]) index[key] = { brand, model: title, url, page };
}

/* 解析 urlset：同時抓 <image:loc> 與 <image:title> */
function parseUrlset(xml, brand) {
  let n = 0;
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = block.match(/<loc>([^<]+)<\/loc>/);
    if (!loc) continue;
    const page = loc[1].trim();

    const imgLoc = block.match(/<image:loc>([^<]+)<\/image:loc>/);
    if (!imgLoc) continue;
    const img = imgLoc[1].trim();

    /* 型號：優先 image:title，否則用頁面 URL 的 slug */
    const imgTitle = block.match(/<image:title>([^<]*)<\/image:title>/);
    let title = imgTitle ? imgTitle[1].trim() : '';
    if (!title) {
      const slug = page.split('/').filter(Boolean).pop() || '';
      title = decodeURIComponent(slug).replace(/\.(html?|php)$/i, '').replace(/[-_]+/g, ' ');
    }
    if (!title) continue;
    addRecord(brand, title, img, page);
    n++;
  }
  return n;
}

async function walk(brand, url, depth = 0) {
  const xml = await get(url);
  if (!xml || depth > 3) return 0;
  let n = 0;

  if (/<sitemapindex/i.test(xml)) {
    /* 索引 → 只跟 products / images / p 各類子 sitemap */
    const kids = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x => x[1].replace(/&amp;/g, '&').trim());
    for (const k of kids) {
      if (!/product|image|page|category|content|brand/i.test(k)) continue;
      n += await walk(brand, k, depth + 1);
    }
  } else if (/<urlset/i.test(xml)) {
    n = parseUrlset(xml, brand);
    /* 沒有 image:loc 的 urlset（例如 Storm）→ 改抓產品頁的 og:image */
    if (n === 0) {
      const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
        .map(x => x[1].trim())
        .filter(u => /bowling-ball|\/products\//i.test(u));
      console.log(`    ${brand}: ${pages.length} 個產品頁待抓`);
      let got = 0;
      for (const pg of pages) {
        const html = await get(pg);
        if (!html) continue;
        const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
          || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
        if (!og) continue;
        const img = og[1];
        if (/logo|icon|favicon/i.test(img)) continue;
        const slug = decodeURIComponent(pg.split('/').filter(Boolean).pop() || '')
          .replace(/\.(html?|php)$/i, '')
          .replace(/[-_]+/g, ' ')
          .replace(/\s*bowling ball\s*$/i, '')
          .trim();
        if (!slug) continue;
        addRecord(brand, slug, img, pg);
        got++;
        await sleep(90);
      }
      n = got;
    }
  }
  return n;
}

for (const [brand, roots] of Object.entries(SITEMAP_ROOTS)) {
  let total = 0;
  for (const r of roots) {
    const got = await walk(brand, r);
    if (got > 0) { total += got; break; }
    await sleep(200);
  }
  console.log(`  ${brand}: ${total} 筆`);
  await sleep(300);
}

fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index }, null, 1));
console.log(`\n✅ 索引 ${Object.keys(index).length} 筆 → scraper/.brand_sitemap_index_cache.json`);
