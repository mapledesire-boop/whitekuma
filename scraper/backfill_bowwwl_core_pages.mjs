/* 補抓「核心對稱性」— 來源：bowwwl.com 核心詳情頁（/<brand>/cores/<name>）
 *
 * 背景：
 *   bowwwl 的品牌目錄表（/<brand>/cores）有核心名→對稱性，但只列出
 *   「目錄上有名字的核心」。資料庫裡有些球的核心名在目錄表找不到對應
 *   （例如 Track 的 "Morpheus" 目錄上是 "Morpheus - High Revving"，
 *     "Core 2 Technology" 完全沒列）。
 *   核心詳情頁 /<brand>/cores/<slug> 則直接寫明 "Core Type: Asymmetric"，
 *   而且頁面底部還列出「使用這個核心的球」，可反查。
 *
 * 輸出：scraper/.bowwwl_core_pages_cache.json
 *   { "<brand>/<core-slug>": { name, type, balls: [球名...] } }
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.bowwwl_core_pages_cache.json');

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return null; }
};

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!r.ok) return null;
      const t = await r.text();
      if (t.includes('Page not found')) return null;
      return t;
    } catch {
      if (i === 2) return null;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  return null;
}

function parseCorePage(html) {
  /* 頁面結構：Core Type</dt><dd>Asymmetric</dd> */
  let type = '';
  const m = html.match(/field--name-field-core-type[\s\S]{0,500}?field__item">\s*([^<]{1,40}?)\s*</i)
    || html.match(/Core Type[\s\S]{0,600}?<dd[^>]*>\s*([^<]{1,30}?)\s*<\/dd>/i);
  if (m) {
    const t = m[1].trim();
    if (/^sym/i.test(t)) type = 'Symmetric';
    else if (/^asym/i.test(t)) type = 'Asymmetric';
  }
  /* 核心名稱：<title>Track Morpheus - High Revving Core | bowwwl.com */
  let name = '';
  const tm = html.match(/<title>[^<]*?([A-Za-z0-9][^<|]{1,60}?)\s*Core\s*\|\s*bowwwl/i);
  if (tm) name = tm[1].trim();
  /* 使用這個核心的球：頁面表格裡的球名欄 */
  const balls = [];
  const section = html.slice(html.indexOf('Balls with the'));
  for (const mm of section.matchAll(/<td[^>]*>\s*(?:<[^>]+>\s*)*([^<>]{2,60}?)\s*(?:<[^>]+>\s*)*<\/td>/gi)) {
    const t = mm[1].trim();
    if (t && !/^(Ball|Release Date|Sort ascending|Coverstock|Factory Finish|US\/Overseas Release|Discontinued)$/i.test(t)) {
      balls.push(t);
    }
  }
  return { type, name, balls: [...new Set(balls)] };
}

const sm = read('.bowwwl_sitemap_cache.json') || [];
const coreUrls = sm.filter((u) => /\/cores\/[^/]+$/.test(u) && !/\/cores\/cores$/.test(u));

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次 */ }

const todo = coreUrls.filter((u) => !cache[u]);
console.log(`核心詳情頁 ${coreUrls.length} 個，快取已有 ${coreUrls.length - todo.length}，待抓 ${todo.length}（併發 ${CONC}）`);

let done = 0, found = 0;
const save = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');

async function worker() {
  while (todo.length) {
    const u = todo.shift();
    const html = await get(u);
    if (html) {
      const p = parseCorePage(html);
      if (p.type) {
        cache[u] = p;
        found++;
      }
    }
    done++;
    if (done % 25 === 0) { save(); console.log(`  進度 ${done}/${coreUrls.length}（有對稱性 ${found}）`); }
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
save();
console.log(`\n完成：有對稱性 ${found}/${coreUrls.length}`);
console.log(`→ ${CACHE_FILE}`);
