/* 建立 bowwwl.com 球資料庫索引（型號 → 官方球照 URL）
 *
 * 為什麼需要：
 *   使用者回報「滑到不是球的圖片」。來源站（bowlersparadise / 官網 sitemap）
 *   自己的 featured_image 就配錯了 —— Storm Fast 拿到 KR Strikeforce 球包圖、
 *   Swag Ace 拿到 ELITE 球包圖、Storm Mix-* 拿到 Marvel Maxx 圖。
 *   爬蟲層級擋不掉，必須換來源重新取圖。
 *
 *   bowwwl.com/bowling-ball-database 有全品牌全球款，slug 就是 <brand>-<model>，
 *   圖片檔名是 <brand>-<model>.png（例：columbia-300-ricochet-return.png），
 *   所以型號可以精準比對 —— 這是最可靠的自動修復來源。
 *
 * 快取：.bowwwl_index_cache.json（一天）
 *
 * 用法：node scraper/build_bowwwl_index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const CACHE = path.join(DIR, '.bowwwl_index_cache.json');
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

const dayKey = new Date().toISOString().slice(0, 10);
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
if (cache.day === dayKey && cache.index && Object.keys(cache.index).length) {
  console.log(`快取命中：${Object.keys(cache.index).length} 筆（${cache.day}）`);
  process.exit(0);
}

/* ---------- 1. 抓所有型號頁 ---------- */
console.log('=== 抓 bowwwl 型號清單 ===');
const slugs = new Set();
for (let page = 0; page <= 20; page++) {
  const html = await get(`https://www.bowwwl.com/bowling-ball-database?page=${page}`);
  if (!html) { console.log(`  第 ${page} 頁: 抓取失敗`); break; }
  const found = [...html.matchAll(/href="\/bowling-ball-database\/([a-z0-9-]+\/[a-z0-9-]+)"/g)].map(m => m[1]);
  let added = 0;
  for (const s of found) if (!slugs.has(s)) { slugs.add(s); added++; }
  console.log(`  第 ${page} 頁: ${slugs.size} 筆（新增 ${added}）`);
  if (added === 0 && page > 0) break;
  await sleep(350);
}
console.log(`\n共 ${slugs.size} 個型號頁`);

/* ---------- 2. 抓每頁球照 ---------- */
console.log('\n=== 抓各型號頁球照 ===');
const index = {};
let done = 0;
for (const slug of slugs) {
  const html = await get(`https://www.bowwwl.com/bowling-ball-database/${slug}`);
  done++;
  if (done % 100 === 0) console.log(`  ${done}/${slugs.size}`);

  /* 球照：/sites/default/files/styles/ball_image_main/public/balls/<file> */
  let url = '';
  /* 優先抓絕對路徑（含 balls/ 目錄、檔名含型號） */
  /* 頁面同時用絕對（https://www.bowwwl.com/sites/...）與相對（/sites/...）路徑 */
  const paths = [
    ...html.matchAll(/https?:\/\/www\.bowwwl\.com(\/sites\/default\/files\/[^"'?\s]*?balls\/[^"'?\s]+)/g),
    ...html.matchAll(/(\/sites\/default\/files\/[^"'?\s]*?balls\/[^"'?\s]+)/g),
  ].map(x => x[1]);
  /* 優先 ball_image_main（主圖），其次 ball_grid */
  const pick = paths.find(p => p.includes('/ball_image_main/'))
    || paths.find(p => p.includes('/ball_grid/'))
    || paths[0];
  if (pick) {
    url = 'https://www.bowwwl.com' + pick.split('?')[0];
    /* 檔名 <brand>-<model>.png */
    const fname = url.split('/').pop().replace(/\.[a-z]+$/i, '');
    const key = norm(fname);
    if (key && !index[key]) {
      const [brand, ...rest] = slug.split('/');
      index[key] = {
        brand: brand.replace(/-/g, ' '),
        model: rest.join('/').replace(/-/g, ' '),
        url,
        page: `https://www.bowwwl.com/bowling-ball-database/${slug}`,
      };
    }
  }
  await sleep(110);
}

fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index }, null, 1));
console.log(`\n✅ 索引 ${Object.keys(index).length} 筆 → scraper/.bowwwl_index_cache.json`);
