/* 最後一批：bowwwl 型號「字元折疊」比對（處理 Son Q / SonQ / 706c A / 706CA 等寫法差異）
 *
 * 規則：把型號與 slug 都去除所有非英數字後，
 *   - 型號完全相符 → 採用
 *   - 型號是 slug 前綴（例如 "sonq" 前綴 "soniq" 不算；"sonq" == slug 前 5 需 slug 以 sonq 開頭）
 *   - 其餘同系列變體（不同色/年份）以「額外 token 數最少」+ 變體詞白名單挑選
 *
 * 為安全起見，型號字串必須是 slug 的「完整 token 序列前綴」或「slug 去掉變體詞後的完全相等」。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };
const nb = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const STOP = new Set(['bowling', 'ball', 'balls', 'hybrid', 'solid', 'pearl', 'tour', 'pro', 'mix',
  'edition', 'black', 'blue', 'red', 'green', 'gold', 'pink', 'purple', 'white', 'gray', 'grey',
  'orange', 'yellow', 'with', 'and', 'the', 'for', 'of', 'in', 'to']);
const tok = s => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));

/* 變體詞：顏色/材質/年份/版本 → 同型號的不同變體，可接受 */
const VARIANT = /^(various|colors?|colours?|ruby|sapphire|emerald|amethyst|obsidian|platinum|gold|silver|bronze|black|blue|red|green|pink|purple|orange|yellow|white|gray|grey|navy|teal|cyan|magenta|marble|cobalt|burgundy|azure|goldstone|pearl|solid|hybrid|shiny|sparkle|ice|storm|ice?)$|^(19|20)\d{2}$/;

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const db = read('bowling_db.json', []);
const local = read('ball_images_local.json', {});
const bow = read('.bowwwl_img_cache.json', {});

const entries = Object.entries(bow).map(([p, u]) => {
  const m = p.match(/\/bowling-ball-database\/([^/]+)\/(.+)$/);
  return m && /\/public\/balls\//.test(u) ? { brand: m[1], slug: m[2], url: u, page: p } : null;
}).filter(Boolean);

const byBrand = {};
for (const e of entries) (byBrand[nb(e.brand)] = byBrand[nb(e.brand)] || []).push(e);

const out = {};
let hit = 0;
const detail = [];

for (const b of db) {
  const fk = frontKey(b.brand, b.model);
  if (local[fk]) continue;
  const cands = byBrand[nb(b.brand)] || [];
  const mt = tok(b.model);
  const mflat = nb(b.model);
  if (!mt.length || !cands.length) continue;

  /* 候選：slug 去掉變體詞後 = 型號 */
  const scored = [];
  for (const e of cands) {
    const et = tok(e.slug);
    const extra = et.filter(t => !mt.includes(t));
    const variantOnly = extra.every(x => VARIANT.test(x));
    const eflat = nb(e.slug);

    let kind = null;
    if (eflat === mflat) kind = 'exact';
    else if (variantOnly && et.length && mt.every(t => et.includes(t))) kind = 'variant';
    else if (eflat.startsWith(mflat) && variantOnly) kind = 'prefix';
    if (!kind) continue;
    /* ambiguous：多個都不錯時，額外 token 越少越好 */
    scored.push({ e, kind, extra: extra.length, variantOnly });
  }
  if (!scored.length) continue;

  scored.sort((a, z) => {
    const rank = k => (k === 'exact' ? 0 : k === 'variant' ? 1 : 2);
    return rank(a.kind) - rank(z.kind) || a.extra - z.extra;
  });
  const best = scored[0];
  /* 若最佳是 prefix/variant 且有同品質的其他候選 → 放棄（不確定） */
  if (best.kind !== 'exact') {
    const eq = scored.filter(s => s.kind === best.kind && s.extra === best.extra);
    if (eq.length > 1) { detail.push(`AMBIG ${b.brand} ${b.model} :: ${eq.map(x => x.e.slug).join(' | ')}`); continue; }
  }

  out[fk] = { url: best.e.url, brand: b.brand, model: b.model, title: best.e.slug, page: best.e.page, source: 'bowwwl.com', rule: best.kind };
  hit++;
  detail.push(`${best.kind.toUpperCase()} ${b.brand} ${b.model} -> ${best.e.slug}`);
}

/* 抓不到東西時不要把檔案清空（會造成工作目錄一直有未提交變更，
   而且這些是補充用的快取，清空反而會讓 merge 少資料）。 */
if (out && Object.keys(out).length) {
  fs.writeFileSync(path.join(DIR, 'ball_images_bowwwl_aggressive.json'), JSON.stringify(out, null, 1));
} else {
  console.log('本次沒有補到新球，保留既有 ball_images_bowwwl_aggressive.json');
}
console.log(`最後一批補到 ${hit} 顆`);
console.log(detail.join('\n'));
