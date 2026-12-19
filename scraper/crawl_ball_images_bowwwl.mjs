/* bowwwl.com 保齡球資料庫 → 真實球照 URL
 *
 * 為什麼用 bowwwl：它是結構化的保齡球資料庫（5,342 個球款頁），
 * 每頁都有 og:image 純球體照。比通用圖片搜尋可靠得多（抽樣 48/48 正確）。
 *
 * 比對規則：同品牌 + 型號 token 完全一致（Jaccard = 1.0）才採用，
 * 避免「同系列不同款」誤配。
 *
 * 輸出：scraper/ball_images_bowwwl.json  { frontKey: {url, brand, model, page} }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(DIR, 'ball_images_bowwwl.json');
const CACHE = path.join(DIR, '.bowwwl_sitemap_cache.json');
const IMG_CACHE = path.join(DIR, '.bowwwl_img_cache.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';

const read = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
const readD = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };
const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 前端 ballKeyOf() 規則 */
const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const STOP = new Set(['bowling', 'ball', 'balls', 'hybrid', 'solid', 'pearl', 'tour', 'pro', 'mix',
  'edition', 'black', 'blue', 'red', 'green', 'gold', 'pink', 'purple', 'white', 'gray', 'grey',
  'orange', 'yellow', 'with', 'and', 'the', 'for', 'of', 'in', 'to', 'sc', 'sh']);
const tok = s => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return r;
      if (r.status >= 500 || r.status === 429) { await new Promise(s => setTimeout(s, 1000 * (i + 1))); continue; }
      return null;
    } catch { await new Promise(s => setTimeout(s, 1000 * (i + 1))); }
  }
  return null;
}

/* 1) 取得 sitemap（快取） */
async function getSitemap() {
  const cached = read(CACHE, null);
  if (cached && cached.length) return cached;
  const idx = await get('https://www.bowwwl.com/sitemap.xml');
  const idxText = idx ? await idx.text() : '';
  const pages = [...idxText.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  const all = [];
  for (const p of pages) {
    const r = await get(p);
    if (!r) continue;
    const t = await r.text();
    all.push(...[...t.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]));
    await new Promise(s => setTimeout(s, 150));
  }
  fs.writeFileSync(CACHE, JSON.stringify(all));
  console.log(`sitemap: ${all.length} URLs`);
  return all;
}

/* 2) 抓每個球款頁的 og:image（快取） */
async function getImages(pages) {
  const cache = read(IMG_CACHE, {});
  const ballPages = pages.filter(u => /\/bowling-ball-database\//.test(u));
  const out = { ...cache };
  let done = 0, added = 0;
  for (const u of ballPages) {
    if (out[u]) { done++; continue; }
    const r = await get(u);
    if (r) {
      const t = await r.text();
      const m = t.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)
        || t.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i);
      if (m && m[1]) { out[u] = m[1].replace(/&amp;/g, '&'); added++; }
    }
    done++;
    if (done % 250 === 0) {
      console.log(`  og:image ${done}/${ballPages.length} (+${added})`);
      fs.writeFileSync(IMG_CACHE, JSON.stringify(out));
    }
    await new Promise(s => setTimeout(s, 30));
  }
  fs.writeFileSync(IMG_CACHE, JSON.stringify(out));
  console.log(`og:image: ${Object.keys(out).length} 筆`);
  return out;
}

async function main() {
  const pages = await getSitemap();
  const imgs = await getImages(pages);

  const entries = [];
  for (const [p, u] of Object.entries(imgs)) {
    const m = p.match(/\/bowling-ball-database\/([^/]+)\/(.+)$/);
    if (m) entries.push({ brand: m[1], slug: m[2], url: u, page: p });
  }

  const db = readD('bowling_db.json', []);
  const byBrand = {};
  for (const e of entries) (byBrand[norm(e.brand)] = byBrand[norm(e.brand)] || []).push(e);

  const out = {};
  let exact = 0, partial = 0;
  for (const b of db) {
    const cands = byBrand[norm(b.brand)] || [];
    const mt = tok(b.model);
    if (!mt.length) continue;
    let best = 0, bestE = null;
    for (const e of cands) {
      /* bowwwl 無此球圖時會退化成網站 logo → 排除 */
      if (!/\/public\/balls\//.test(e.url)) continue;
      const et = tok(e.slug);
      if (!et.length) continue;
      const inter = et.filter(t => mt.includes(t)).length;
      const j = inter / (mt.length + et.length - inter);
      if (j > best) { best = j; bestE = e; }
    }
    if (!bestE) continue;
    if (best >= 0.999) {
      out[frontKey(b.brand, b.model)] = {
        url: bestE.url, brand: b.brand, model: b.model,
        title: bestE.slug, page: bestE.page, source: 'bowwwl.com',
      };
      exact++;
    } else if (best >= 0.8) partial++;
  }

  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\n精確匹配: ${exact} 顆`);
  console.log(`部分匹配（不採用）: ${partial} 顆`);
  console.log(`→ ${OUT}`);
}

main().catch(e => { console.error(e); process.exit(1); });
