/* 保齡球真實球照爬蟲 v2 —— 全面補圖
 *
 * 策略：sitemap 枚舉各品牌「所有產品頁」（含已下架/退休款）→ 取 og:image
 *       比對到資料庫的球 → 記錄圖片 URL
 *
 * 產出兩個檔案：
 *   scraper/ball_images.json   { ballKey: {url, brand, model, source, title} }
 *   scraper/ball_images_local.json  { ballKey: {file, w, h, bytes} }  ← 縮圖下載後
 *
 * 用法：
 *   node scraper/crawl_ball_images2.mjs            只抓 URL
 *   node scraper/crawl_ball_images2.mjs --download  同時下載縮圖到 scraper/ballimg/
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
/* 縮圖放在 balls/ballimg/：短網址版（/balls/）與比較圖版都能用相對路徑 ballimg/xxx.webp */
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const OUT = path.join(DIR, 'ball_images.json');
const OUT_LOCAL = path.join(DIR, 'ball_images_local.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const WANT_DOWNLOAD = process.argv.includes('--download');

const ballKeyOf = (brand, model) =>
  String(brand + '|' + model).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_').replace(/^_+|_+$/g, '') || 'ball';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* ---- 型號索引（長度降冪，先配最精確的） ---- */
const byModel = new Map();
for (const b of db) {
  const nm = norm(b.model);
  if (!nm) continue;
  if (!byModel.has(nm)) byModel.set(nm, []);
  byModel.get(nm).push(b);
}
const modelEntries = [...byModel.entries()].sort((a, b) => b[0].length - a[0].length);

const MODIFIERS = new Set([
  'pearl', 'solid', 'pro', 'black', 'blue', 'red', 'green', 'gold', 'silver', 'purple',
  'pink', 'gray', 'grey', 'white', 'hybrid', 'chrome', 'hybridz', 'navy', 'orange',
  'clear', 'sport', 'team', 'base', 'edition', 'b', 'c', 'p', 'ii', 'iii', 'iv',
  'a', 'i', 'xl', 'plus', 'max', 'elite', 'prime', 'xtreme', 'ex', 'lg', 'md', 'x',
  'steel', 'copper', 'bronze', 'slate', 'ruby', 'sapphire', 'emerald', 'amber',
  'violet', 'maroon', 'burgundy', 'lime', 'yellow', 'brown', 'tan', 'beige',
  'crystal', 'sparkle', 'swirl', 'scales', 'dots', 'combo', 'original', 'classic',
  'legacy', 'tournament', 'game', 'ball', '2', '3', '4', 'xxl', 'inch', 'in',
]);
const onlyModifiers = (rest) => {
  const w = rest.split(' ').filter(Boolean);
  return !w.length || w.every(x => MODIFIERS.has(x));
};

const STOP_TITLES = new Set(['no', 'new', 'pro', 'ball', 'balls', 'bowling', 'the', 'and',
  'or', 'more', 'info', 'sale', 'shop', 'now', 'add', 'cart', 'home', 'products']);
const isUsableTitle = (t) => {
  const s = norm(t);
  if (s.length < 3 || STOP_TITLES.has(s)) return false;
  return /[a-z]/i.test(s);
};

/* 明確不是「球」的商品（包/鞋/配件/衣服…）—— 跳過以省時間 */
const NOT_A_BALL = /\b(bag|bags|tote|case|sleeve|shoe|shoes|slide|cleaner|clean|oil|wax|kit|holder|stand|ball rack|belt|towel|glove|gloves|shirt|tee|hoodie|hat|cap|pants|shorts|jacket|sleeves?|insert|grip|palm|thumb|drill|drilling|instruction|manual|warranty|register|service|spare|kit|coverstock|bag tag|marker|resin|replacement|care|guide|comparison|cart|checkout|wishlist|sale|deal|coupon|gift card|subscription|scorecard|pen|tape|adhesive|luminizer|cleaning brush|shammy|thumb tape|shoe cleaner|foot powder|deodorizer|sanitizer)/i;
/* 這些字樣出現時多半是配件，但若同時含 "bowling ball" 仍可能是球 */
const BALL_WORD = /\b(ball|balls)\b/i;

function looksLikeBallProduct(title, url) {
  const t = norm(title);
  const u = norm(url);
  /* 網址含 bowling-ball / -ball- 比較可能是球 */
  if (/\bball\b/.test(u) && !/\bball rack\b|\bball bag\b|\bball sleeve\b|\bball holder\b/.test(u)) {
    if (!/\b(bag|tote|case|sleeve|rack|holder|cover)\b/.test(u)) return true;
  }
  if (BALL_WORD.test(t) && !/\b(bag|tote|sleeve|rack|holder)\b/.test(t)) return true;
  if (NOT_A_BALL.test(t) && !/\bball\b/.test(t)) return false;
  return true;
}

const BRAND_ALIAS = new Map([
  ['storm', 'Storm'], ['roto grip', 'Roto Grip'], ['roto grip bowling', 'Roto Grip'],
  ['hammer', 'Hammer'], ['hammer bowling', 'Hammer'], ['ebonite', 'Ebonite'],
  ['motiv', 'Motiv'], ['brunswick', 'Brunswick'], ['radical', 'Radical'],
  ['track', 'Track'], ['track bowling', 'Track'], ['swag', 'Swag'],
  ['swag bowling', 'Swag'], ['dv8', 'DV8'], ['faball', 'Faball'],
  ['900 global', '900 Global'], ['900global', '900 Global'],
  ['columbia 300', 'Columbia 300'], ['columbia300', 'Columbia 300'],
]);
const brandFromText = (s) => {
  const t = norm(s);
  if (!t) return '';
  if (BRAND_ALIAS.has(t)) return BRAND_ALIAS.get(t);
  for (const [k, v] of BRAND_ALIAS) if (t.startsWith(k + ' ')) return v;
  return '';
};

/* 比對商品標題 → 資料庫球 */
function matchBall(title, brandHint) {
  let t = norm(title);
  if (!t) return null;
  t = t.replace(/\s*\b(bowling ball|bowling balls)\b\s*/g, ' ');
  t = t.replace(/\s*\b\d{1,2}\s*(lb|lbs|pound|pounds)\b.*$/i, '').trim();
  const bn = brandHint ? norm(brandHint) : '';
  if (bn && t.startsWith(bn + ' ')) t = t.slice(bn.length).trim();
  else if (bn) {
    t = t.replace(new RegExp('\\b' + bn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), ' ').trim();
  }
  if (!t) return null;
  let best = null;
  for (const [nm, list] of modelEntries) {
    let hit = false;
    if (t === nm) hit = true;
    else if (t.startsWith(nm + ' ')) hit = onlyModifiers(t.slice(nm.length).trim());
    else if (nm.startsWith(t + ' ')) hit = onlyModifiers(nm.slice(t.length).trim());
    else if ((' ' + t + ' ').includes(' ' + nm + ' ')) hit = true;
    if (!hit) continue;
    for (const b of list) {
      if (brandHint && b.brand !== brandHint) continue;
      const score = nm.length;
      if (!best || score > best.score) best = { ball: b, score };
    }
    if (best) break;
  }
  return best ? best.ball : null;
}

const fixUrl = (u) => String(u || '').replace(/^http:\/\//i, 'https://').trim();

async function fetchText(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xml,application/json' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) return '';
      return await res.text();
    } catch { /* retry */ }
  }
  return '';
}

