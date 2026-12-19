/* 日本品牌球款 → 核心圖
 *
 * ABS 日本站每個產品頁除了球照，還有一張核心剖面圖（core_<slug>.png），
 * 與美國 bowwwl 的核心 3D 渲染圖同樣用途。
 *
 * 輸出：scraper/japan_core_imgs.json  { frontKey: { url } }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const CACHE_DIR = path.join(DIR, '.japan_cache');
const OUT = path.join(DIR, 'japan_core_imgs.json');

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const out = {};
let pages = 0;
try { pages = fs.readdirSync(CACHE_DIR).length; } catch { }
console.log(`日本頁快取 ${pages} 個`);

for (const f of fs.readdirSync(CACHE_DIR)) {
  let html;
  try { html = fs.readFileSync(path.join(CACHE_DIR, f), 'utf8'); } catch { continue; }
  const brandM = html.match(/product-main__brand-name[^>]*>([^<]+)</i);
  const brand = brandM ? brandM[1].trim() : '';
  const titleM = html.match(/<h1[^>]*class="[^"]*product-main__ttl[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  let model = titleM ? titleM[1].replace(/<[^>]+>/g, '').trim() : '';
  if (brand && model.toLowerCase().startsWith(brand.toLowerCase() + ' ')) {
    model = model.slice(brand.length).trim();
  }
  if (!brand || !model) continue;

  /* 核心圖：檔名以 core_ 開頭的 uploads 圖 */
  const imgs = [...html.matchAll(/<img[^>]+>/g)].map(x => x[0]);
  let coreImg = '';
  for (const tag of imgs) {
    const src = (tag.match(/data-src="([^"]+)"/) || tag.match(/src="([^"]+)"/) || [])[1];
    if (!src || !/wp-content\/uploads/.test(src)) continue;
    if (/brand-|logo|banner|placeholder|icon_|theme/i.test(src)) continue;
    if (!/\/core[_-]/i.test(src)) continue;
    coreImg = src;
    break;
  }
  if (!coreImg) continue;
  out[frontKey(brand, model)] = { brand, model, url: coreImg };
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');
console.log(`完成：${Object.keys(out).length} 顆日本球有核心圖 → ${OUT}`);
