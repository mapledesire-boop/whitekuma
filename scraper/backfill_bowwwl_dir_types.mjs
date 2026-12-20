/* 用 bowwwl 的「品牌目錄頁」批次補齊 coreType / coverType
 *
 * ── 為什麼需要這一支 ──
 *   有些球在 bowwwl 上只有一頁很薄的殼頁（沒有 field-core-type /
 *   field-coverstock-type 欄位），逐頁抓會漏掉。
 *   但 bowwwl 每個品牌都有兩張表：
 *     /bowling-ball-database/<brand>/cores        → 核心名 | Core Type | RG | Diff | MB Diff | # Balls
 *     /bowling-ball-database/<brand>/coverstocks  → 材質名 | Type      | # Balls
 *   這兩張表就是「核心名 → 對稱性」與「材質名 → 材質類型」的權威對照表。
 *
 *   做法：
 *     1. 抓每個品牌的 /cores 與 /coverstocks，存成對照表
 *     2. 用資料庫每顆球的 core / coverstock 文字去查表
 *     3. 查不到就退回字串推估
 *
 * 用法：node scraper/backfill_bowwwl_dir_types.mjs [併發數]
 * 輸出：scraper/.bowwwl_dir_types_cache.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.bowwwl_dir_types_cache.json');

const read = (f) => {
  /* f 可能是相對檔名，也可能是絕對路徑；兩種都要能讀，
     否則快取會永遠讀不到（然後每次執行都被覆蓋掉）。 */
  const p = path.isAbsolute(f) ? f : path.join(DIR, f);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* ---------- 品牌目錄清單 ---------- */
const urls = (read('.bowwwl_sitemap_cache.json') || [])
  .filter(u => /\/bowling-ball-database\/[^/]+\/[^/]+$/.test(u));
const brands = new Set();
for (const u of urls) {
  const seg = u.replace(/\/+$/, '').split('/');
  brands.add(seg[seg.length - 2]);
}

/* ---------- 解析表格 ---------- */
function parseTable(html) {
  const rows = re.findAll(html);
  return rows;
}
const re = {
  findAll(html) {
    const out = [];
    const m = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
    for (const r of m) {
      const tds = r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) || [];
      const cells = tds.map(t => {
        const v = t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ').trim();
        return v;
      });
      out.push(cells);
    }
    return out;
  },
};

function coreType(v) {
  const t = (v || '').trim();
  if (/^asym/i.test(t)) return 'Asymmetric';
  if (/^sym/i.test(t)) return 'Symmetric';
  return '';
}
function coverType(v) {
  const t = (v || '').trim();
  if (!t) return '';
  const l = t.toLowerCase();
  if (l.includes('polyester')) return 'Polyester';
  if (l.includes('urethane')) return 'Urethane';
  if (l.includes('pearl')) return 'Pearl';
  if (l.includes('hybrid')) return 'Hybrid';
  if (l.includes('particle') || l.includes('solid')) return 'Solid';
  return '';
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
    } catch {
      if (i === 2) return null;
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}

const cache = read(CACHE_FILE) || {};
const targets = [];
for (const b of brands) {
  for (const kind of ['cores', 'coverstocks']) {
    const key = b + '/' + kind;
    if (cache[key]) continue;
    targets.push({ key, url: `https://www.bowwwl.com/bowling-ball-database/${b}/${kind}` });
  }
}
console.log(`品牌 ${brands.size} 個，待抓目錄頁 ${targets.length} 張（併發 ${CONC}）`);

let done = 0;
async function worker() {
  while (targets.length) {
    const t = targets.shift();
    const html = await get(t.url);
    done++;
    if (!html) { console.log(`  ${t.key}: 取不到`); continue; }
    const rows = parseTable(html);
    const rec = { core: {}, cover: {} };
    for (const cells of rows) {
      if (cells.length < 2) continue;
      const name = cells[0];
      if (!name || /^(name|sort descending)$/i.test(name)) continue;
      if (t.key.endsWith('/cores')) {
        const ct = coreType(cells[1]);
        if (ct) rec.core[norm(name)] = { name, type: ct };
      } else {
        const cv = coverType(cells[1]);
        if (cv) rec.cover[norm(name)] = { name, type: cv };
      }
    }
    cache[t.key] = rec;
    if (done % 20 === 0) {
      console.log(`  進度 ${done}/${done + targets.length}`);
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
console.log(`完成，快取 ${Object.keys(cache).length} 個品牌目錄`);
console.log(`→ ${CACHE_FILE}`);
