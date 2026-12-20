/* 用 bowwwl 補齊資料庫缺 coreType / coverType 的球（改進版比對器）
 *
 * 舊版 backfill_bowwwl_types.mjs 用「品牌正規化 + 型號正規化」完全相等比對，
 * 導致很多球對不上（例：資料庫 model "Nitrous" vs bowwwl slug "nitrous-various-colors"）。
 * 這版改成：
 *   1. 先完全命中
 *   2. 再用 token 包含比對（model 是 bowwwl model 的前綴／子字串）
 *   3. 最後用正規化字串的相似度（Levenshtein / difflib）挑最佳候選，
 *      並要求同品牌目錄，避免跨品牌誤配
 *   4. 品牌目錄別名：資料庫的 NANODESU/ABS → bowwwl 的 abs-300 等
 *
 * 只抓「資料庫缺 coreType 或 coverType 且已對上網址」的球，並保留已抓到的快取。
 *
 * 用法：node scraper/backfill_bowwwl_types.mjs [併發數]
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONC = Number(process.argv[2] || 6);
const CACHE_FILE = path.join(DIR, '.bowwwl_types_cache.json');

const read = (f) => {
  /* f 可能是相對檔名，也可能是絕對路徑；兩種都要能讀，
     否則快取會永遠讀不到（然後每次執行都被覆蓋掉）。 */
  const p = path.isAbsolute(f) ? f : path.join(DIR, f);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return null; }
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/* 羅馬數字/圈數/版本等裝飾字元比對時忽略 */
const loose = (s) => norm(s).replace(/\d+/g, '').replace(/^(the|ii|iii|iv|v|x)/, '');

function coverTypeFromBowwwl(v) {
  const t = (v || '').trim();
  if (!t) return '';
  const l = t.toLowerCase();
  if (l.includes('pearl') && l.includes('urethane')) return 'Urethane';
  if (l.includes('polyester')) return 'Polyester';
  if (l.includes('pearl')) return 'Pearl';
  if (l.includes('urethane')) return 'Urethane';
  if (l.includes('hybrid')) return 'Hybrid';
  if (l.includes('particle') || l.includes('solid')) return 'Solid';
  return '';
}
function coreTypeFromBowwwl(v) {
  const t = (v || '').trim();
  if (/^asym/i.test(t)) return 'Asymmetric';
  if (/^sym/i.test(t)) return 'Symmetric';
  return '';
}

/* ---------- 建立 bowwwl 索引 ---------- */
const urls = (read('.bowwwl_sitemap_cache.json') || [])
  .filter(u => /\/bowling-ball-database\/[^/]+\/[^/]+$/.test(u));

/* 目錄名 → 該目錄下所有 (model, url) */
const byDir = new Map();
for (const u of urls) {
  const seg = u.replace(/\/+$/, '').split('/');
  const dir = seg[seg.length - 2];
  const model = seg[seg.length - 1];
  if (!byDir.has(dir)) byDir.set(dir, []);
  byDir.get(dir).push({ model, url: u, norm: norm(model), tokens: tokens(model) });
}

/* 資料庫品牌 → bowwwl 目錄名 */
const BRAND_DIR = {
  'dv8': ['dv8'], 'dv 8': ['dv8'], 'rto grip': ['roto-grip'],
  'nanodesu': ['abs-300', 'nanodesu'], 'abs': ['abs-300'],
  'pro-am': ['pro-am', 'team'], 'nu line': ['nu-line'], 'nu-line': ['nu-line'],
  'columbia 300': ['columbia-300'], '900 global': ['900-global'],
  'lane 1': ['lane-1'], 'big bowling': ['big-bowling'],
};

function dirsForBrand(brand) {
  const b = norm(brand);
  if (BRAND_DIR[b]) return BRAND_DIR[b];
  return [b];
}

/* 把型號切成 token，並合併連續數字（"Mission 1 0" → ["mission","10"]）
   bowwwl 的 slug 常在尾巴多接顏色／重量／版本詞
   （"tropical-surge-purplenavy-solid"），所以比對規則是
   「資料庫 token 必須是候選 token 的順序子序列」，
   且候選多出的 token 不能太多，避免配錯到別的球。 */
