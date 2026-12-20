/* ABS 日本官方站：從每個產品頁的「本文 tags」解析外殼材質類型
 *
 * ABS 官方在每個球款頁面下方掛 WordPress tag，材質相關的 tag 就是權威分類：
 *   pearl-cover / pearlカバーストック → Pearl
 *   hybrid-cover / hybrid           → Hybrid
 *   solid-cover  / solid            → Solid
 *   urethane-cover                  → Urethane
 *   polyester                       → Polyester
 *
 * 這比掃 tag 分類頁更完整（每個球頁都會列自己的 tag）。
 *
 * 輸出：scraper/.abs_cover_tags.json
 *   { "<產品網址>": "Pearl" }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const CACHE = path.join(DIR, '.japan_cache');

/* tag slug → 材質類型（大小寫不敏感比對） */
const TAG_TYPE = [
  [/\bpearl\b/i, 'Pearl'],
  [/\bhybrid\b/i, 'Hybrid'],
  [/\bsolid\b/i, 'Solid'],
  [/\burethan/i, 'Urethane'],
  [/\bpolyester\b/i, 'Polyester'],
  [/\bpolymer\b/i, 'Polymer'],
];

const files = fs.readdirSync(CACHE).filter(f => f.endsWith('.html'));
/* 合併既有結果：若 .japan_cache 是空的（刚 clone 下来），
   直接重写会把之前查好的资料清掉。 */
let out = {};
try { out = JSON.parse(fs.readFileSync(path.join(DIR, '.abs_cover_tags.json'), 'utf8')); } catch { }
const before = Object.keys(out).length;
let hit = 0;

for (const f of files) {
  const html = fs.readFileSync(path.join(CACHE, f), 'utf8');
  /* 產品網址：由快取檔名還原 */
  const url = 'https://www.absbowling.co.jp/product/' + f.replace(/\.html$/, '').split('product_2F').pop().replace(/_2F$/, '') + '/';
  if (!html.includes('absbowling.co.jp/product/')) continue;

  /* 只取「本文區域」內的 tag（避免抓到推薦商品/側欄的 tag） */
  const body = html.match(/<div[^>]+class="[^"]*(?:entry-content|product-main|post-content)[^"]*"[\s\S]*$/i);
  const scope = body ? body[0] : html;
  /* 抓出本文區第一段 tag 連結（在 Browsing History / Recommendation 之前） */
  const cut = scope.search(/Browsing History|閲覧履歴|Recommendation|おすすめ/i);
  const text = cut > 0 ? scope.slice(0, cut) : scope;

  const tags = [...text.matchAll(/\/product-tag\/([a-z0-9%\-_]+)\//gi)].map(m => decodeURIComponent(m[1]).toLowerCase());
  if (!tags.length) continue;

  /* 先找明確的「材質 tag」（含 cover 或 カバーストック 或 就是 pearl/hybrid/solid/urethane/polyester），
     再用寬鬆規則，避免把系列名之類的字誤判 */
  const strict = tags.filter(t => /cover|カバーストック/.test(t) || /^(pearl|hybrid|solid|urethane|polyester|polymer)$/.test(t));
  let type = '';
  for (const t of strict.length ? strict : tags) {
    for (const [re, ty] of TAG_TYPE) {
      if (re.test(t)) { type = ty; break; }
    }
    if (type) break;
  }
  if (!type) continue;
  out[url] = type;
  hit++;
}

const file = path.join(DIR, '.abs_cover_tags.json');
fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8');
console.log(`解析 ${files.length} 個快取頁 → ${hit} 顆有官方材質 tag`);
console.log(`→ ${file}（${Object.keys(out).length} 筆，原本 ${before} 筆）`);
