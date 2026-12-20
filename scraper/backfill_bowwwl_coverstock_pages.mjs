/* 從 bowwwl 的「材質詳情頁」補齊外殼材質類型
 *
 * ── 為什麼需要這一支 ──
 *   品牌目錄表（/<brand>/coverstocks）有時漏掉某些材質，
 *   個別球頁（/<brand>/<model>）對舊球也常缺欄位。
 *   但 bowwwl 有「材質詳情頁」（/<brand>/coverstocks/<name>），
 *   裡面的 field-coverstock-type 一定會給出材質類型
 *   （Pearl Reactive / Solid Reactive / Microcell Polymer / Rubber …）。
 *   這頁也會列出使用這個材質的所有球，可以用來交叉驗證。
 *
 * 用法：node scraper/backfill_bowwwl_coverstock_pages.mjs [併發數]
 * 輸出：scraper/.bowwwl_coverstock_cache.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.bowwwl_coverstock_cache.json');

const read = (f) => {
  const p = path.isAbsolute(f) ? f : path.join(DIR, f);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function mapCoverType(t) {
  const l = String(t || '').trim().toLowerCase();
  if (!l) return '';
  if (l.includes('polyester')) return 'Polyester';
  if (l.includes('urethane')) return 'Urethane';
  if (l.includes('pearl')) return 'Pearl';
  if (l.includes('hybrid')) return 'Hybrid';
  if (l.includes('particle') || l.includes('solid')) return 'Solid';
  if (l.includes('rubber')) return 'Rubber';
  if (l.includes('microcell') || l.includes('polymer')) return 'Polymer';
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

/* 候選網址：sitemap 裡所有 /coverstocks/<name> 頁 + 各品牌的 /coverstocks 目錄 */
const urls = (read('.bowwwl_sitemap_cache.json') || [])
  .filter(u => /\/bowling-ball-database\/[^/]+\/coverstocks\/[^/]+$/.test(u));

const cache = read(CACHE_FILE) || {};
const targets = [];
for (const u of urls) {
  const key = norm(u.replace(/^https?:\/\/[^/]+/, ''));
  if (cache[key]) continue;
  targets.push({ key, url: u });
}
console.log(`材質詳情頁 ${urls.length} 個，待抓 ${targets.length} 個（併發 ${CONC}）`);

let done = 0, ok = 0;
async function worker() {
  while (targets.length) {
    const t = targets.shift();
    const html = await get(t.url);
    done++;
    if (!html) continue;
    const m = html.match(/field--name-field-coverstock-type(?!-)[\s\S]{0,1400}?field__item[^>]*>\s*([\s\S]{0,300}?)<\/div>/);
    const raw = m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '';
    const type = mapCoverType(raw);
    /* 頁面標題當作材質名 */
    const nm = html.match(/<h1[^>]*>([\s\S]{0,120}?)<\/h1>/);
    const name = nm ? nm[1].replace(/<[^>]+>/g, '').trim() : '';
    cache[t.key] = { name, raw, type, url: t.url };
    if (type) ok++;
    if (done % 100 === 0) {
      console.log(`  進度 ${done}/${done + targets.length}（有類型 ${ok}）`);
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
console.log(`完成，有類型 ${ok}，快取 ${Object.keys(cache).length} 筆`);
console.log(`→ ${CACHE_FILE}`);
