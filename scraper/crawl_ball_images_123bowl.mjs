/* 從 123bowl.com 補缺圖球的真實球照（BigCommerce 商品原圖）
 *
 * 為什麼用 123bowl：
 *   - 產品頁兩種網址格式：
 *       /bowling-balls/<brand>/<slug>/        （較舊的球款）
 *       /<brand>-<model>-bowling-ball/        （主站目前的球款）
 *   - 頁面內有 JSON-LD Product，image 欄位就是「該商品自己的主圖」（不會抓到推薦位）
 *   - 涵蓋 Track / Storm / Columbia 300 / Hammer / Ebonite 等難補到的品牌
 *
 * 安全規則（避免抓到錯款 / 非球商品）：
 *   1. JSON-LD 的 name 必須同時含品牌與型號關鍵詞（全部 token 命中）
 *   2. 圖片必須是 bigcommerce 商品圖
 *   3. 排除 logo / banner / icon / placeholder
 *   4. 只在該球「目前仍缺圖」時採用
 *
 * 輸出：scraper/ball_images_123bowl.json { frontKey: {url, brand, model, page, source} }
 * frontKey 規則必須與 merge_bowling_balls.mjs / 前端 ballKeyOf() 一致。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/* 型號 token：排除「ball / bowling」等通用詞（否則每個 slug 都會命中） */
const GENERIC = new Set(['ball', 'bowling', 'balls', 'the', 'and', 'of', 'a']);
const tokens = s => String(s || '').toLowerCase().split(/[^a-z0-9]+/)
  .filter(w => w.length > 1 && !GENERIC.has(w));

const BRAND_SLUG = {
  '900 Global': '900-global',
  'Columbia 300': 'columbia-300',
  'Roto Grip': 'roto-grip',
  'Brunswick': 'brunswick',
  'Radical': 'radical',
  'Ebonite': 'ebonite',
  'Hammer': 'hammer',
  'Motiv': 'motiv',
  'Storm': 'storm',
  'Track': 'track',
  'Swag': 'swag',
  'DV8': 'dv8',
  'Faball': 'faball'
};

/* 候選產品頁網址 */
function urlCandidates(ball) {
  const bs = BRAND_SLUG[ball.brand];
  if (!bs) return [];
  const out = [];
  /* 1) 型號直接當 slug */
  const mslug = String(ball.model || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  out.push(`https://123bowl.com/bowling-balls/${bs}/${mslug}/`);
  out.push(`https://123bowl.com/${bs}-${mslug}-bowling-ball/`);
  /* 2) 資料庫 slug 去掉品牌前綴 */
  const slug = ball.slug || '';
  if (slug.startsWith(bs + '-')) {
    const stripped = slug.slice(bs.length + 1);
    out.push(`https://123bowl.com/bowling-balls/${bs}/${stripped}/`);
    out.push(`https://123bowl.com/${bs}-${stripped}-bowling-ball/`);
  }
  return [...new Set(out)];
}

async function getText(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return '';
    return await r.text();
  } catch { return ''; }
}

/* 取出 JSON-LD Product 的 name 與 image */
function productJsonLd(html) {
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const blk of blocks) {
    const raw = blk.replace(/<[^>]+>/g, '').trim();
    let o;
    try { o = JSON.parse(raw); } catch { continue; }
    const list = Array.isArray(o) ? o : (o['@graph'] ? o['@graph'] : [o]);
    for (const item of list) {
      if (!item || item['@type'] !== 'Product') continue;
      const name = String(item.name || '');
      const imgRaw = item.image;
      const images = (Array.isArray(imgRaw) ? imgRaw : [imgRaw]).filter(Boolean).map(String);
      if (name && images.length) return { name, images };
    }
  }
  return null;
}

/* 過濾商品圖：排除 logo / banner / icon / placeholder */
function cleanImages(images) {
  const out = [];
  for (const u of images) {
    if (!/bigcommerce\.com/.test(u)) continue;
    if (/logo|banner|sprite|icon|placeholder|loading|badge|sticker|payment|social/i.test(u)) continue;
    out.push(u);
  }
  return [...new Set(out)];
}

async function main() {
  const db = read('bowling_db.json', []);
  const local = read('ball_images_local.json', {});
  const existing = read('ball_images.json', {});
  const out = read('ball_images_123bowl.json', {});
  const dbKeys = new Set(db.map(b => frontKey(b.brand, b.model)));

  const missing = db.filter(b => {
    const k = frontKey(b.brand, b.model);
    if (existing[k]) return false;
    if (local[k]) return false;
    if (out[k]) return false;
    return true;
  });
  console.log('待補:', missing.length);

  let ok = 0;
  for (const b of missing) {
    const mt = tokens(b.model);
    const bn = norm(b.brand);
    if (!mt.length) continue;
    let picked = null;
    for (const url of urlCandidates(b)) {
      const html = await getText(url);
      if (!html || html.length < 5000) continue;
      const ld = productJsonLd(html);
      if (!ld) continue;
      const ln = norm(ld.name);
      if (!ln.includes(bn)) continue;
      /* 型號 token 必須全部命中（避免同系列不同款） */
      if (!mt.every(t => ln.includes(norm(t)))) continue;
      const imgs = cleanImages(ld.images);
      if (!imgs.length) continue;
      picked = { url: imgs[0], brand: b.brand, model: b.model, page: url, source: '123bowl.com', productName: ld.name };
      break;
    }
    if (picked) {
      const k = frontKey(picked.brand, picked.model);
      if (dbKeys.has(k) && !existing[k]) { out[k] = picked; ok++; console.log('  ✓', b.brand, b.model, '→', picked.url.slice(0, 88)); }
    } else {
      console.log('  ✗', b.brand, b.model);
    }
    fs.writeFileSync(path.join(DIR, 'ball_images_123bowl.json'), JSON.stringify(out, null, 1));
  }

  console.log(`\n完成：補到 ${ok} / ${missing.length}`);
}

main().catch(e => { console.error(e); process.exit(1); });
