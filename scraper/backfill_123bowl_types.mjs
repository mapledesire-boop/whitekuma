/* 補抓「外殼材質類型」與「核心對稱性」— 來源：123Bowl.com
 *
 * 為什麼需要這個來源：
 *   ReRack 的舊球頁面（Track Phenom、Mean Machine…）只剩 Core / Coverstock
 *   原文，沒有 Cover type / Symmetry 欄位；bowwwl 也沒有這些舊球。
 *   但 123Bowl 的商品規格表同時提供：
 *     Coverstock → "Reactive Pearl" / "Solid Reactive" / "Hybrid Reactive"…
 *     Core       → "2-piece Asymmetrical" / "Symmetric" / "Asymmetrical"
 *   正好是我們缺的兩欄。
 *
 * 只補「目前資料庫仍缺 coverType 或 coreType」的球，屬於最後一哩路。
 * 用法：node scraper/backfill_123bowl_types.mjs [併發數]
 * 輸出：scraper/.123bowl_types_cache.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 4);
const CACHE_FILE = path.join(DIR, '.123bowl_types_cache.json');

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return []; }
};

/* 123Bowl 的品牌路徑跟我們資料庫的品牌名不完全一致 */
const BRAND_PATH = {
  'track': 'track',
  'ebonite': 'ebonite',
  'columbia 300': 'columbia-300',
  'columbia300': 'columbia-300',
  'brunswick': 'brunswick',
  'abs': 'abs-300',
  'abs 300': 'abs-300',
  'pro-am': 'pro-am',
  'pro am': 'pro-am',
  'nu line': 'nu-line',
  'nu-line': 'nu-line',
  '900 global': '900-global',
  'lane 1': 'lane-1',
  'roto grip': 'roto-grip',
  'hammer': 'hammer',
  'storm': 'storm',
  'motiv': 'motiv',
  'dv8': 'dv8',
  'radical': 'radical',
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const slugify = (s) => (s || '').toLowerCase().trim()
  .replace(/™|®/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

async function get(url, opts = {}) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30000);
    const r = await fetch(url, { headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: ctl.signal, redirect: 'follow' });
    clearTimeout(timer);
    if (!r.ok) return null;
    const text = await r.text();
    if (text.includes('123Bowl - Not Found')) return null;
    return text;
  } catch {
    return null;
  }
}

