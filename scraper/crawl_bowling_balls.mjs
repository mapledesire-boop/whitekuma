/* 保齡球規格爬蟲：抓全 2,425 顆球的 RG / Diff / Core / Coverstock / 上市日期
 *
 * 資料來源：https://rerackbowling.com/balls
 *   - 列表頁 ?page=N，每頁 48 顆，共 51 頁
 *   - 規格在每顆球的詳細頁 /balls/<slug>，藏在 Next.js RSC payload
 *     （self.__next_f.push([1,"..."]) 串接後做 JSON 字串 unescape）
 *
 * 用法：node scraper/crawl_bowling_balls.mjs [maxPages]
 * 輸出：scraper/bowling_balls.json
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://rerackbowling.com';
const OUT = path.join(process.cwd(), 'scraper', 'bowling_balls.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

/* 把 RSC payload 從 HTML 抽出來。
   注意：不能用單一 regex 抓整段（巢狀引號會讓 regex 失敗），
   要用 indexOf 逐段切出 [1,"..."] 的內容再串起來。 */
function decodeRsc(html) {
  const parts = [];
  let idx = 0;
  while ((idx = html.indexOf('self.__next_f.push(', idx)) !== -1) {
    const end = html.indexOf('])', idx);
    if (end === -1) break;
    const seg = html.slice(idx, end + 2);
    const m = seg.match(/\[1,"((?:[^"\\]|\\.)*)"\]/);
    if (m) parts.push(m[1]);
    idx = end + 2;
  }
  let buf = parts.join('');
  try { buf = JSON.parse('"' + buf + '"'); } catch { /* 保持原樣 */ }
  return buf;
}

/* 規格表在 RSC payload 裡是 dt/dd 配對：
   ["$","dt",null,{...,"children":"Coverstock"}]
   ["$","dd",null,{...,"children":["S62 Hybrid","$undefined"]}]
   所以取值要找「label 之後、下一個 dd 的 children 第一個字串」。 */
const KNOWN_LABELS = new Set([
  'Core', 'Coverstock', 'Cover type', 'Factory finish', 'Released',
  'Surface', 'Layout', 'Weight', 'Brand', 'Color', 'Length', 'Rigid',
]);

