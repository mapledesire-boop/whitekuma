/* 從 bowwwl 的「全部球款總表」補齊核心對稱性與外殼材質類型
 *
 * ── 為什麼需要這一支 ──
 *   bowwwl 有一張總表（/bowling-ball-database?discontinued=All&overseas=All）
 *   每列都有：Ball | Brand | Release Date | Coverstock | Factory Finish |
 *             Core | RG | Diff | MB Diff | US/Overseas | Discontinued
 *   而且 Coverstock 欄位同時含「材質名」與「材質類型」，
 *   Core 欄位同時含「核心名」與「對稱性」。
 *   這張表連「只有薄殼頁」的球（例如 ABS / NANODESU / PRO-am 的日本球）
 *   都收錄，是目前最完整的來源。
 *
 *   搭配 /bowling-ball-database/<brand>/<model> 的連結，可以把資料
 *   精確對回資料庫的每一顆球（用 brand+model 比對）。
 *
 * 用法：node scraper/backfill_bowwwl_master.mjs [併發數]
 * 輸出：scraper/.bowwwl_master_cache.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 4);
const CACHE_FILE = path.join(DIR, '.bowwwl_master_cache.json');

const read = (f) => {
  const p = path.isAbsolute(f) ? f : path.join(DIR, f);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const BASE = 'https://www.bowwwl.com/bowling-ball-database?discontinued=All&overseas=All';

/* 材質類型詞：總表的 Coverstock 欄位形如
   "ReX Pearl Pearl Reactive" / "HK22 - PowerKoil 27 Solid Solid Reactive"，
   類型詞永遠在最後。 */
const COVER_TYPES = ['Solid Reactive', 'Pearl Reactive', 'Hybrid Reactive',
  'Urethane Reactive', 'Polyester Reactive', 'Particle Reactive',
  'Urethane Solid', 'Urethane Pearl', 'Urethane Hybrid',
  'Solid', 'Pearl', 'Hybrid', 'Urethane', 'Polyester', 'Particle'];
const CORE_TYPES = ['Asymmetric', 'Symmetric'];

function splitCover(text) {
  const t = String(text || '').trim();
  for (const ct of COVER_TYPES) {
    if (t.endsWith(ct)) {
      return { coverstock: t.slice(0, t.length - ct.length).trim(), coverType: mapCover(ct) };
    }
  }
  return { coverstock: t, coverType: '' };
}
function mapCover(ct) {
  const l = ct.toLowerCase();
  if (l.includes('polyester')) return 'Polyester';
  if (l.includes('urethane')) return 'Urethane';
  if (l.includes('pearl')) return 'Pearl';
  if (l.includes('hybrid')) return 'Hybrid';
  if (l.includes('particle') || l.includes('solid')) return 'Solid';
  return '';
}
function splitCore(text) {
  const t = String(text || '').trim();
  for (const ct of CORE_TYPES) {
    if (t.endsWith(ct)) {
      return { core: t.slice(0, t.length - ct.length).trim(), coreType: ct };
    }
  }
  return { core: t, coreType: '' };
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 30000);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.text();
    } catch {
      if (i === 2) return null;
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

function parsePage(html) {
  const out = [];
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
  for (const row of rows) {
    const tds = row.match(/<td[^>]*>[\s\S]*?<\/td>/g) || [];
    if (tds.length < 6) continue;
    const cells = tds.map(t => t
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#039;/g, "'")
      .replace(/\s+/g, ' ').trim());
    const link = row.match(/href="(\/bowling-ball-database\/[^"]+)"/);
    if (!link) continue;
    const url = 'https://www.bowwwl.com' + link[1];
    const seg = link[1].split('/').filter(Boolean);       /* [..., 'bowling-ball-database', brand, model] */
    const brand = seg[seg.length - 2] || '';
    const model = seg[seg.length - 1] || '';
    const cover = splitCover(cells[3]);
    const core = splitCore(cells[5]);
    out.push({
      url, brand, model,
      ballName: cells[0],
      coverstock: cover.coverstock, coverType: cover.coverType,
      core: core.core, coreType: core.coreType,
      rg: cells[6] || '', diff: cells[7] || '', mbDiff: cells[8] || '',
    });
  }
  return out;
}

const cache = read(CACHE_FILE) || {};
const pages = [];
for (let p = 1; p <= 20; p++) pages.push(p);

const targets = pages.filter(p => !cache['page' + p]);
console.log(`總表共 ${pages.length} 頁，待抓 ${targets.length} 頁（併發 ${CONC}）`);

let done = 0;
async function worker() {
  while (targets.length) {
    const p = targets.shift();
    const url = p === 1 ? BASE : BASE + '&page=' + p;
    const html = await get(url);
    done++;
    if (!html) { console.log(`  page ${p}: 取不到`); continue; }
    const rows = parsePage(html);
    cache['page' + p] = rows;
    console.log(`  page ${p}: ${rows.length} 列`);
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
const total = Object.values(cache).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
console.log(`完成，共 ${total} 列`);
console.log(`→ ${CACHE_FILE}`);
