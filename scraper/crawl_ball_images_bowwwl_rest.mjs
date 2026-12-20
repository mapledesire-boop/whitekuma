/* 補完剩餘缺圖：bowwwl.com 型號「包含且唯一」規則
 *
 * 對已用精確匹配（Jaccard=1.0）處理過的球以外，再用較寬鬏但仍可驗證的規則：
 *   型號 token 必須全部出現在 bowwwl slug 中，且候選唯一
 *   若多個候選（同型號不同配色/年度），取「額外 token 最少」者
 *   （資料庫型號未標顏色時，slug 為 <model>-various-colors 才是正解）
 *
 * 輸出：scraper/ball_images_bowwwl_rest.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };
const nb = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/* 前端 ballKeyOf() 規則（必須與 merge_bowling_balls.mjs 一致） */
const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const STOP = new Set(['bowling', 'ball', 'balls', 'hybrid', 'solid', 'pearl', 'tour', 'pro', 'mix',
  'edition', 'black', 'blue', 'red', 'green', 'gold', 'pink', 'purple', 'white', 'gray', 'grey',
  'orange', 'yellow', 'with', 'and', 'the', 'for', 'of', 'in', 'to', 'sc', 'sh']);
const tok = s => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));

/* 額外 token 若屬「顏色/材質/年份/版本」，表示同型號變體 → 可接受 */
const VARIANT_OK = new Set(['various', 'colors', 'color', 'colour', 'solid', 'pearl', 'hybrid',
  'ruby', 'sapphire', 'emerald', 'amethyst', 'obsidian', 'platinum', 'gold', 'silver', 'bronze',
  'black', 'blue', 'red', 'green', 'goldstone', 'magenta', 'navy', 'purple', 'orange', 'yellow',
  'white', 'gray', 'grey', 'pink', 'cyan', 'teal', 'burgundy', 'azure', 'cobalt', 'marble',
  '2010', '2011', '2012', '2013', '2014', '2015', '2016', '2017', '2018', '2019', '2020', '2021',
  '2022', '2023', '2024', '2025', '2026', 'i', 'ii', 'iii', 'iv', 'v', 'x', 'plus', 'vo',
  'limited', 'special', 't', 'l', 'mvp', 'edition', 'edition2']);

const db = read('bowling_db.json', []);
const local = read('ball_images_local.json', {});
const bow = read('.bowwwl_img_cache.json', {});

const entries = Object.entries(bow).map(([p, u]) => {
  const m = p.match(/\/bowling-ball-database\/([^/]+)\/(.+)$/);
  return m ? { brand: m[1], slug: m[2], url: u, page: p } : null;
}).filter(Boolean);

const byBrand = {};
for (const e of entries) (byBrand[nb(e.brand)] = byBrand[nb(e.brand)] || []).push(e);

const out = {};
let hit = 0, multi = 0;
for (const b of db) {
  const fk = frontKey(b.brand, b.model);
  if (local[fk]) continue;
  if ((b.img || '').includes('/ballimg/')) continue;
  const cands = byBrand[nb(b.brand)] || [];
  const mt = tok(b.model);
  if (!mt.length) continue;

  const matches = cands.filter(e => {
    /* bowwwl 沒有該球圖時會退化成網站 logo → 排除 */
    if (!/\/public\/balls\//.test(e.url)) return false;
    const et = tok(e.slug);
    return et.length && mt.every(t => et.includes(t));
  });
  if (!matches.length) continue;

  let pick;
  if (matches.length === 1) {
    pick = matches[0];
  } else {
    /* 多候選 → 取額外 token 最少且額外 token 全為變體詞者 */
    const scored = matches.map(e => {
      const et = tok(e.slug);
      const extra = et.filter(t => !mt.includes(t));
      const allVariant = extra.every(x => VARIANT_OK.has(x));
      return { e, extra: extra.length, allVariant, hasVarious: et.includes('various') };
    });
    const safe = scored.filter(s => s.allVariant);
    const pool = safe.length ? safe : scored;
    pool.sort((a, z) => (z.hasVarious - a.hasVarious) || (a.extra - z.extra));
    pick = pool[0].e;
    multi++;
  }
  out[fk] = { url: pick.url, brand: b.brand, model: b.model, title: pick.slug, page: pick.page, source: 'bowwwl.com', rule: 'contain' };
  hit++;
}

/* 抓不到東西時不要把檔案清空（會造成工作目錄一直有未提交變更，
   而且這些是補充用的快取，清空反而會讓 merge 少資料）。 */
if (out && Object.keys(out).length) {
  fs.writeFileSync(path.join(DIR, 'ball_images_bowwwl_rest.json'), JSON.stringify(out, null, 1));
} else {
  console.log('本次沒有補到新球，保留既有 ball_images_bowwwl_rest.json');
}
console.log(`補到 ${hit} 顆（其中多候選自動挑選 ${multi} 顆）`);
console.log(`→ ball_images_bowwwl_rest.json`);
