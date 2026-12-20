/* 補抓「外殼材質類型」與「核心對稱性」— 來源：cheapbowlingballs.com
 *
 * 這個站的產品頁用結構化的「產品屬性」列表，欄位名固定：
 *   Coverstock  → "Big Bang XL Reactive"
 *   Cover Type  → "Solid Reactive" / "Pearl Reactive" / "Hybrid Reactive"
 *   Core Type   → "Symmetric" / "Asymmetric"
 *   Core        → "Sphere Symmetric"
 * 是目前找到最直接、最沒有歧義的來源（不用從名稱推估）。
 *
 * 用法：node scraper/backfill_cheapbowlingballs.mjs [併發數]
 * 輸出：scraper/.cheapbowlingballs_cache.json
 *   { "<url-slug>": { brand, coverstock, coverType, core, coreType } }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.cheapbowlingballs_cache.json');

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return null; }
};

async function get(url) {
  for (let i = 0; i < 5; i++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 30000);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (r.status === 429) {
        /* 這站會限流，退避後重試 */
        await new Promise(res => setTimeout(res, 4000 * (i + 1)));
        continue;
      }
      if (!r.ok) return null;
      const t = await r.text();
      if (t.includes('404 Page Not Found')) return null;
      return t;
    } catch {
      if (i === 4) return null;
      await new Promise(r => setTimeout(r, 2500));
    }
  }
  return null;
}

function attr(html, label) {
  const m = html.match(new RegExp(
    escapeRe(label) + '</h4>\\s*<div[^>]*>\\s*<span[^>]*>([^<]{1,80})</span>', 'i'));
  if (!m) return '';
  return m[1].replace(/&amp;/g, '&').replace(/&#039;/g, "'").trim();
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function mapCoverType(text) {
  const t = (text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('polyester')) return 'Polyester';
  if (t.includes('urethane')) return 'Urethane';
  if (t.includes('pearl')) return 'Pearl';
  if (t.includes('hybrid')) return 'Hybrid';
  if (t.includes('particle') || t.includes('solid')) return 'Solid';
  if (t.includes('polymer')) return 'Polymer';
  if (/\brubber\b/.test(t)) return 'Rubber';
  return '';
}
function mapCoreType(text) {
  const t = (text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('asym')) return 'Asymmetric';
  if (t.includes('sym')) return 'Symmetric';
  return '';
}

/* 抓 sitemap 取得所有產品頁 */
async function sitemapUrls() {
  const out = [];
  for (let page = 1; page <= 12; page++) {
    const from = (page - 1) * 1000 + 1;
    const to = page * 1000;
    const xml = await get(`https://cheapbowlingballs.com/sitemap_products_${page}.xml?from=${from}&to=${to}`);
    if (!xml) break;
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    if (!urls.length) break;
    out.push(...urls);
  }
  return out;
}

const db = read('bowling_db.json') || [];
const targets = db.filter((b) => !b.coverType || !b.coreType);
console.log(`資料庫缺欄位：${targets.length} 顆`);

const allUrls = await sitemapUrls();
console.log(`sitemap 產品頁 ${allUrls.length} 個`);

/* 只抓與「缺欄位的球」有可能對應的產品頁，避免無謂地把整站打一遍
   （這站會回 429，請求太多反而全被擋）。
   比對方式：產品頁 slug 必須包含「型號去掉品牌後的關鍵片段」。 */
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const tokens = new Set();
for (const b of targets) {
  const model = norm(b.model);
  /* 型號正規化後取最長的 5 個字元片段當關鍵字（避免太泛） */
  if (model.length >= 5) {
    tokens.add(model);
    for (let i = 0; i + 5 <= model.length; i += 4) tokens.add(model.slice(i, i + 5));
  }
}
const relevant = allUrls.filter((u) => {
  const slug = norm(u.split('/').pop());
  for (const t of tokens) if (slug.includes(t)) return true;
  return false;
});
console.log(`sitemap 產品頁 ${allUrls.length} 個，其中可能相關 ${relevant.length} 個`);

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次 */ }

const todo = relevant.filter((u) => !cache[u]);
console.log(`快取已有 ${relevant.length - todo.length}，待抓 ${todo.length}（併發 ${CONC}）`);

let done = 0, hit = 0;
const save = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');

async function worker() {
  while (todo.length) {
    const u = todo.shift();
    const html = await get(u);
    if (html) {
      const coverstock = attr(html, 'Coverstock');
      const coverTypeRaw = attr(html, 'Cover Type');
      const core = attr(html, 'Core');
      const coreTypeRaw = attr(html, 'Core Type');
      const coverType = mapCoverType(coverTypeRaw) || mapCoverType(coverstock);
      const coreType = mapCoreType(coreTypeRaw) || mapCoreType(core);
      if (coverstock || core || coverTypeRaw || coreTypeRaw) {
        const slug = u.split('/').pop();
        cache[slug] = { url: u, coverstock, coverTypeRaw, coverType, core, coreTypeRaw, coreType };
        if (coverType || coreType) hit++;
      }
    }
    done++;
    if (done % 25 === 0) { save(); console.log(`  進度 ${done}/${relevant.length}（有值 ${hit}）`); }
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
save();
console.log(`\n完成：有值 ${hit}/${urls.length}`);
console.log(`→ ${CACHE_FILE}`);