/* 從規格表抓 th/td 配對 */
function parseSpecs(html) {
  const out = {};
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
  for (const row of rows) {
    const th = row.match(/<th[^>]*>([\s\S]*?)<\/th>/i);
    const td = row.match(/<td[^>]*>([\s\S]*?)<\/td>/i);
    if (!th || !td) continue;
    const k = th[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    const v = td[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (k && v && !out[k]) out[k] = v;
  }
  return out;
}

/* 123Bowl 有兩處規格：描述段落（<p>）與規格表（table）。
   先用表格，缺再用段落。 */
function parseHtml(html) {
  const specs = parseSpecs(html);
  let coverstock = specs.Coverstock || specs['Cover stock'] || '';
  let core = specs.Core || '';
  if (!coverstock) {
    const m = html.match(/Coverstock\s*:?\s*([^<]{1,60})/i) || html.match(/Cover stock\s*:?\s*([^<]{1,60})/i);
    if (m) coverstock = m[1].trim();
  }
  if (!core) {
    const m = html.match(/Core\s*:?\s*([^<]{1,60})/i);
    if (m) core = m[1].trim();
  }
  return { coverstock, core, specs };
}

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

/* 收集目標：資料庫中缺 coverType 或 coreType，且有 slug 的球 */
const db = read('bowling_db.json');
const targets = db.filter((b) => b.slug && (!b.coverType || !b.coreType));

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次 */ }

console.log(`資料庫缺欄位的球：${targets.length} 顆，快取已有 ${Object.keys(cache).length} 筆`);

/* 產生候選 URL（123Bowl 網址規則不只一種：
   /bowling-balls/<brand>/<name>-bowling-ball/
   /bowling-balls/<brand>/<name>/
   /bowling-balls/<brand>/<brand>-<name>-bowling-ball/   ← 品牌前綴版
   /bowling-balls/<brand>/<brand>-<name>/                 */
function candidates(b) {
  const bp = BRAND_PATH[norm(b.brand)] || norm(b.brand);
  const brandStem = slugify(b.brand);
  const base = slugify(b.model);
  const names = [...new Set([base, slugify(b.slug)])].filter((x) => x && x.length > 1);
  const urls = [];
  for (const n of names) {
    for (const p of [n, `${brandStem}-${n}`]) {
      urls.push(`https://123bowl.com/bowling-balls/${bp}/${p}-bowling-ball/`);
      urls.push(`https://123bowl.com/bowling-balls/${bp}/${p}/`);
    }
  }
  return [...new Set(urls)];
}

/* 候選都 404 時，用站內搜尋找正確網址。
   搜尋頁需要先拿 session cookie，否則回傳空結果。 */
let COOKIE = '';
async function ensureCookie() {
  if (COOKIE) return;
  const r = await fetch('https://123bowl.com/', { headers: { 'User-Agent': UA } });
  const raw = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  COOKIE = raw.map(c => c.split(';')[0]).join('; ');
  await r.text();
}
async function searchUrl(b) {
  await ensureCookie();
  const q = encodeURIComponent(b.model);
  const html = await get(`https://123bowl.com/search.php?search_query=${q}`, {
    headers: { Cookie: COOKIE, Referer: 'https://123bowl.com/' },
  });
  if (!html) return '';
  const bp = BRAND_PATH[norm(b.brand)] || norm(b.brand);
  const links = [...html.matchAll(/href="(?:https:\/\/123bowl\.com)?(\/bowling-balls\/[^"?#]+\/)"/g)].map(m => m[1]);
  const inBrand = [...new Set(links)].filter(l => l.startsWith(`/bowling-balls/${bp}/`));
  /* 優先名稱吻合的 */
  const nm = slugify(b.model);
  const score = (l) => {
    const stem = slugify(l.split('/').filter(Boolean).pop().replace(/-bowling-ball$/, ''));
    if (stem === nm) return 100;
    if (stem === `${slugify(b.brand)}-${nm}`) return 95;
    if (stem.includes(nm) || nm.includes(stem)) return 50;
    return 0;
  };
  const ranked = inBrand.map(l => [score(l), l]).filter(x => x[0] > 0).sort((a, b2) => b2[0] - a[0]);
  if (ranked.length) return `https://123bowl.com${ranked[0][1]}`;
  return inBrand[0] ? `https://123bowl.com${inBrand[0]}` : '';
}

const todo = targets.filter((b) => !cache[b.slug] || cache[b.slug].miss || cache[b.slug].retry);
console.log(`待抓 ${todo.length} 顆（併發 ${CONC}）`);

let done = 0, hits = 0, misses = 0;
const save = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');

async function worker() {
  while (todo.length) {
    const b = todo.shift();
    const urls = candidates(b);
    let found = null;
    for (const u of urls) {
      const html = await get(u);
      if (!html) continue;
      const p = parseHtml(html);
      const coverType = mapCoverType(p.coverstock);
      const coreType = mapCoreType(p.core);
      if (coverType || coreType) {
        found = { url: u, coverstock: p.coverstock, coverType, core: p.core, coreType };
        break;
      }
    }
    if (!found) {
      /* 候選網址都沒有 → 改用站內搜尋 */
      const su = await searchUrl(b);
      if (su) {
        const html = await get(su);
        if (html) {
          const p = parseHtml(html);
          const coverType = mapCoverType(p.coverstock);
          const coreType = mapCoreType(p.core);
          if (coverType || coreType) {
            found = { url: su, coverstock: p.coverstock, coverType, core: p.core, coreType, viaSearch: true };
          }
        }
      }
    }
    if (found) { cache[b.slug] = found; hits++; }
    else { cache[b.slug] = { miss: true }; misses++; }
    done++;
    if (done % 10 === 0) { save(); console.log(`  進度 ${done}/${targets.length}（命中 ${hits}／未命中 ${misses}）`); }
    await new Promise(r => setTimeout(r, 700));
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
save();
console.log(`\n完成：命中 ${hits}／未命中 ${misses}`);
console.log(`→ ${CACHE_FILE}`);
