/* 補抓「核心對稱性」與「材質類型」— 直接抓資料庫裡每顆球的 sourcePage
 *
 * 背景：
 *   資料庫裡每顆球都有 sourcePage（bowwwl 的球頁網址）。
 *   bowwwl 球頁上有兩個專屬欄位：
 *     field--name-field-core-type       → Symmetric / Asymmetric
 *     field--name-field-coverstock-type → Pearl Reactive / Solid Reactive ...
 *   原本的 backfill_bowwwl_types.mjs 只對「brand-model」slug 做比對，
 *   所以像 Roto Grip Mutant Cell Pearl、Nu Line X-Calibur 系列這種
 *   sourcePage 明明有值、卻因為 slug 對不上而漏掉的球，可以直接補回。
 *
 * 用法：node scraper/backfill_sourcepage_types.mjs [併發數]
 * 輸出：scraper/.sourcepage_types_cache.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.sourcepage_types_cache.json');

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
      await new Promise(r => setTimeout(r, 900));
    }
  }
  return null;
}

/* bowwwl 欄位：<div class="field field--name-field-core-type ..."><div class="field__item">Asymmetric</div> */
function fieldValue(html, field) {
  const re = new RegExp(
    'field--name-' + field + '[\\s\\S]{0,400}?field__item"[^>]*>\\s*([^<]{1,60}?)\\s*<', 'i');
  const m = html.match(re);
  return m ? m[1].trim() : '';
}

function mapCoverType(text) {
  const t = (text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('polyester')) return 'Polyester';
  if (t.includes('urethane')) return 'Urethane';
  if (t.includes('pearl')) return 'Pearl';
  if (t.includes('hybrid')) return 'Hybrid';
  if (t.includes('particle') || t.includes('solid')) return 'Solid';
  if (t.includes('polymer')) return 'Polymer';
  if (/\brubber\b/.test(t)) return 'Rubber';
  return '';
}
function mapCoreType(text) {
  const t = (text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('asym')) return 'Asymmetric';
  if (t.includes('sym')) return 'Symmetric';
  return '';
}

const db = read('bowling_db.json') || [];
const targets = db.filter((b) => (!b.coverType || !b.coreType) && b.sourcePage);

let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次 */ }

const todo = targets.filter((b) => !cache[b.sourcePage]);
console.log(`有 sourcePage 且缺欄位：${targets.length} 顆，待抓 ${todo.length}（併發 ${CONC}）`);

let done = 0, hit = 0;
const save = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), 'utf8');

async function worker() {
  while (todo.length) {
    const b = todo.shift();
    const html = await get(b.sourcePage);
    if (html) {
      const ct = fieldValue(html, 'field-core-type');
      const cv = fieldValue(html, 'field-coverstock-type');
      const rec = {
        url: b.sourcePage,
        coreTypeRaw: ct,
        coreType: mapCoreType(ct),
        coverTypeRaw: cv,
        coverType: mapCoverType(cv),
      };
      cache[b.sourcePage] = rec;
      if (rec.coreType || rec.coverType) hit++;
    } else {
      cache[b.sourcePage] = { miss: true };
    }
    done++;
    if (done % 10 === 0) { save(); console.log(`  進度 ${done}/${targets.length}（有值 ${hit}）`); }
  }
}

await Promise.all(Array.from({ length: CONC }, () => worker()));
save();
console.log(`\n完成：有值 ${hit}/${targets.length}`);
console.log(`→ ${CACHE_FILE}`);
