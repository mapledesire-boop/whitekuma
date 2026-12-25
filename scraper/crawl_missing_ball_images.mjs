/* 補最後 28 顆無圖球的官方球照
 *
 * 背景：球庫補齊 bowling.com 後，仍有 28 顆沒圖。
 * 這 28 顆多是已停產的舊款（Columbia 300 Icon / Storm Super Son Q /
 * Motiv 2020 Revolt…），bowling.com 沒有現貨頁。
 * 改從品牌官網找：官網的 sitemap / 搜尋頁仍留著舊款的產品頁。
 *
 * 產出：scraper/ball_images.json（只補原本沒有的 key，不覆蓋既有）
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';
import { hasImg } from './ball_img.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const imgs = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_images.json'), 'utf8'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchText(u) {
  for (let a = 1; a <= 3; a++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      if (a === 3) throw e;
      await sleep(1200 * a);
    }
  }
}

/* 品牌官網：主機 + 找產品頁的 sitemap 規則 */
const SOURCES = [
  { brand: 'Columbia 300', host: 'www.columbia300.com', kind: 'shopify' },
  { brand: 'Storm', host: 'stormbowling.com', kind: 'shopify' },
  { brand: 'Storm', host: 'www.stormbowling.com', kind: 'shopify' },
  { brand: 'Hammer', host: 'www.hammerbowling.com', kind: 'shopify' },
  { brand: 'Motiv', host: 'www.motivbowling.com', kind: 'magento' },
  { brand: 'Track', host: 'www.trackbowling.com', kind: 'shopify' },
  { brand: '900 Global', host: '900global.com', kind: 'shopify' },
  { brand: '900 Global', host: 'www.900global.com', kind: 'shopify' },
  { brand: null, host: 'www.bowlingballs.com', kind: 'shopify' },
];

/* 目標：沒圖的球 */
const targets = db.filter(b => !hasImg(b.img));
console.log(`目標：${targets.length} 顆無圖球`);

/* 型號 → 官網 URL 片段（取型號最長的關鍵片段） */
function modelTokens(model) {
  const m = norm(model);
  const parts = m.split(' ').filter(p => p.length > 2);
  return parts;
}

async function listProductUrls(s) {
  const urls = new Set();
  let idx = '';
  try { idx = await fetchText(`https://${s.host}/sitemap.xml`); } catch { return []; }
  const subs = [...idx.matchAll(/<loc>([^<]*sitemap[^<]*)<\/loc>/g)].map(m => m[1].replace(/&amp;/g, '&'));
  const picks = subs.filter(u => {
    if (s.kind === 'shopify') return /sitemap_products/i.test(u);
    if (s.kind === 'woocommerce') return /product-sitemap/i.test(u);
    return false;
  });
  for (const sm of picks) {
    try {
      const xml = await fetchText(sm);
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const u = m[1].replace(/&amp;/g, '&');
        if (/\/products?\//i.test(u)) urls.add(u);
      }
    } catch { /* 略過 */ }
  }
  if (!urls.size && s.kind === 'magento') {
    for (const m of idx.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = m[1].replace(/&amp;/g, '&');
      if (/\/products?\/[^/]+\.html/i.test(u)) urls.add(u);
    }
  }
  return [...urls];
}

