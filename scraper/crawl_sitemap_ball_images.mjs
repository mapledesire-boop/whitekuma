/* 用官方網站的 sitemap（loc + image:loc + image:title）配對缺圖球的圖片
 *
 * 背景：球庫補齊 bowling.com 後還剩 10 顆沒圖，大多是停產款，
 * 官方產品頁已下架但 Shopify 的 sitemap 仍留著 image:title / image:loc。
 * sitemap 的 image:title 就是產品名稱，可直接與型號比對 → 比猜 slug 精準得多。
 *
 * 已知的 sitemap 來源（2026-12 實測）：
 *   bowlersparadise.com  sitemap_products_1..6.xml  → 5048 個產品
 *   bowlingballs.com     轉址到 bowlersparadise.com
 *   columbia300.com      sitemap_products_1.xml
 *   stormbowling.com     現行只賣配件，球已下架 → 走 Wayback（另一支腳本）
 *
 * 產出：scraper/ball_images.json（只補沒有的 key）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { frontKeyOf } from './ball_key.mjs';
import { hasImg } from './ball_img.mjs';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CACHE = path.join(DIR, '.sitemap_cache.json');

const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const imgs = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_images.json'), 'utf8'));

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function curl(u, timeout = 120) {
  const { stdout } = await execFileP('curl', [
    '-sL', '--max-time', String(timeout), '-A', UA, u,
  ], { maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' });
  return stdout || '';
}

/* 從 sitemap XML 取出 {loc, img, title} */
function parseSitemap(xml) {
  const out = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const b = m[1];
    const loc = (b.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    if (!loc) continue;
    const img = (b.match(/<image:loc>([^<]+)<\/image:loc>/) || [])[1] || '';
    const title = (b.match(/<image:title>([^<]*)<\/image:title>/) || [])[1] || '';
    out.push({ loc, img, title });
  }
  return out;
}

/* sitemap 分頁索引 */
async function sitemapIndex(base) {
  const xml = await curl(base + '/sitemap.xml');
  return [...xml.matchAll(/<loc>([^<]+sitemap_products[^<]*)<\/loc>/g)]
    .map(m => m[1].replace(/&amp;/g, '&'));
}

/* 通用詞不具識別性，比對時排除 */
const STOPWORDS = new Set([
  'the', 'and', 'for', 'bowling', 'ball', 'balls', 'tm', 'with', 'limited', 'edition',
  'special', 'edition', 'pro', 'series',
]);

/* 型號 token：保留數字與年份（年份是有辨識度的） */
function keywords(model) {
  return norm(model).split(' ').filter(w => w && !STOPWORDS.has(w));
}

/* 編輯距離（限長度差 ≤2 才算） */
function editDist(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/* token 是否命中（允許編輯距離 1 的錯字，如 Apire/Aspire） */
function tokenHit(kw, tokens) {
  if (tokens.includes(kw)) return 2;             /* 完全命中 */
  if (kw.length >= 4) {
    for (const t of tokens) if (editDist(kw, t) === 1) return 1;  /* 錯字 */
  }
  return 0;
}

/* 型號分數：所有 token 都必須命中，不接受「少一個」 */
/* 防護：來源站的 featured_image / sitemap image 可能配到「別的球」甚至「球包」的圖。
 * （實例：Storm Fast 拿到 KR Strikeforce 球包圖、Swag Ace 拿到 ELITE 球包圖、
 *   Columbia 300 World Beater 拿到 Wired 圖。）
 * 因此候選圖必須自我證明是「這顆球」—— 圖片檔名（不是 sitemap 的 title）
 * 必須含該球的型號詞。標題可以被來源站寫對，但檔名不會騙人。
 */
function imgFileName(u) {
  let p = String(u || '').split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch {}
  const segs = p.split('/').filter(Boolean);
  return segs.length ? norm(segs[segs.length - 1]) : '';
}
function imgMatchesModel(imgUrl, model) {
  const file = imgFileName(imgUrl);
  if (!file) return false;
  /* 官網常見的球照命名：<brand>-<model>-bowling-ball-<id>.jpg / <model>.png / <Model>_1600x1707.png */
  const kws = keywords(model).filter(k => k.length > 2);
  if (!kws.length) return true;          /* 沒有可判讀的型號詞 → 不擋 */
  /* 檔名不可判讀（UUID / 短碼）→ 不擋，交由後續檢查器處理 */
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(file) || /^(bbm[a-z]{3,5}|[0-9a-f]{16,})$/i.test(file)) return true;
  return kws.some(k => file.includes(k));
}