function pickSpecValue(payload, label) {
  const at = payload.indexOf(`"children":"${label}"`);
  if (at === -1) return null;
  const win = payload.slice(at, at + 600);
  /* dt = label 之後的第一個 dd */
  const dd = win.match(/\"\$dd\",null,\{[^}]*"children":\["([^"]{1,80})"/);
  if (dd) return dd[1];
  const dd2 = win.match(/"children":\["([^"]{1,80})"/);
  if (dd2) return dd2[1];
  return null;
}

/* 三大數字卡片：RG / Differential / Int. diff */
function pickNumberCard(payload, label) {
  const key = `"children":"${label}"`;
  const at = payload.indexOf(key);
  if (at === -1) return null;
  const win = payload.slice(at, at + 700);
  const m = win.match(/"children":"(\d\.\d{2,3})"/);
  return m ? m[1] : null;
}

/* 標題列：品牌在麵包屑（/balls?brand=X 的連結文字），型號是 h1 的第二段 */
function pickBrandModel(payload) {
  /* 麵包屑：href="/balls?brand=..." 後面的 children */
  const mBrand = payload.match(/"href":"\/balls\?brand=[^"]*","className":"[^"]*","children":"([^"]{1,40})"/);
  /* h1：children:[span children=BRAND, " ", span children=MODEL] */
  const mModel = payload.match(/"children":\[\["\$","span",null,\{[^}]*"children":"[^"]{1,40}"\}\]," ",\["\$","span",null,\{[^}]*"children":"([^"]{1,70})"\}\]\]/);
  return {
    brand: mBrand ? mBrand[1] : null,
    model: mModel ? mModel[1] : null,
  };
}

/* 節流 + 429 重試：連續抓 2400+ 頁會被 rate limit，
   必須自己放慢並且尊重 Retry-After */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let lastRequestAt = 0;
const MIN_GAP_MS = 350;   /* 每次請求至少間隔 350ms */

async function get(url, { retries = 5 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const wait = Math.max(0, MIN_GAP_MS - (Date.now() - lastRequestAt));
    if (wait) await sleep(wait);
    lastRequestAt = Date.now();
    let res;
    try {
      /* 一定要帶 timeout：沒有 AbortSignal 的話，socket 卡住會讓 fetch 永久掛著，
         整支爬蟲會停住（之前就出現過 fetch failed 導致整顆球被丟掉）。 */
      res = await fetch(url, {
        headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      /* 網路層錯誤（連線被 reset、逾時、DNS 抖动…）是可重試的，
         不能直接讓整顆球被判定抓取失敗而從資料庫消失。 */
      const msg = (e && e.name) ? `${e.name}: ${e.message}` : String(e);
      if (attempt >= retries) throw new Error(`網路錯誤 ${msg}`);
      const waitMs = (attempt + 1) * 2000;
      console.log(`  ⚠️ 連線失敗（${msg}），${Math.round(waitMs / 1000)}s 後重試 (${url.slice(0, 70)})`);
      await sleep(waitMs);
      continue;
    }
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after')) || 0;
      const waitMs = ra ? ra * 1000 : (attempt + 1) * 4000;
      console.log(`  ⏳ 429 限流，等 ${Math.round(waitMs / 1000)}s 後重試 (${url.slice(0, 70)})`);
      await sleep(waitMs);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.text();
  }
  throw new Error(`429 過後仍失敗 ${url}`);
}

const SLUG_CACHE = path.join(process.cwd(), 'scraper', '.slug_cache.json');
const BALL_CACHE = path.join(process.cwd(), 'scraper', '.ball_cache.json');

async function listSlugs(maxPages) {
  const seen = new Set();
  const slugs = [];
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(SLUG_CACHE, 'utf8')); } catch { /* 首次 */ }
  for (let page = 1; page <= maxPages; page++) {
    if (cache[page]) {
      cache[page].forEach(s => seen.add(s));
      slugs.push(...cache[page]);
      console.log(`  第 ${page} 頁: 快取 ${cache[page].length}（累計 ${slugs.length}）`);
      continue;
    }
    const html = await get(`${BASE}/balls?page=${page}`);
    const found = [...new Set([...html.matchAll(/\/balls\/([a-z0-9\-]+)/g)].map(m => m[1]))];
    const fresh = found.filter(s => !seen.has(s) && s !== 'finder');
    fresh.forEach(s => seen.add(s));
    slugs.push(...fresh);
    cache[page] = fresh;
    fs.writeFileSync(SLUG_CACHE, JSON.stringify(cache), 'utf8');
    console.log(`  第 ${page} 頁: +${fresh.length}（累計 ${slugs.length}）`);
    if (!fresh.length) break;
  }
  return slugs;
}

async function fetchBall(slug) {
  try {
    const html = await get(`${BASE}/balls/${slug}`);
    const payload = decodeRsc(html);
    if (!payload) return null;
    const { brand } = pickBrandModel(payload);
    /* 型號：slug 去掉品牌前綴後把 - 換回空白（slug 是權威且穩定） */
    const modelFromSlug = (() => {
      let sl = slug;
      /* 去掉品牌前綴：品牌在 slug 裡是前幾段（例如 900-global-...） */
      if (brand) {
        const brandSlug = brand.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (sl.startsWith(brandSlug)) sl = sl.slice(brandSlug.length).replace(/^-+/, '');
      }
      return sl.split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
    })();
    const ball = {
      slug,
      brand,
      model: modelFromSlug,
      rg: pickNumberCard(payload, 'RG'),
      differential: pickNumberCard(payload, 'Differential'),
      intDiff: pickNumberCard(payload, 'Int. diff'),
      core: pickSpecValue(payload, 'Core'),
      coverstock: pickSpecValue(payload, 'Coverstock'),
      coverType: pickSpecValue(payload, 'Cover type'),
      finish: pickSpecValue(payload, 'Factory finish'),
      released: pickSpecValue(payload, 'Released'),
      surface: pickSpecValue(payload, 'Surface'),
      layout: pickSpecValue(payload, 'Layout'),
      weight: pickSpecValue(payload, 'Weight'),
    };
    /* 上市日期在 header 的第一個 div：
       有日期時是 "children":"Aug 2020" 或 "children":"2005"；
       沒日期時該位置是 null（例如 ReRack 本身沒記錄的舊球）。
       payload 內部的引號是跳脫的 \"，regex 要容忍跳脫引號。 */
    const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
    const mDate = payload.match(new RegExp('"children":"((?:' + MONTHS + ') \\d{4}|\\d{4})"'))
      || payload.match(new RegExp('"children":\\"((?:' + MONTHS + ') \\d{4}|\\d{4})\\"'));
    ball.releaseDate = mDate ? mDate[1] : null;
    /* released 欄位抓到的是表格狀態列（"Released"/"In Production"），不是日期 */
    if (!ball.releaseDate && /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$/.test(ball.released || '')) {
      ball.releaseDate = ball.released;
    }
    /* 狀態列（Released / In Production / Discontinued）另外存 */
    ball.status = /^(Released|In Production|Discontinued|Production)$/.test(ball.released || '')
      ? ball.released
      : (/^(In Production|Discontinued)$/.test(ball.coverstock || '') ? ball.coverstock : null);
    if (!ball.rg && !ball.differential) return null;
    return ball;
  } catch (e) {
    console.log(`  ❌ ${slug}: ${e.message}`);
    return null;
  }
}

const maxPages = Number(process.argv[2] || 60);
console.log('=== 1. 抓列表 slug ===');
const slugs = await listSlugs(maxPages);
console.log(`\n共 ${slugs.length} 顆\n=== 2. 抓規格 ===`);

let ballCache = {};
try { ballCache = JSON.parse(fs.readFileSync(BALL_CACHE, 'utf8')); } catch { /* 首次 */ }

const balls = [];
let done = 0;
for (const slug of slugs) {
  if (ballCache[slug]) {
    if (ballCache[slug]) balls.push(ballCache[slug]);
    done++;
    continue;
  }
  const b = await fetchBall(slug);
  if (b) {
    balls.push(b);
    ballCache[slug] = b;
    if (done % 25 === 0) fs.writeFileSync(BALL_CACHE, JSON.stringify(ballCache), 'utf8');
  }
  done++;
  if (done % 50 === 0) {
    fs.writeFileSync(BALL_CACHE, JSON.stringify(ballCache), 'utf8');
    console.log(`  進度 ${done}/${slugs.length}（有效 ${balls.length}）`);
  }
}
fs.writeFileSync(BALL_CACHE, JSON.stringify(ballCache), 'utf8');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(balls, null, 2), 'utf8');
console.log(`\n完成：${balls.length}/${slugs.length} 顆有完整規格 → ${OUT}`);