function tokens(model) {
  const raw = String(model || '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (!raw) return [];
  const out = [];
  for (const p of raw.split(/\s+/)) {
    if (/^\d+$/.test(p) && out.length && /^\d+$/.test(out[out.length - 1])) {
      out[out.length - 1] += p;          /* 合併連續數字 */
    } else {
      out.push(p);
    }
  }
  return out;
}

/* 材質詞：資料庫型號裡若帶了某種材質，候選不能帶不同材質 */
const MAT = ['solid', 'pearl', 'hybrid', 'urethane', 'polyester', 'reactive', 'particle'];

/* 一個候選模型是否可以配對到資料庫型號
 *
 * bowwwl 的 slug 常把顏色／材質接在尾巴：
 *   資料庫 "Tropical Surge"        ↔ bowwwl "tropical-surge"
 *   資料庫 "Tropical Surge - Pink/Black" ↔ bowwwl "tropical-surge"
 *   資料庫 "Storm Mix - Black/Silver"    ↔ bowwwl "mix-various-colors"
 * 所以規則：
 *   1. 完全命中最好
 *   2. 資料庫 token 是候選 token 的前綴（候選只多接尾巴）
 *   3. 候選 token 是資料庫 token 的前綴（資料庫多接顏色）
 *   4. 只比對第一個 token，且雙方材質詞不衝突
 * 然後用「多接的 token 數」排序，選最貼近的那個。 */
function candidateOk(dbTok, cand) {
  if (!dbTok.length || !cand.tokens.length) return false;
  const d = dbTok, c = cand.tokens;

  /* 材質詞必須一致（不允許一個是 pearl 另一個是 solid） */
  const dMat = d.filter(t => MAT.includes(t));
  const cMat = c.filter(t => MAT.includes(t));
  for (const m of dMat) if (!cMat.includes(m)) return false;

  const n = Math.min(d.length, c.length);
  for (let i = 0; i < n; i++) {
    if (d[i] !== c[i]) return false;
  }
  /* 允許的額外 token 上限 3 個（顏色通常是 2～3 個） */
  if (Math.abs(d.length - c.length) > 3) return false;
  /* 第一個 token 不同就直接否決（避免 Storm Mix 配到 marvel-maxx） */
  if (d[0] !== c[0]) return false;
  return true;
}

function matchUrl(brand, model) {
  const dirs = dirsForBrand(brand);
  const dbTok = tokens(model);
  let best = null;
  for (const dir of dirs) {
    const list = byDir.get(dir);
    if (!list) continue;
    for (const cand of list) {
      if (cand.norm === norm(model)) return { url: cand.url, dir, model: cand.model, score: 1 };
    }
    for (const cand of list) {
      if (!candidateOk(dbTok, cand)) continue;
      const extra = Math.abs(cand.tokens.length - dbTok.length);
      const score = 1 - extra * 0.05;
      if (!best || score > best.score) {
        best = { url: cand.url, dir, model: cand.model, score };
      }
    }
  }
  return best;
}

/* ---------- 决定要抓的目標 ---------- */
const db = read('bowling_db.json') || [];
const cache = read(CACHE_FILE) || {};

/* --full：全量抓（不只缺值的），用來驗證既有值是否正確、檢查跨來源衝突 */
const FULL = process.argv.includes('--full');
const need = FULL ? db : db.filter(b => !b.coreType || !b.coverType);
const targets = [];
let matched = 0;
for (const b of need) {
  const m = matchUrl(b.brand, b.model);
  if (!m) continue;
  matched++;
  const ck = b.slug || norm(b.brand) + '-' + norm(b.model);
  if (cache[ck]) continue;
  targets.push({ b, url: m.url, ck, matched: m.model });
}
console.log(`${FULL ? '全量' : '缺值'} ${need.length} 顆，可對上 bowwwl ${matched} 顆，待抓 ${targets.length} 顆（併發 ${CONC}）`);

function parseFields(html) {
  /* 注意：不能用 `field--name-field-coverstock` 直接開頭比對，
     因為 "field--name-field-coverstock-type" 也會被比對到，
     結果會把「Type」欄位誤當成「Coverstock」原值
     （core / core-type 同樣問題）。所以用 (?!-) 排除型別欄位。 */
  const grab = (name) => {
    const re = new RegExp('field--name-field-' + name + '(?!-)[\\s\\S]{0,1200}?field__item[^>]*>\\s*([\\s\\S]{0,300}?)</div>');
    const m = html.match(re);
    if (!m) return '';
    const v = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return v && v !== '—' ? v : '';
  };
  return {
    coreType: grab('core-type'),
    coverstockType: grab('coverstock-type'),
    core: grab('core'),
    coverstock: grab('coverstock'),
  };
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

let done = 0, ok = 0, miss = 0;
async function worker() {
  while (targets.length) {
    const t = targets.shift();
    const html = await get(t.url);
    done++;
    if (!html) { miss++; continue; }
    const f = parseFields(html);
    const rec = {
      coreType: coreTypeFromBowwwl(f.coreType),
      coverType: coverTypeFromBowwwl(f.coverstockType),
      coreRaw: f.core,
      coverstockRaw: f.coverstock,
      matchedModel: t.matched,
    };
    cache[t.ck] = rec;
    if (rec.coreType || rec.coverType) ok++; else miss++;
    if (done % 50 === 0) {
      console.log(`  進度 ${done}/${done + targets.length}（有值 ${ok}／無值 ${miss}）`);
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1), 'utf8');
console.log(`完成：有值 ${ok}／無值 ${miss}，快取共 ${Object.keys(cache).length} 筆`);
console.log(`→ ${CACHE_FILE}`);
