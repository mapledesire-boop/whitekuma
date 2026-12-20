/* 補抓「對稱/非對稱」與「外殼材質類型」
 *
 * 為什麼需要這個：
 *   1. 原爬蟲抓的是 "Layout" 欄位，但 ReRack 實際上用的是 "Symmetry"
 *      → 所以 coreType 只有少數球有值。
 *   2. 就算改了欄位名，30 天內的規格快取也不會重抓，
 *      所以需要這個獨立的補抓程式，只補缺的那些球。
 *   3. 舊球的頁面已經 404（ReRack 沒賣了），抓不到就跳過，
 *      改由 merge 階段用規則推估。
 *
 * 用法：node scraper/backfill_symmetry_cover.mjs [併發數]
 * 輸出：scraper/.symmetry_cache.json（快取，可重複跑）
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const BASE = 'https://rerackbowling.com';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.symmetry_cache.json');

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return []; }
};

function decodeRsc(html) {
  const parts = [];
  let idx = 0;
  while ((idx = html.indexOf('self.__next_f.push(', idx)) !== -1) {
    const end = html.indexOf('])', idx);
    if (end === -1) break;
    const seg = html.slice(idx, end + 2);
    const m = seg.match(/\[1,"((?:[^"\\]|\\.)*)"\]/);
    if (m) parts.push(m[1]);
    idx = end + 2;
  }
  let buf = parts.join('');
  try { buf = JSON.parse('"' + buf + '"'); } catch { /* 保持原樣 */ }
  return buf;
}

/* 規格表在 RSC payload 裡是 dt/dd 配對：
   ["$","dt",null,{...,"children":"Coverstock"}]
   ["$","dd",null,{...,"children":["S62 Hybrid","$undefined"]}] */
function pickSpecValue(payload, label) {
  const at = payload.indexOf(`"children":"${label}"`);
  if (at === -1) return null;
  const win = payload.slice(at, at + 600);
  const dd = win.match(/"children":\["([^"]{1,120})"/);
  return dd ? dd[1] : null;
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.text();
    } catch (e) {
      if (i === 2) return null;
      await new Promise(r => setTimeout(r, 1200));
    }
  }
  return null;
}

/* 收集要補抓的 slug：資料庫裡 coverType 或 coreType 缺的就抓 */
const db = read('bowling_db.json');
const srcA = read('bowling_balls.json');
const slugSet = new Set();
for (const b of db) if (b.slug) slugSet.add(b.slug);
for (const b of srcA) if (b.slug) slugSet.add(b.slug);
const slugs = [...slugSet];

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次 */ }

const todo = slugs.filter(s => !cache[s]);
console.log(`總 slug ${slugs.length}，已完成 ${slugs.length - todo.length}，待抓 ${todo.length}（併發 ${CONC}）`);

let done = 0;
let found = 0;
let dead = 0;
const save = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');

async function worker() {
  while (todo.length) {
    const slug = todo.shift();
    try {
      const html = await get(`${BASE}/balls/${slug}`);
      if (!html) { cache[slug] = { dead: true }; dead++; }
      else {
        const p = decodeRsc(html);
        const rec = {
          symmetry: pickSpecValue(p, 'Symmetry') || pickSpecValue(p, 'Layout') || '',
          /* ReRack 另有更細的 Asymmetry 欄位（例如 "Strongly asymmetric"）。
             有些頁面 Symmetry 與 Asymmetry 會矛盾（例如 Symmetry=Symmetric
             但 Asymmetry=Strongly asymmetric），這時以 Asymmetry 為準，
             因為它描述的是同一個核心的非對稱程度。 */
          asymmetry: pickSpecValue(p, 'Asymmetry') || '',
          coverType: pickSpecValue(p, 'Cover type') || '',
          coverstock: pickSpecValue(p, 'Coverstock') || '',
          core: pickSpecValue(p, 'Core') || '',
        };
        cache[slug] = rec;
        if (rec.symmetry || rec.asymmetry || rec.coverType) found++;
      }
    } catch (e) {
      cache[slug] = { error: String(e && e.message || e) };
    }
    done++;
    if (done % 25 === 0) {
      save();
      console.log(`  進度 ${done}/${slugs.length}（有值 ${found}／已下架 ${dead}）`);
    }
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
save();
console.log(`\n完成：抓 ${done} 顆，其中有對稱/材質 ${found} 顆，已下架 ${dead} 顆`);
console.log(`→ ${CACHE_FILE}`);