function matchScore(model, title, brand) {
  const tt = norm(title).split(' ').filter(Boolean);
  const kws = keywords(model);
  if (!kws.length) return 0;
  let min = 3;
  for (const k of kws) {
    const h = tokenHit(k, tt);
    if (!h) return 0;          /* 少一個 → 直接否決 */
    min = Math.min(min, h);
  }
  /* 標題若有品牌 token 且與球品牌不同 → 否決 */
  const bTok = norm(brand).split(' ')[0];
  if (bTok) {
    const brandInTitle = tt.some(t => t.startsWith(bTok) || bTok.startsWith(t));
    if (!brandInTitle) {
      /* 標題可能不含品牌（如 sitemap image:title 只有型號）→ 不扣分但降權 */
      return 70 + (min === 2 ? 3 : 0);
    }
  }
  /* 連續性加分 */
  let contig = 0;
  for (let i = 0; i + kws.length <= tt.length; i++) {
    let ok = true;
    for (let j = 0; j < kws.length; j++) {
      if (editDist(kws[j], tt[i + j]) > 1) { ok = false; break; }
    }
    if (ok) contig = 1;
  }
  return (min === 2 ? 100 : 90) + contig * 5;
}

const TARGET_SITES = [
  { name: 'bowlersparadise', base: 'https://www.bowlersparadise.com' },
  { name: 'columbia300', base: 'https://www.columbia300.com' },
];

/* --- 抓 sitemap（快取一天） --- */
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
const dayKey = new Date().toISOString().slice(0, 10);
let products = [];
for (const site of TARGET_SITES) {
  const key = site.name;
  if (cache[key]?.day === dayKey && cache[key]?.items?.length) {
    products.push(...cache[key].items);
    console.log(`  ${site.name}: 快取 ${cache[key].items.length} 筆`);
    continue;
  }
  try {
    const subs = await sitemapIndex(site.base);
    console.log(`  ${site.name}: ${subs.length} 個分頁`);
    const items = [];
    for (const s of subs) {
      const xml = await curl(s);
      const got = parseSitemap(xml);
      items.push(...got);
      console.log(`    ${s.split('/').pop().split('?')[0]} → ${got.length}`);
      await sleep(500);
    }
    cache[key] = { day: dayKey, items };
    products.push(...items);
  } catch (e) {
    console.log(`  ⚠️ ${site.name}: ${e.message}`);
  }
}
fs.writeFileSync(CACHE, JSON.stringify(cache));

console.log(`\n產品總數 ${products.length}\n`);

const missing = db.filter(b => !hasImg(b.img) && !imgs[frontKeyOf(b.brand, b.model)]);
console.log(`待補 ${missing.length} 顆\n`);

const usedImgs = new Set(Object.values(imgs).map(v => v.url).filter(Boolean));
let added = 0;

for (const b of missing) {
  const cands = [];
  for (const p of products) {
    const s = matchScore(b.model, p.title, b.brand);
    if (s > 0) cands.push({ ...p, s });
  }
  cands.sort((x, y) => y.s - x.s);
  const best = cands[0];
  if (!best) {
    console.log(`  — ${b.brand} | ${b.model}：無候選`);
    continue;
  }
  if (cands.length > 1 && cands[1].s === best.s) {
    console.log(`  ⚠️ ${b.brand} | ${b.model}：${cands.length} 個同分候選，跳過`);
    cands.slice(0, 4).forEach(c => console.log(`      ${c.s} | ${c.title} | ${c.img.slice(-60)}`));
    continue;
  }
  if (!best.img) {
    console.log(`  — ${b.brand} | ${b.model}：候選無圖`);
    continue;
  }
  /* 圖片檔名必須自我證明是這顆球，否則不採用（防來源站配錯圖） */
  if (!imgMatchesModel(best.img, b.model)) {
    console.log(`  ⚠️ ${b.brand} | ${b.model}：候選圖檔名不含型號，跳過（${best.img.slice(-70)}）`);
    continue;
  }
  /* 同一張圖不可配給兩顆不同的球 */
  if (usedImgs.has(best.img)) {
    console.log(`  ⚠️ ${b.brand} | ${b.model}：圖已被其他球使用`);
    continue;
  }
  imgs[frontKeyOf(b.brand, b.model)] = {
    url: best.img, brand: b.brand, model: b.model,
    source: 'sitemap', page: best.loc, title: best.title,
  };
  usedImgs.add(best.img);
  added++;
  console.log(`  ✅ ${b.brand} | ${b.model} → ${best.title}`);
}

fs.writeFileSync(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));
console.log(`\nball_images.json 新增 ${added} 筆`);
