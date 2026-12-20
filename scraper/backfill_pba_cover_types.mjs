/* 從 PBA registered-products 頁的「顏色+材質」欄推斷外殼材質類型
 *
 * PBA 註冊頁每列是 [名稱, 'Ball', 顏色+材質詞, 日期]。
 * 材質詞本身就是線索：
 *   "Pearl"            → Pearl
 *   "Solid"            → Solid
 *   "Hybrid"           → Hybrid
 *   "Particle"／"Fang" → Solid（顆粒霧面）
 *   "Urethane"         → Urethane
 *   "Polyester"        → Polyester
 *   "Mica"／"reactive resin"（無細分）→ 不判定
 *
 * 輸出：scraper/.pba_cover_types.json
 *   { "<brand>|<ballName>": "Pearl" }
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.dirname(new URL(import.meta.url).pathname);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const stripTags = s => String(s || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

/* 材質詞 → 類型（順序有意：Hyraid/Pearl 這些明確詞優先） */
function typeFromMaterial(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('hybrid')) return 'Hybrid';
  if (t.includes('urethane')) return 'Urethane';
  if (t.includes('polyester')) return 'Polyester';
  if (t.includes('polymer')) return 'Polymer';
  if (t.includes('particle') || t.includes('fang')) return 'Solid';
  if (t.includes('solid')) return 'Solid';
  if (t.includes('pearl')) return 'Pearl';
  return '';
}

const decodeEntities = s => stripTags(s);

async function fetchBrand(brand) {
  const url = `https://www.pba.com/registered-products/${brand}`;
  const cache = path.join(DIR, `.pba_${brand}.html`);
  try { return fs.readFileSync(cache, 'utf8'); } catch { }
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
    if (!res.ok) return '';
    const html = await res.text();
    fs.writeFileSync(cache, html, 'utf8');
    return html;
  } catch { return ''; }
}

function parseRows(html) {
  const out = [];
  for (const m of html.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...m[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(x => x[1]);
    if (cells.length < 3) continue;
    const vals = cells.map(c => decodeEntities(c)).filter(v => v);
    if (vals.length < 3) continue;
    if (vals[1] !== 'Ball') continue;
    out.push({ name: vals[0], material: vals[2] });
  }
  return out;
}

const BRANDS = ['track', 'ebonite', 'brunswick', '900-global', 'motiv', 'storm', 'hammer',
  'dv8', 'radical', 'columbia-300', 'absolute', 'lane-1', 'big-bowling', 'nu-line',
  'pro-am', 'abs-300', 'kaos', 'amf', 'brunswick-legacy', 'columbia-300-legacy'];

/* 合併既有結果，不要整份重寫。
 * PBA 有速率限制，某一輪可能只抓到部分品牌；
 * 若直接覆寫，enrich 補不到那些球的材質 → bowling_db.json 的覆蓋率會退步。
 * 所以這裡讀入既有的 .pba_cover_types.json，再把新抓到的覆蓋上去。 */
const OUT_FILE = path.join(DIR, '.pba_cover_types.json');
let out = {};
try { out = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')); } catch { }
const before = Object.keys(out).length;

for (const brand of BRANDS) {
  const html = await fetchBrand(brand);
  if (!html) { console.log(`  ✗ ${brand} 抓不到（保留既有資料）`); continue; }  const rows = parseRows(html);
  let hit = 0;
  for (const r of rows) {
    let t = typeFromMaterial(r.material);
    /* 球名本身带材质词（例："Tactix Hybrid"）时，优先用球名 */
    const nameType = typeFromMaterial(r.name);
    if (nameType) t = nameType;
    if (!t) continue;
    out[`${brand}|${r.name}`] = t;
    hit++;
  }
  console.log(`  ✓ ${brand}: ${rows.length} 列 → ${hit} 筆可判材質`);
}

const file = path.join(DIR, '.pba_cover_types.json');
fs.writeFileSync(file, JSON.stringify(out, null, 1), 'utf8');
console.log(`\n→ ${file}（${Object.keys(out).length} 筆，原本 ${before} 筆）`);
