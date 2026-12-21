/* bowwwl.com 保齡球資料庫 → 真實球照 URL
 *
 * 為什麼用 bowwwl：它是結構化的保齡球資料庫（5,342 個球款頁），
 * 每頁都有 og:image 純球體照。比通用圖片搜尋可靠得多（抽樣 48/48 正確）。
 *
 * 比對規則（分三層，避免「同系列不同款」誤配）：
 *   Tier A：型號 token 集合與頁面 slug token 集合完全相同 → 最可靠
 *   Tier B：去除分隔符後的濃縮字串完全相同
 *            （處理 'Black Widow Black/Gold' ↔ 'black-widow-blackgold'）
 *   Tier C：型號「核心 token」全在頁面裡，頁面多出來的只能是泛用詞
 *            （hybrid/solid/pearl/tour/pro/…）
 *   同一層有多筆同分命中 → 視為歧義，不採用（寧可留空也不配錯）
 *   輸出會帶上 tier，合併時只允許「更高等級」覆寫既有結果。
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

/* ─────────────────────────────────────────────────────────────────────
 * 型號／頁面 slug 的正規化與比對
 *
 * 問題（使用者回報）：Storm Phaze A.I. 的球照抓到的是普通 Phaze 的彩虹圖。
 * 根因：舊的比對把長度 1 的 token 濾掉，於是
 *   型號 'Phaze A I'  → tokens ['phaze']
 *   bowwwl 頁 'phaze' → tokens ['phaze']
 *   Jaccard = 1.0 → 100% 命中 → 拿到錯誤的圖。
 *   （'Phaze II' / 'Phaze III' / 'Phaze V' / 'Phaze 4' 也都被錯配成 'phaze'）
 *
 * 修法：
 *   ① 正規化：去掉點號（'A.I.' → 'ai'）、把被拆開的數字接回去
 *      （'Mission 1 0' → 'mission 10'）、統一小寫、去掉分隔符。
 *   ② 比對：要求「token 集合完全相同」（Jaccard = 1.0）才採用。
 *      這樣 'phaze ai' 只會命中 'phaze-ai' 頁，不會再命中 'phaze' 頁。
 * ───────────────────────────────────────────────────────────────────── */
/* 泛用詞：Tier 2 比對時，頁面 slug 多出來的 token 只允許是這些。
 * 顏色（black/blue/red/…）刻意「不」列入，因為 'Phaze Pink' 必須配到
 * 'phaze-pink' 頁，不能被降級成普通 'phaze'。 */
const STOP = new Set(['bowling', 'ball', 'balls', 'hybrid', 'solid', 'pearl', 'tour', 'pro', 'mix',
  'edition', 'with', 'and', 'the', 'for', 'of', 'in', 'to', 'sc', 'sh']);

/* 正規化：去點號 → 數字接回 → 拆 token → 合併連續單字母 */
function tokens(s) {
  let t = String(s || '').toLowerCase();
  t = t.replace(/[.．。]/g, '');              /* 'A.I.' → 'ai'、'2.0' → '20' */
  t = t.replace(/(\d)\s+(\d)/g, '$1$2');      /* 'Mission 1 0' → 'Mission 10' */
  t = t.replace(/(\d)\s+(\d)/g, '$1$2');
  const w = t.split(/[^a-z0-9]+/).filter(x => x.length > 0);
  /* 合併連續的單字母 token：'A','I' → 'ai'
   * （資料庫名稱可能仍是 'A I' 未帶點，但 bowwwl slug 是 'ai'） */
  const out = [];
  for (const x of w) {
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.length === 1 && x.length === 1) out[out.length - 1] = prev + x;
    else out.push(x);
  }
  return out;
}
/* 相容於舊版輸出的 token */
const tok = tokens;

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
  let exact = 0, squash = 0, partial = 0, ambiguous = 0;
  for (const b of db) {
    const cands = byBrand[norm(b.brand)] || [];
    const mt = tok(b.model);
    if (!mt.length) continue;

    /* tier C = 型號核心 token 全在頁面裡，且頁面多出來的只能是泛用詞 */
    const mcore = mt.filter(t => !STOP.has(t));
    const msq = norm(b.model);
    let tier = 0, bestE = null, ties = 0, bestLen = Infinity;
    for (const e of cands) {
      /* bowwwl 無此球圖時會退化成網站 logo → 排除 */
      if (!/\/public\/balls\//.test(e.url)) continue;
      const et = tok(e.slug);
      if (!et.length) continue;

      let r = 0;
      if (et.length === mt.length && mt.every(t => et.includes(t))) {
        r = 3;                                          /* Tier A：token 集合完全相同 */
      } else if (norm(e.slug) === msq) {
        r = 2;                                          /* Tier B：濃縮字串完全相同 */
      } else if (mcore.length && mcore.every(t => et.includes(t))) {
        const extras = et.filter(t => !mt.includes(t));
        if (extras.every(t => STOP.has(t))) r = 1;       /* Tier C：泛用詞子集合 */
      }
      if (!r) continue;

      if (r > tier) { tier = r; bestE = e; ties = 1; bestLen = et.length; }
      else if (r === tier) {
        ties++;
        if (et.length < bestLen) { bestE = e; bestLen = et.length; }
      }
    }
    /* 同分多筆 → 歧義，宁可留空也不配错 */
    if (!bestE || ties > 1) { if (tier) ambiguous++; continue; }

    out[frontKey(b.brand, b.model)] = {
      url: bestE.url, brand: b.brand, model: b.model,
      title: bestE.slug, page: bestE.page, source: 'bowwwl.com',
      tier,
    };
    if (tier === 3) exact++; else if (tier === 2) squash++; else partial++;
  }

  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\nTier A 完全相同匹配: ${exact} 顆`);
  console.log(`Tier B 濃縮字串匹配: ${squash} 顆`);
  console.log(`Tier C 泛用詞子集合匹配: ${partial} 顆`);
  console.log(`歧義不採用: ${ambiguous} 顆`);
  console.log(`→ ${OUT}`);
}

main().catch(e => { console.error(e); process.exit(1); });
