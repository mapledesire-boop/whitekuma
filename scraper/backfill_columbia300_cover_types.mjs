/* Columbia 300 官方站（Shopify）→ 每個球款的「Coverstock / Cover Type」
 *
 * 官方產品頁規格表欄位：
 *   Coverstock  → "New Era Reactive" / "Full Tilt 5.0" / "300 Plus Reactive" …
 *   Cover Type  → "Pearl Reactive" / "Solid Reactive"（部分球款才有）
 *
 * 補值策略：
 *   1. 直接取 Cover Type 欄
 *   2. 用「同 coverstock 名稱的其他球款」推得（Coverstock 一致 → 材質類型一致）
 *
 * 輸出：scraper/.columbia300_cover_types.json  { "<slug>": "Pearl" }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BASE = 'https://columbia300.com';

function typeFromCoverType(raw) {
  const t = String(raw || '').toLowerCase();
  if (!t) return '';
  if (t.includes('hybrid')) return 'Hybrid';
  if (t.includes('pearl')) return 'Pearl';
  if (t.includes('urethane')) return 'Urethane';
  if (t.includes('polyester')) return 'Polyester';
  if (t.includes('polymer') || t.includes('epoxy')) return 'Polymer';
  if (t.includes('particle')) return 'Solid';
  if (t.includes('solid')) return 'Solid';
  return '';
}

async function get(url) {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (res.status === 404) return null;
      if (!res.ok) { await new Promise(r => setTimeout(r, 800)); continue; }
      return await res.text();
    } catch { await new Promise(r => setTimeout(r, 800)); }
  }
  return null;
}

/* sitemap 取全部 handle（products.json 單頁 1.3MB 會被限流） */
async function listHandles() {
  const cache = path.join(DIR, '.columbia300_handles.json');
  try {
    const c = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (c.length) return c;
  } catch { }
  const handles = new Set();
  for (const sm of ['sitemap_products_1.xml?from=1&to=999999999999',
    'sitemap_products_2.xml?from=1&to=999999999999']) {
    const txt = await get(`${BASE}/${sm}`);
    if (!txt) continue;
    for (const m of txt.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const h = m[1].split('/products/')[1];
      if (h) handles.add(h.replace(/\/$/, ''));
    }
  }
  const out = [...handles];
  fs.writeFileSync(cache, JSON.stringify(out, null, 1), 'utf8');
  console.log(`  取得 ${out.length} 個產品 handle`);
  return out;
}

/* 官方規格表 HTML 會有空的 <td>，欄位值可能隔著空欄位
 * → 取「下一個非空片段」 */
function parseBody(bodyHtml) {
  const txt = String(bodyHtml || '')
    .replace(/<[^>]+>/g, '|')
    .replace(/\|+/g, '|')
    .replace(/&reg;/gi, '')
    .replace(/&trade;/gi, '')
    .replace(/\s+/g, ' ');
  const pick = (label) => {
    const re = new RegExp('\\|' + label + '\\|((?:\\s*\\|)*\\s*[^|]{1,80}?)\\s*\\|', 'i');
    const m = txt.match(re);
    return m ? m[1].replace(/\|/g, '').trim() : '';
  };
  return {
    coverstock: pick('Coverstock'),
    coverType: pick('Cover Type'),
    color: pick('Color'),
  };
}

const handles = await listHandles();
console.log(`抓 ${handles.length} 個 Columbia 300 官方產品頁（併發 8）…`);

/* 併發抓取 */
const perProduct = {};
let done = 0;
const queue = [...handles];
const workers = Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const h = queue.shift();
    const txt = await get(`${BASE}/products/${h}.json`);
    if (txt) {
      try {
        const p = JSON.parse(txt).product;
        if (p) {
          const info = parseBody(p.body_html);
          if (info.coverstock || info.coverType) perProduct[h] = info;
        }
      } catch { }
    }
    if (++done % 50 === 0) console.log(`  ${done}/${handles.length}`);
  }
});
await Promise.all(workers);

console.log(`  抓到規格的產品：${Object.keys(perProduct).length} 個`);

/* coverstock 名 → 材質類型 */
const byCoverstock = new Map();
for (const info of Object.values(perProduct)) {
  const t = typeFromCoverType(info.coverType);
  if (t && info.coverstock) {
    const key = info.coverstock.toLowerCase().replace(/\s+/g, ' ').replace(/™/g, '').trim();
    if (!byCoverstock.has(key)) byCoverstock.set(key, t);
  }
}
console.log(`  coverstock → 材質對照：${byCoverstock.size} 組`);
for (const [k, v] of byCoverstock) console.log(`    ${k} → ${v}`);

const out = {};
for (const [slug, info] of Object.entries(perProduct)) {
  let t = typeFromCoverType(info.coverType);
  if (!t && info.coverstock) {
    const key = info.coverstock.toLowerCase().replace(/\s+/g, ' ').replace(/™/g, '').trim();
    t = byCoverstock.get(key) || '';
  }
  if (t) out[slug] = t;
}

const file = path.join(DIR, '.columbia300_cover_types.json');
fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8');
console.log(`\n→ ${file}（${Object.keys(out).length} 筆）`);