function ogImage(html, pageUrl) {
  /* Shopify 的 JSON-LD featured_image 最準
   * （og:image 有時被蓋成全站預設圖 / logo）
   * 格式： "featured_image":"\/\/host\/cdn\/shop\/files\/NAME.jpg?v=123" */
  const l = html.match(/"featured_image"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
  if (l) {
    let u = l[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&');
    if (u.startsWith('//')) {
      const host = pageUrl ? (new URL(pageUrl).host) : 'www.bowlersparadise.com';
      u = 'https:' + u.replace(/^\/\//, '');
      void host;
    }
    if (/cdn\/shop\/files\//i.test(u) && !/logo|placeholder/i.test(u)) return u;
  }
  const m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (m && !/logo|placeholder/i.test(m[1])) return m[1];
  const m2 = html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (m2 && !/logo|placeholder/i.test(m2[1])) return m2[1];
  return '';
}

/* 驗證：頁面標題 / URL / 圖檔名 必須真的提到這個型號，
 * 否則會把「Hammer Effect」配到 Hammer Scandal-S 這種完全不同的球。
 * （只靠 token 模糊匹配時，跨品牌站會匹配到別的品牌的商品頁。） */
function verifyMatch(html, url, imgUrl, model, brand) {
  const title = norm([
    (html.match(/<title[^>]*>([^<]+)/i) || [, ''])[1],
    (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || [, ''])[1],
    (html.match(/<h1[^>]*>([\s\S]{0,200}?)<\/h1>/i) || [, ''])[1].replace(/<[^>]+>/g, ''),
    url,
  ].join(' '));

  const m = norm(model);
  const brandN = norm(brand);
  const imgName = norm(decodeURIComponent(imgUrl.split('?')[0].split('/').pop() || ''));

  /* 規則 1：型號去掉品牌前綴後的完整字串，必須出現在頁面標題或圖檔名裡。
   * 這是最嚴的條件：「Hyde」必須出現 "hyde"，
   * 不能用 "huskers" 或 "wrecking ball pearl" 這種只命中一個 token 的頁面代替。 */
  let core = m;
  if (brandN) {
    for (const bt of brandN.split(' ').filter(x => x.length > 2)) {
      if (core.startsWith(bt + ' ')) core = core.slice(bt.length + 1);
    }
  }
  if (!core) return false;
  if (!title.includes(core) && !imgName.includes(core)) return false;

  /* 規則 2：品牌也要對得上 */
  if (brandN) {
    const bTok = brandN.split(' ').filter(x => x.length > 2);
    const needBrand = bTok.filter(x => !core.includes(x));
    if (needBrand.length) {
      const ok = needBrand.every(x => title.includes(x) || imgName.includes(x));
      if (!ok) return false;
    }
  }
  return true;
}

/* 猜測產品頁 URL：官方 Shopify 站的 slug 通常是型號的 slug 形式。
 * 這招能找到「sitemap 裡沒有但頁面還在」的舊款
 * （sitemap 只列現售商品，舊款頁面常留著）。 */
function guessSlugs(model, brand) {
  const m = norm(model);
  const base = m.split(' ').filter(Boolean);
  const out = new Set();
  out.add(base.join('-'));
  out.add(base.join('-') + '-ex');
  out.add(base.join('-') + '-bowling-ball');
  /* 型號含數字時，額外去掉型號前的品牌字 */
  const noBrand = base.filter(t => !norm(brand).includes(t));
  if (noBrand.length && noBrand.length !== base.length) out.add(noBrand.join('-'));
  /* 常見的版本前綴 */
  out.add('icon-300');
  /* 型號的字母縮寫（如「Ascent Pearl Grn Prp」→ Pearl） */
  for (const t of base) if (t.length > 3) out.add(t);
  return [...out];
}

async function trySlug(s, slug, pending) {
  const u = `https://${s.host}/products/${slug}`;
  let html;
  try { html = await fetchText(u); } catch { return 0; }
  /* 404 頁會帶 og:title，但不是真的 404 → 用 title ��斷 */
  const title = norm((html.match(/<title[^>]*>([^<]+)/i) || [, ''])[1]);
  if (/404|page not found|找不到/i.test(title)) return 0;

  const img = ogImage(html, u);
  if (!img || /placeholder|no-?image|default|logo/i.test(img)) return 0;

  let hits = 0;
  for (const b of pending) {
    if (!verifyMatch(html, u, img, b.model, b.brand)) continue;
    const key = frontKeyOf(b.brand, b.model);
    if (found.has(key)) continue;
    /* 同一張圖不能配給兩顆不同的球
     * （例：「Hammer Effect」與「Hammer Effect Tour」頁面共用同一張圖，
     *   若不擋，Effect 會拿到 Effect Tour 的照片） */
    const usedBy = [...found.entries()].find(([, v]) => v.url === img);
    if (usedBy) {
      console.log(`  ⚠️ 圖已被「${usedBy[1].brand} | ${usedBy[1].model}」用過，略過 ${b.brand} | ${b.model}`);
      continue;
    }
    found.set(key, { url: img, brand: b.brand, model: b.model, source: s.host, page: u });
    console.log(`  ✅ ${b.brand} | ${b.model} → ${img.slice(0, 88)}`);
    hits++;
  }
  return hits;
}

const found = new Map();
let scanned = 0;

for (const s of SOURCES) {
  console.log(`\n=== ${s.brand || '跨品牌'} (${s.host}) ===`);
  let urls;
  try { urls = await listProductUrls(s); } catch (e) {
    console.log(`  ⚠️ sitemap: ${e.message}`);
    continue;
  }
  console.log(`  產品頁 ${urls.length} 筆`);
  if (!urls.length) continue;

  /* 只看還是沒圖的球 */
  const pending = targets.filter(b => {
    if (found.has(frontKeyOf(b.brand, b.model))) return false;
    if (s.brand && norm(b.brand) !== norm(s.brand)) return false;
    return true;
  });
  if (!pending.length) continue;

  /* 先用 sitemap 找到的產品頁 */
  for (const b of pending) {
    const toks = modelTokens(b.model);
    if (!toks.length) continue;
    const slug = toks.join('-');
    const cand = urls.filter(u => {
      const uu = u.toLowerCase();
      return toks.some(t => uu.includes(t.replace(/\s+/g, '-')));
    });
    if (!cand.length) continue;
    for (const u of cand.slice(0, 3)) {
      let html;
      try { html = await fetchText(u); } catch { continue; }
      scanned++;
      const img = ogImage(html, u);
      if (!img || /placeholder|no-?image|default/i.test(img)) continue;
      if (!verifyMatch(html, u, img, b.model, b.brand)) {
        console.log(`  ❌ 不符 ${b.brand} | ${b.model} ← ${u.slice(0, 70)}`);
        continue;
      }
      const key = frontKeyOf(b.brand, b.model);
      if (!found.has(key)) {
        const usedBy = [...found.entries()].find(([, v]) => v.url === img);
        if (usedBy) {
          console.log(`  ⚠️ 圖已被「${usedBy[1].brand} | ${usedBy[1].model}」用過，略過 ${b.brand} | ${b.model}`);
          continue;
        }
        found.set(key, { url: img, brand: b.brand, model: b.model, source: s.host, page: u });
        console.log(`  ✅ ${b.brand} | ${b.model} → ${img.slice(0, 90)}`);
      }
      await sleep(250);
    }
    await sleep(120);
  }

  /* ── 階段 2：猜測產品頁 slug ──
   * sitemap 只列現售商品，但舊款的頁面常還在（只是沒進 sitemap）。
   * 官網是 Shopify，slug 通常就是型號的 slug 形式 → 直接猜。 */
  const stillPending = targets.filter(b => {
    if (found.has(frontKeyOf(b.brand, b.model))) return false;
    if (s.brand && norm(b.brand) !== norm(s.brand)) return false;
    return true;
  });
  if (stillPending.length) {
    console.log(`  ── 猜 slug（${stillPending.length} 顆待補）`);
    const slugs = new Set();
    for (const b of stillPending) for (const sl of guessSlugs(b.model, b.brand)) slugs.add(sl);
    for (const sl of slugs) {
      const n = await trySlug(s, sl, stillPending);
      if (n) console.log(`     ${sl} → 補到 ${n} 顆`);
      await sleep(200);
    }
  }
}

console.log(`\n找到 ${found.size} 顆（共掃 ${scanned} 頁）`);

/* 只補沒有的 key，不覆蓋既有 */
let added = 0;
for (const [key, v] of found) {
  if (!imgs[key]) { imgs[key] = v; added++; }
}
fs.writeFileSync(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));
console.log(`ball_images.json 新增 ${added} 筆`);