function ogImage(html) {
  const og = html.match(/og:image"\s*content="([^"]+)"/i);
  if (og) return fixUrl(og[1].replace(/&amp;/g, '&'));
  /* 退回第一張看起來像球的大圖 */
  const imgs = [...html.matchAll(/<img[^>]+src="(https?:\/\/[^"]+\.(?:png|jpe?g|webp)[^"]*)"/gi)].map(m => fixUrl(m[1]));
  return imgs.find(u => /product|ball|cdn\.shopify|digitaloceanspaces|commercebuild/i.test(u)) || '';
}

function pageTitle(html) {
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1) return h1[1].trim();
  const t = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return t ? t[1].trim() : '';
}

/* ---- 來源定義 ---- */
/* kind: 'shopify' → 取 sitemap_products_*.xml；'wordpress' → 取 bowlerProducts sitemap */
const SOURCES = [
  { brand: 'Hammer', host: 'www.hammerbowling.com', kind: 'shopify' },
  { brand: 'Ebonite', host: 'www.ebonite.com', kind: 'shopify' },
  { brand: 'Columbia 300', host: 'www.columbia300.com', kind: 'shopify' },
  { brand: 'Track', host: 'www.trackbowling.com', kind: 'shopify' },
  { brand: null, host: 'www.bowlingballs.com', kind: 'shopify' },   /* 跨品牌 */
  { brand: 'DV8', host: 'dv8bowling.com', kind: 'wordpress' },
  { brand: 'Brunswick', host: 'brunswickbowling.com', kind: 'wordpress' },
  { brand: 'Radical', host: 'radicalbowling.com', kind: 'wordpress' },
  { brand: 'Swag', host: 'www.swagbowling.com', kind: 'woocommerce' },
  { brand: 'Motiv', host: 'www.motivbowling.com', kind: 'magento' },
];

async function listProductUrls(s) {
  const urls = new Set();
  const idx = await fetchText(`https://${s.host}/sitemap.xml`);
  const subs = [...idx.matchAll(/<loc>([^<]*sitemap[^<]*)<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  if (subs.length) {
    const picks = subs.filter(u => {
      if (s.kind === 'shopify') return /sitemap_products/i.test(u);
      if (s.kind === 'wordpress') return /bowlerProducts/i.test(u);
      if (s.kind === 'woocommerce') return /product-sitemap/i.test(u);
      return false;
    });
    for (const sm of picks) {
      const xml = await fetchText(sm);
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const u = m[1].replace(/&amp;/g, '&');
        if (/\/products?\//i.test(u)) urls.add(u);
      }
    }
  }
  if (!urls.size) {
    /* Magento：sitemap 直接就是產品 */
    if (s.kind === 'magento') {
      for (const m of idx.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const u = m[1].replace(/&amp;/g, '&');
        if (/\/products?\/[^/]+\.html/i.test(u)) urls.add(u);
      }
    }
  }
  return [...urls];
}

/* ---- 主流程：抓所有產品頁 ---- */
let result = {};
try { result = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { result = {}; }
console.log(`既有 ${Object.keys(result).length} 顆`);

const seenImg = new Set();
let checked = 0;

for (const s of SOURCES) {
  const urls = await listProductUrls(s);
  if (!urls.length) { console.log(`  ${s.brand || s.host}: 找不到產品清單`); continue; }
  let found = 0, got = 0;
  const CONC = 8;
  let idx = 0;
  async function worker() {
    while (idx < urls.length) {
      const u = urls[idx++];
      checked++;
      if (!looksLikeBallProduct(u.replace(/[-_]+/g, ' '), u)) continue;
      const html = await fetchText(u, 1);
      if (!html) continue;
      got++;
      const title = pageTitle(html);
      if (!isUsableTitle(title)) continue;
      const hint = s.brand || brandFromText(title);
      const ball = matchBall(title, hint || null);
      if (!ball) continue;
      const k = ballKeyOf(ball.brand, ball.model);
      if (result[k]) continue;
      const img = ogImage(html);
      if (!img || seenImg.has(img)) continue;
      seenImg.add(img);
      result[k] = { url: img, brand: ball.brand, model: ball.model, source: (s.brand || s.host) + ' 官網', title };
      found++;
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(`  ${s.brand || s.host}: ${urls.length} 頁（抓到 ${got}）→ 新增 ${found} 顆`);
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');
}

console.log(`\nURL 階段完成：共 ${Object.keys(result).length} 顆（查了 ${checked} 個頁面）`);

/* ---- 下載縮圖階段 ---- */
if (WANT_DOWNLOAD) {
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const local = {};
  try { Object.assign(local, JSON.parse(fs.readFileSync(OUT_LOCAL, 'utf8'))); } catch { /* fresh */ }

  const entries = Object.entries(result);
  let dl = 0, fail = 0, skip = 0;
  let di = 0;
  const CONC = 2;
  async function dlWorker() {
    while (di < entries.length) {
      const [k, v] = entries[di++];
      const file = k + '.webp';
      const fp = path.join(IMG_DIR, file);
      if (fs.existsSync(fp) && fs.statSync(fp).size > 1000) {
        const st = fs.statSync(fp);
        local[k] = { file, bytes: st.size };
        skip++;
        continue;
      }
      try {
        const res = await fetch(v.url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
        if (!res.ok) { fail++; continue; }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 2000) { fail++; continue; }
        const tmp = path.join(IMG_DIR, '_tmp_' + file + '.img');
        fs.writeFileSync(tmp, buf);
        /* ffmpeg 縮圖：長邊 420px，webp q=80 → 手機辨識用足夠，體積小 */
        await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
          '-vf', "scale='min(420,iw)':'min(420,ih)':force_original_aspect_ratio=decrease",
          '-quality', '80', '-compression_level', '6', fp]);
        fs.unlinkSync(tmp);
        const st = fs.statSync(fp);
        if (st.size < 800) { fs.unlinkSync(fp); fail++; continue; }
        local[k] = { file, bytes: st.size };
        dl++;
      } catch { fail++; }
    }
  }
  await Promise.all(Array.from({ length: CONC }, dlWorker));
  fs.writeFileSync(OUT_LOCAL, JSON.stringify(local, null, 1), 'utf8');
  const totalBytes = Object.values(local).reduce((a, v) => a + (v.bytes || 0), 0);
  console.log(`\n縮圖完成：下載 ${dl}、沿用 ${skip}、失敗 ${fail}，共 ${Object.keys(local).length} 張`);
  console.log(`總大小：${(totalBytes / 1024 / 1024).toFixed(1)} MB`);
}

const brands = {};
for (const v of Object.values(result)) brands[v.brand] = (brands[v.brand] || 0) + 1;
console.log('品牌分布：', Object.entries(brands).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('、'));
