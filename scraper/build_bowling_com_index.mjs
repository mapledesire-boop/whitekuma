/* 建立 bowling.com 全球目錄索引（品牌 + 型號 → 商品頁 + 主圖 URL）
 *
 * 用途：自動修復錯配的球圖。
 *
 * 為什麼需要：
 *   使用者回報「滑到不是球的圖片」。查到的實例：
 *     Storm | Fast          → KR Strikeforce 保齡球包
 *     Swag | Ace            → ELITE 保齡球包
 *     Storm | Mix - *       → Marvel Maxx 的圖
 *     Motiv | Jackal Ghost V2 → Hammer Fallout 的圖
 *     900 Global | Viking Conquest → Roto Grip Hustle SOS 的圖
 *   這些錯圖來自來源站的 featured_image / sitemap，是來源站自己的資料錯誤，
 *   所以爬蟲層級擋不掉 —— 必須「換一個來源重新取圖」。
 *
 *   bowling.com 的 /shopping/all/bowling-balls/all 是全品牌全球款目錄，
 *   每個商品頁的主圖 CDN 檔名就是 <brand>-<model>-bowling-ball-<id>.jpg，
 *   檔名自帶型號 → 可以當成可信的交叉比對來源。
 *
 * 快取：.bowling_com_index_cache.json（一天）
 *
 * 用法：
 *   node scraper/build_bowling_com_index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const CACHE = path.join(DIR, '.bowling_com_index_cache.json');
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

/* ---------- 快取 ---------- */
const dayKey = new Date().toISOString().slice(0, 10);
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
if (cache.day === dayKey && cache.index && Object.keys(cache.index).length) {
  console.log(`快取命中：${Object.keys(cache.index).length} 筆（${cache.day}）`);
  process.exit(0);
}

/* ---------- 抓分類清單 ---------- */
console.log('=== 抓 bowling.com 全目錄清單 ===');
const slugs = new Set();
for (let page = 1; page <= 60; page++) {
  const html = await get(`https://www.bowling.com/shopping/all/bowling-balls/all?page=${page}`);
  if (!html) { console.log(`  第 ${page} 頁: 抓取失敗，停止`); break; }
  const found = [...html.matchAll(/href="\/products\/([^"?]+\.htm)"/g)].map(m => m[1]);
  let added = 0;
  for (const s of found) { if (!slugs.has(s)) { slugs.add(s); added++; } }
  if (page % 5 === 0 || added === 0) console.log(`  第 ${page} 頁: ${slugs.size} 筆（新增 ${added}）`);
  if (added === 0 && page > 1) break;     // 沒有新項目 → 到底了
  await sleep(400);
}
console.log(`\n共 ${slugs.size} 個商品頁`);

/* ---------- 逐頁抓主圖 ---------- */
console.log('\n=== 抓各商品頁主圖 ===');
const index = {};
let done = 0;
for (const slug of slugs) {
  const html = await get(`https://www.bowling.com/products/${slug}`);
  done++;
  if (done % 100 === 0) console.log(`  ${done}/${slugs.size}`);

  /* 標題與品牌 */
  const titleM = html.match(/<title>([^<]*)<\/title>/i);
  const title = titleM ? titleM[1].replace(/&#x2B;/g, '+').replace(/Bowling Balls.*$/i, '').trim() : '';

  /* 主圖：優先取 og:image，其次 productimages 裡檔名含 bowling-ball 的 */
  let img = '';
  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (og) img = og[1];
  if (!/productimages/.test(img)) {
    const cands = [...html.matchAll(/cdn-images\.bowling\.com\/productimages\/([^"?]+)/g)].map(x => x[1]);
    const ball = cands.filter(c => /bowling-ball/.test(c));
    if (ball.length) img = 'https://cdn-images.bowling.com/productimages/' + ball[0];
    else if (cands.length) img = 'https://cdn-images.bowling.com/productimages/' + cands[0];
  }
  if (!img || !title) continue;

  /* 鍵策略：用「商品標題」與「slug」兩種正規化形式。
   * 為什麼不用圖片檔名拆品牌/型號：bowling.com 的檔名沒有品牌分隔符，
   * 像 brunswick-tzone-night-sky-bowling-ball-24439.jpg 分不出哪段是品牌。
   * 但標題「Storm Mix Purple/White/Blue」是完整且可靠的品牌+型號。
   */
  const cleanTitle = title
    .replace(/\s*\|\s*.*$/i, '')          // 去掉「| Ships Free」「| Free Shipping」
    .replace(/\s*Bowling Balls?\s*$/i, '')
    .trim();
  const rec = { title: cleanTitle, url: img.startsWith('//') ? 'https:' + img : img, page: `https://www.bowling.com/products/${slug}` };

  const keys = new Set();
  keys.add(norm(cleanTitle));
  keys.add(norm(slug.replace(/-/g, ' ')));
  keys.add(norm(title));
  for (const k of keys) {
    if (k && !index[k]) index[k] = rec;
  }
  await sleep(120);
}

fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index }, null, 1));
console.log(`\n✅ 索引 ${Object.keys(index).length} 筆 → scraper/.bowling_com_index_cache.json`);
