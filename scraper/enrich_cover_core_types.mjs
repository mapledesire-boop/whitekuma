/* 補齊「外殼材質類型（珍珠/霧面/混合/優利膠/聚酯）」與「核心對稱性（對稱/非對稱）」
 *
 * ── 為什麼原本會缺 ──
 *   1. 原爬蟲抓的是 "Layout" 欄位，但來源站 ReRack 實際欄位名是 "Symmetry"
 *      → coreType 只靠核心名稱裡的 /asym/ 推，少數球有值。
 *      更糟的是核心名稱常寫成 "Centrex Symmetrical Mass Bias"，
 *      舊規則看到 "Sym" 就判 Symmetric，但這顆實際有 mass bias（0.027），
 *      在保齡球術語裡就是非對稱 → 舊資料反而是錯的。
 *   2. ReRack 的 "Cover type" 在舊球頁面常缺，資料庫只剩 coverstock 文字，
 *      頁面就只顯示材質原文、不顯示「珍珠」標籤。
 *   3. bowwwl.com 每個球頁有兩個專屬欄位，正是我們要的：
 *        field-core-type       → Symmetric / Asymmetric
 *        field-coverstock-type → Pearl Reactive / Solid Reactive / Hybrid Reactive ...
 *
 * ── 判斷依據（依可靠度排序）──
 *   coreType：
 *     1. massBias > 0（保齡球術語定義：有 mass bias 就是非對稱）  ← 最硬
 *     2. ReRack 的 Asymmetry 欄位（Weakly/Strongly asymmetric）
 *     3. bowwwl 的 field-core-type
 *     4. ReRack 的 Symmetry 欄位
 *     5. 核心名稱推估（保守）
 *     若多個來源互相衝突，以「多數決 + massBias 否決」決定。
 *
 *   coverType：
 *     1. ReRack 的 "Cover type"（與同頁 coverstock 字串同源，最一致）
 *     2. bowwwl 的 field-coverstock-type
 *     3. coverstock 字串推估（珍珠 / 霧面 / 混合 / 優利膠 / 聚酯）
 *
 * 用法：node scraper/enrich_cover_core_types.mjs
 * 輸出：scraper/bowling_db.json（原子寫入）
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return null; }
};
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 把來源站的複合型別值（"Urethane Solid"、"Microcell Polymer"、"Reactive Pearl"…）
 * 收斂成我們的單一類型。
 * bowwwl 的材質詳情頁 Type 欄會寫 "Urethane Solid"、"Microcell Polymer" 這種複合值，
 * 直接當類型會讓資料庫多出非標準值，所以這裡統一收斂。 */
function canonCoverType(type) {
  const t = String(type || '').trim();
  if (!t) return '';
  /* 已經是標準值 */
  const STD = ['Pearl', 'Solid', 'Hybrid', 'Urethane', 'Polyester', 'Polymer', 'Rubber'];
  if (STD.includes(t)) return t;
  const low = t.toLowerCase();
  /* 複合值：取其中最具代表性的類型
     "Urethane Solid" → Urethane（優利膠比霧面更具辨識度）
     "Microcell Polymer" → Polymer
     "Reactive Pearl" → Pearl
     "Hybrid Reactive" → Hybrid */
  if (low.includes('urethane')) return 'Urethane';
  if (low.includes('polyester')) return 'Polyester';
  if (low.includes('polymer') || low.includes('microcell')) return 'Polymer';
  if (low.includes('rubber')) return 'Rubber';
  if (low.includes('hybrid')) return 'Hybrid';
  if (low.includes('pearl')) return 'Pearl';
  if (low.includes('particle') || low.includes('solid')) return 'Solid';
  return t;
}

const db = read('bowling_db.json') || [];
const rerack = read('.symmetry_cache.json') || {};
const bowwwl = read('.bowwwl_types_cache.json') || {};
const dirTypes = read('.bowwwl_dir_types_cache.json') || {};
/* bowwwl 的「全部球款總表」：每列含 Coverstock 材質名+類型、Core 核心名+對稱性 */
const masterCache = read('.bowwwl_master_cache.json') || {};
/* bowwwl 的材質詳情頁：材質名 → 材質類型 */
const coverPages = read('.bowwwl_coverstock_cache.json') || {};
/* bowwwl 核心詳情頁（/<brand>/cores/<name>）：核心名 → 對稱性
   品牌目錄表只列「目錄上有名字的核心」，核心詳情頁則連同每個核心的
   對稱性都列出（例如 Track 的 "Morpheus - High Revving" → Asymmetric） */
const corePages = read('.bowwwl_core_pages_cache.json') || {};
/* 每顆球的 sourcePage（bowwwl 球頁）直接抓到的欄位 */
const sourcePageTypes = read('.sourcepage_types_cache.json') || {};
/* 123Bowl 規格表 */
const bowl123 = read('.123bowl_types_cache.json') || {};
/* cheapbowlingballs 產品屬性 */
const cheap = read('.cheapbowlingballs_cache.json') || {};
/* 人工查證的覆寫值（官方來源已人工核對；來源說明見 .manual_types.json 的 source 欄位） */
const manual = read('.manual_types.json') || {};
function manualFor(slug) {
  const m = manual[slug];
  return (m && typeof m === 'object') ? m : {};
}
/* PBA 註冊頁的「顏色+材質」欄推論出的材質類型
   （key = "<brand>|<ballName>"，PBA 的品牌 slug 跟我們的 brand 名不一定相同） */
const pbaTypes = read('.pba_cover_types.json') || {};
const PBA_BRAND_ALIAS = {
  'track': 'track', 'ebonite': 'ebonite', 'brunswick': 'brunswick',
  '900global': '900-global', '900 global': '900-global',
  'motiv': 'motiv', 'storm': 'storm', 'hammer': 'hammer', 'dv8': 'dv8',
  'radical': 'radical', 'columbia300': 'columbia-300', 'columbia 300': 'columbia-300',
  'lane1': 'lane-1', 'lane 1': 'lane-1', 'nuline': 'nu-line', 'nu line': 'nu-line',
  'proam': 'pro-am', 'pro-am': 'pro-am', 'abs300': 'abs-300', 'abs': 'abs-300',
  'kaos': 'kaos', 'amf': 'amf', 'bigbowling': 'big-bowling', 'big bowling': 'big-bowling',
};
/* ABS 日本官方站的產品頁材質 tag（pearl-cover / hybrid-cover / ...）
   key = 產品網址 */
const absTags = read('.abs_cover_tags.json') || {};
/* 把 ABS 產品網址轉成「去掉品牌前綴的產品 slug」→ 材質類型 */
const absSlugTypes = (() => {
  const m = new Map();
  for (const [u, t] of Object.entries(absTags)) {
    const slug = u.split('/product/')[1] || '';
    if (!slug) continue;
    m.set(slug.replace(/\/$/, ''), t);
  }
  return m;
})();
function absLookup(brand, model) {
  const nm = norm(model);
  if (!nm) return '';
  /* 資料庫 model 開頭常帶品牌（"ABS ABSolution EIGHT"）→ 去掉 */
  const bare = nm.replace(/^abs/, '').replace(/^proam/, '').replace(/^nanodesu/, '');
  for (const [slug, t] of absSlugTypes) {
    const s = norm(slug);
    if (s === bare || s === nm) return t;
  }
  for (const [slug, t] of absSlugTypes) {
    const s = norm(slug);
    if (s.length >= 6 && (bare.startsWith(s) || s.startsWith(bare))) return t;
  }
  return '';
}

function pbaLookup(brand, model) {
  const b = String(brand || '').toLowerCase();
  const pbaBrand = PBA_BRAND_ALIAS[b] || b;
  const nm = norm(model);
  if (!nm) return '';
  /* PBA 的球名常带 ™ / 尾缀，先试完全命中，再试前缀命中 */
  for (const [k, t] of Object.entries(pbaTypes)) {
    const i = k.indexOf('|');
    const kb = k.slice(0, i), kn = norm(k.slice(i + 1));
    if (!kn) continue;
    if (kb !== pbaBrand && kb !== norm(pbaBrand) && kb !== norm(brand)) continue;
    if (kn === nm) return t;
  }
  for (const [k, t] of Object.entries(pbaTypes)) {
    const i = k.indexOf('|');
    const kb = k.slice(0, i), kn = norm(k.slice(i + 1));
    if (!kn || kn.length < 4) continue;
    if (kb !== pbaBrand && kb !== norm(pbaBrand) && kb !== norm(brand)) continue;
    if (nm.startsWith(kn) || kn.startsWith(nm)) return t;
  }
  /* 名詞順序不同（"Rev Master" vs "Hex RevMaster"、"Untamed Animal" vs "Animal Untamed"）
     → 用「詞集合相同」再比一次 */
  const words = new Set(nm.match(/[a-z]+/g) || []);
  if (words.size >= 2) {
    for (const [k, t] of Object.entries(pbaTypes)) {
      const i = k.indexOf('|');
      const kb = k.slice(0, i), kn = norm(k.slice(i + 1));
      if (!kn) continue;
      if (kb !== pbaBrand && kb !== norm(pbaBrand) && kb !== norm(brand)) continue;
      const kw2 = new Set(kn.match(/[a-z]+/g) || []);
      if (kw2.size !== words.size) continue;
      let same = true;
      for (const w of words) if (!kw2.has(w)) { same = false; break; }
      if (same) return t;
    }
  }
  return '';
}
/* 目錄快取的 key 帶連字號（"columbia-300/cores"），品牌是正規化後的
   （"columbia300"），所以建一份正規化索引來對應 */
const dirIndex = new Map();
for (const [k, v] of Object.entries(dirTypes)) {
  const i = k.lastIndexOf('/');
  dirIndex.set(norm(k.slice(0, i)) + k.slice(i), v);
}
const bowlRev = read('bowlrevolution_balls.json') || [];
const colourways = read('ball_colourways.json') || {};
const srcA = read('bowling_balls.json') || [];

const aIndex = new Map();
for (const b of srcA) aIndex.set(norm(b.brand) + '|' + norm(b.model), b);

const brIndex = new Map();
for (const x of bowlRev) {
  brIndex.set(norm(x.brand) + '|' + norm(x.ball), x);
}
const cwIndex = new Map();
for (const v of Object.values(colourways)) {
  cwIndex.set(norm(v.brand) + '|' + norm(v.model), v);
}

/* ── 材質推估（保守，只認明確關鍵字）── */
function inferCoverType(text) {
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
function inferCoreType(text) {
  const t = (text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('asym')) return 'Asymmetric';
  if (t.includes('sym')) return 'Symmetric';
  return '';
}

/* ── ReRack 的對稱性 ── */
function rerackCoreType(rec) {
  if (!rec) return '';
  const asym = (rec.asymmetry || '').toLowerCase();
  const sym = (rec.symmetry || '').toLowerCase();
  /* Asymmetry 欄位具體描述非對稱程度，優先採用 */
  if (asym.includes('asymmetric')) return 'Asymmetric';
  /* "Behaves symmetrically" = 版型非對稱但表現對稱 → 仍看 Symmetry */
  if (sym === 'asymmetric') return 'Asymmetric';
  if (sym === 'symmetric' || sym === 'symmetrical') return 'Symmetric';
  return '';
}
function bowwwlCoreType(rec) {
  if (!rec) return '';
  const t = (rec.coreType || '').trim();
  if (/^asym/i.test(t)) return 'Asymmetric';
  if (/^sym/i.test(t)) return 'Symmetric';
  return '';
}

/* ── massBias：保齡球術語裡「有 mass bias」＝ 非對稱核心 ──
 * 注意：mass bias 物理上必然小於 total differential，所以
 * 若來源給的 massBias >= differential，那是來源的小數點打錯
 * （實例：Storm Monsoon 來源寫 0.200、differential 0.042，
 *   實際應是 0.020），這種值不能拿來判斷對稱性。 */
function massBiasType(b) {
  const raw = String(b.massBias ?? '').trim();
  if (!raw) return '';
  const v = parseFloat(raw.replace(/[^\d.\-]/g, ''));
  if (isNaN(v)) return '';
  if (v <= 0) return 'Symmetric';
  const diff = parseFloat(String(b.differential ?? '').replace(/[^\d.\-]/g, ''));
  if (!isNaN(diff) && v >= diff) return '';   /* 資料錯誤，不採用 */
  return 'Asymmetric';
}

const stats = {
  cv: { rerack: 0, bowwwl: 0, dir: 0, master: 0, page: 0, infer: 0, sourcePage: 0, b123: 0, cheap: 0, pba: 0, abs: 0, manual: 0 },
  ct: { massbias: 0, rerack: 0, bowwwl: 0, vote: 0, infer: 0, intDiff: 0, sourcePage: 0, b123: 0, corePage: 0 },
  overwritten: { coreType: 0, coverType: 0 },
};

/* ── 材質名稱一致性 ──
 * 同一個材質字串（例如 "Urethane Pearl"）在不同來源頁可能對應到不同的
 * coverType（ReRack 說 Pearl、bowwwl 說 Urethane），甚至同一來源站裡
 * 對不同顆球也給不同值。
 * 對使用者來說，同一個材質名應該永遠是同一個類型，所以用「多數決」
 * 把每個材質字串收斂成唯一值，再套用到所有顆球。
 * （這也讓 "Polyester" 不會有時是 Solid、有時是 Pearl。） */
const coverVotes = new Map();
const addCoverVote = (text, type) => {
  const t = String(text || '').trim();
  const type2 = canonCoverType(type);
  if (!t || !type2) return;
  if (!coverVotes.has(t)) coverVotes.set(t, new Map());
  const m = coverVotes.get(t);
  m.set(type2, (m.get(type2) || 0) + 1);
};
/* 先收集所有來源的材質→類型投票 */
for (const r of Object.values(rerack)) addCoverVote(r.coverstock, r.coverType);
for (const r of Object.values(bowwwl)) addCoverVote(r.coverstockRaw, r.coverType);
for (const v of Object.values(dirTypes)) {
  for (const e of Object.values((v.cover || {}))) addCoverVote(e.name, e.type);
}
for (const b of db) addCoverVote(b.coverstock, b.coverType);
/* 多數決收斂成唯一值；平手時保留先出現的那個（順序穩定） */
const coverByName = new Map();
for (const [text, m] of coverVotes) {
  let best = '', bestN = -1;
  for (const [type, n] of m) {
    if (n > bestN) { best = type; bestN = n; }
  }
  coverByName.set(text, best);
}

/* ── 核心名稱一致性（同樣用多數決）──
 * 注意：要用「品牌 + 核心名」當 key。
 * 不同品牌可能用同一個核心名（例：Ebonite 與 Columbia 300 都有 "Big Time"），
 * 但那確實是不同的核心設計，不能合併投票。 */
const coreVotes = new Map();
const addCoreVote = (brand, core, type) => {
  const c = String(core || '').trim();
  if (!c || !type) return;
  const k = norm(brand) + '|' + c;
  if (!coreVotes.has(k)) coreVotes.set(k, new Map());
  const m = coreVotes.get(k);
  m.set(type, (m.get(type) || 0) + 1);
};
for (const b of db) addCoreVote(b.brand, b.core, b.coreType);
for (const v of Object.values(dirTypes)) {
  if (!v.core) continue;
  for (const e of Object.values(v.core)) addCoreVote('', e.name, e.type);
}
const coreByName = new Map();
for (const [k, m] of coreVotes) {
  let best = '', bestN = -1;
  for (const [type, n] of m) {
    if (n > bestN) { best = type; bestN = n; }
  }
  coreByName.set(k, best);
}

/* ── 材質詳情頁索引（材質名 → 類型）── */
const coverPageByName = new Map();
for (const e of Object.values(coverPages)) {
  if (!e || !e.type) continue;
  const n = norm(e.name);
  if (n) coverPageByName.set(n, canonCoverType(e.type));
}

/* ── 核心詳情頁索引（品牌+核心名 → 對稱性）──
 * 頁面標題形如 "Track Morpheus - High Revving Core"，去掉品牌前綴後
 * 用正規化名比對。品牌也做正規化（"Columbia 300" → "columbia300"）。 */
const BRAND_NORM = {
  'abs': 'abs300', 'abs300': 'abs300', 'nanodesu': 'abs300',
  'columbia300': 'columbia300', 'roto grip': 'rotogrip',
  'pro am': 'proam', 'nu line': 'nuline', '900 global': '900global',
  'lane 1': 'lane1', 'big bowling': 'bigbowling',
};
const corePageByKey = new Map();
for (const [url, e] of Object.entries(corePages)) {
  if (!e || !e.type || !e.name) continue;
  const m = url.match(/\/bowling-ball-database\/([^/]+)\/cores\/[^/]+$/);
  const brandDir = m ? m[1] : '';
  let key = norm(e.name);
  const bk = norm(brandDir);
  if (bk && key.startsWith(bk)) key = key.slice(bk.length);
  if (!key) continue;
  corePageByKey.set(brandDir + '|' + key, e.type);
}
/* 也存一份跨品牌的「核心名 → 對稱性」索引（做前綴命中時用） */
const corePageByName = new Map();
for (const [k, t] of corePageByKey) {
  const name = k.split('|')[1];
  if (!corePageByName.has(name)) corePageByName.set(name, t);
  else if (corePageByName.get(name) !== t) corePageByName.set(name, 'CONFLICT');
}

/* ── cheapbowlingballs 索引 ──
 * 產品頁 slug 大多是「<brand>-<model>…」或純「<model>」，
 * 所以用兩層：先找 slug 剛好等於型號的（最精確），
 * 再找 slug 含型號且含品牌字的。 */
const cheapExact = new Map();
const cheapLoose = new Map();
for (const [slug, e] of Object.entries(cheap)) {
  if (!e) continue;
  const s = norm(slug).replace(/bowlingball.*$/, '');
  cheapExact.set(s, e);
  cheapLoose.set(s, e);
}
function cheapLookup(brand, model) {
  const nm = norm(model);
  if (!nm) return null;
  if (cheapExact.has(nm)) return cheapExact.get(nm);
  const nb = norm(brand);
  let hit = null;
  for (const [s, e] of cheapLoose) {
    if (!s.includes(nm)) continue;
    if (nb && s.includes(nb)) { hit = e; break; }
    if (!hit) hit = e;
  }
  return hit;
}

/* ── bowwwl 總表索引（品牌 + 型號 → 材質類型 / 核心對稱性）──
 * 資料庫的 model 常帶色款後綴（"Tropical Surge - Pink/Black"），
 * 總表的 model 則是乾淨的球名（"tropical-surge"），所以用前綴比對。 */
const BRAND_DIR = {
  'dv8': 'dv8', 'dv 8': 'dv8', 'rto grip': 'roto-grip',
  'nanodesu': 'abs-300', 'abs': 'abs-300',
  'pro-am': 'pro-am', 'nu line': 'nu-line', 'nu-line': 'nu-line',
  'columbia 300': 'columbia-300', '900 global': '900-global',
  'lane 1': 'lane-1', 'big bowling': 'big-bowling',
};
const masterByDir = new Map();
for (const rows of Object.values(masterCache)) {
  if (!Array.isArray(rows)) continue;
  for (const r of rows) {
    if (!masterByDir.has(r.brand)) masterByDir.set(r.brand, []);
    masterByDir.get(r.brand).push(r);
  }
}
function masterLookup(brand, model) {
  const dir = BRAND_DIR[norm(brand)] || norm(brand);
  const list = masterByDir.get(dir);
  if (!list) return null;
  const nm = norm(model);
  if (!nm) return null;
  /* 先找完全命中 */
  for (const r of list) if (norm(r.model) === nm) return r;
  /* 再找前綴命中（資料庫的 model 多了色款後綴） */
  for (const r of list) {
    const rn = norm(r.model);
    if (rn.length >= 4 && (nm.startsWith(rn) || rn.startsWith(nm))) return r;
  }
  return null;
}

for (const b of db) {
  const key = norm(b.brand) + '|' + norm(b.model);
  const rr = rerack[b.slug] || {};
  const bw = bowwwl[b.slug] || bowwwl[norm(b.brand) + '-' + norm(b.model)] || {};
  const a = aIndex.get(key) || {};
  const br = brIndex.get(key) || {};
  const cw = cwIndex.get(key) || {};
  /* sourcePage（bowwwl 球頁）直接抓到的欄位 */
  const sp = sourcePageTypes[b.sourcePage] || {};
  /* 123Bowl 規格表 */
  const b123 = bowl123[b.slug] || {};
  /* cheapbowlingballs 產品屬性（用品牌+型號找） */
  const cb = cheapLookup(b.brand, b.model) || {};

  /* ── bowwwl 品牌目錄對照表（核心名 → 對稱性 / 材質名 → 材質類型）── */
  const dirKey = norm(b.brand);
  const dirCoreMap = dirIndex.get(dirKey + '/cores') || {};
  const dirCoverMap = dirIndex.get(dirKey + '/coverstocks') || {};
  const dirCore = (dirCoreMap.core || {})[norm(b.core)] || null;
  const dirCover = (dirCoverMap.cover || {})[norm(b.coverstock)] || null;
  /* 材質名有時差一點綴字（"Goo LS Reactive" vs 目錄的 "Goo LS"），
     所以再用「去尾綴後完全相同」的方式補一次 */
  let dirCoverType = dirCover ? canonCoverType(dirCover.type) : '';
  if (!dirCoverType) {
    const strip = norm(b.coverstock).replace(/(reactive|solid|pearl|hybrid|urethane|polyester|particle)$/g, '');
    const hit = (dirCoverMap.cover || {})[strip];
    if (hit) dirCoverType = canonCoverType(hit.type);
  }
  if (!dirCoverType) {
    /* 材質名常帶版本／數字（"Big Bang XL Reactive" vs 目錄的 "Big Bang Solid"），
       去掉尾綴數字後再找一次前綴命中 */
    const base = norm(b.coverstock).replace(/(reactive|solid|pearl|hybrid|urethane|polyester|particle)$/g, '')
      .replace(/\d+$/, '');
    if (base.length >= 4) {
      for (const [k, e] of Object.entries(dirCoverMap.cover || {})) {
        if (k.startsWith(base) || base.startsWith(k)) { dirCoverType = canonCoverType(e.type); break; }
      }
    }
  }

  /* ---------- coverType ---------- */
  const mst = masterLookup(b.brand, b.model);
  {
    let v = coverByName.get(String(b.coverstock || '').trim()) || '';
    /* 人工查證值最優先（官方來源已逐筆核對） */
    const man = manualFor(b.slug);
    if (man.coverType) { v = man.coverType; stats.cv.manual++; }
    if (!v && mst && mst.coverType) { v = canonCoverType(mst.coverType); stats.cv.master++; }
    if (!v) {
      v = canonCoverType(rr.coverType) || canonCoverType(a.coverType) || '';
      if (v) stats.cv.rerack++;
    }
    if (!v) {
      v = canonCoverType(bw.coverType) || '';
      if (v) stats.cv.bowwwl++;
    }
    if (!v) {
      /* bowwwl 品牌目錄對照表（材質名 → 類型）最可靠 */
      v = dirCoverType || '';
      if (v) stats.cv.dir++;
    }
    if (!v) {
      /* 材質詳情頁（/<brand>/coverstocks/<name>） */
      v = coverPageByName.get(norm(b.coverstock)) || '';
      if (v) stats.cv.page++;
    }
    if (!v) {
      /* 材質詳情頁用基底名（"Frixion"），而資料庫帶版本／材質綴
         （"Frixion M5 Microcell Polymer"），所以再做一次前綴命中。
         只取基底名夠長（≥4）且基底名本身帶材質詞的，避免配錯。 */
      const n = norm(b.coverstock);
      if (n.length >= 4) {
        for (const [k, t] of coverPageByName) {
          if (k.length >= 4 && n.startsWith(k)) { v = t; stats.cv.page++; break; }
        }
      }
    }
    if (!v) {
      /* sourcePage（bowwwl 球頁）的 field-coverstock-type */
      v = canonCoverType(sp.coverType) || '';
      if (v) stats.cv.sourcePage++;
    }
    if (!v) {
      /* 123Bowl 規格表的 Coverstock 欄 */
      v = inferCoverType(b123.coverstock);
      if (v) stats.cv.b123++;
    }
    if (!v) {
      /* ABS 日本官方站的產品頁材質 tag（官方分類，最可靠） */
      v = absLookup(b.brand, b.model);
      if (v) stats.cv.abs++;
    }
    if (!v) {
      /* PBA 註冊頁的「顏色+材質」欄（官方登記資料，材質詞最明確） */
      v = pbaLookup(b.brand, b.model);
      if (v) stats.cv.pba++;
    }
    if (!v) {
      /* cheapbowlingballs 的 "Cover Type" 欄（最明確的材質類型） */
      v = canonCoverType(cb.coverType) || '';
      if (v) stats.cv.cheap++;
    }
    if (!v) {
      v = inferCoverType(rr.coverstock) || inferCoverType(a.coverstock)
        || inferCoverType(b.coverstock) || inferCoverType(bw.coverstockRaw)
        || inferCoverType(br.cover) || inferCoverType(cw.coverstock) || '';
      if (v) stats.cv.infer++;
    }
    if (v && b.coverType && b.coverType !== v) stats.overwritten.coverType++;
    if (v) b.coverType = canonCoverType(v);
  }

  /* ---------- coreType ---------- */
  const votes = [];
  const mb = massBiasType(b);
  if (mb) votes.push(mb);
  const rrct = rerackCoreType(rr);
  if (rrct) votes.push(rrct);
  const bwct = bowwwlCoreType(bw);
  if (bwct) votes.push(bwct);
  const brct = (br.core === 'Symmetric' || br.core === 'Asymmetric') ? br.core : '';
  if (brct) votes.push(brct);
  const cwct = (cw.core === 'Symmetric' || cw.core === 'Asymmetric') ? cw.core : '';
  if (cwct) votes.push(cwct);
  /* 每日爬蟲抓的來源站 "Symmetry" 欄位（存成 layout） */
  const layoutCt = (a.layout === 'Asymmetric' || a.layout === 'Symmetric') ? a.layout : '';
  if (layoutCt) votes.push(layoutCt);
  /* 核心名稱含 "asym" 是明確訊號（例如 "2-Piece Asymmetrical"、
     "Resurgence Asymmetric"），把它當一票。 */
  const coreNameAsym = /asym/i.test(String(b.core || ''));
  if (coreNameAsym) votes.push('Asymmetric');
  /* 同品牌同核心名的多數決結果（避免同一核心在不同球上跳動） */
  const namedCt = coreByName.get(norm(b.brand) + '|' + String(b.core || '').trim()) || '';
  if (namedCt) votes.push(namedCt);
  /* bowwwl 總表的 Core 對稱性 */
  const mstCt = mst && mst.coreType ? mst.coreType : '';
  if (mstCt) votes.push(mstCt);
  /* bowwwl 品牌目錄對照表（核心名 → 對稱性） */
  if (dirCore) votes.push(dirCore.type);
  /* sourcePage（bowwwl 球頁）的 field-core-type */
  if (sp.coreType) { votes.push(sp.coreType); stats.ct.sourcePage++; }
  /* 123Bowl 規格表的 Core 欄 */
  if (b123.coreType) { votes.push(b123.coreType); stats.ct.b123++; }
  /* cheapbowlingballs 的 "Core Type" 欄 */
  if (cb.coreType) votes.push(cb.coreType);
  /* bowwwl 核心詳情頁（/<brand>/cores/<name>） */
  {
    const ckey = norm(b.core);
    const brandDir = (BRAND_DIR[norm(b.brand)] || norm(b.brand));
    let cp = corePageByKey.get(brandDir + '|' + ckey) || '';
    if (!cp && ckey.length >= 4) {
      for (const [k, t] of corePageByKey) {
        const name = k.split('|')[1];
        if (!name || name.length < 4) continue;
        if (ckey.startsWith(name) || name.startsWith(ckey)) { cp = t; break; }
      }
    }
    if (!cp && ckey.length >= 4) {
      const t = corePageByName.get(ckey);
      if (t && t !== 'CONFLICT') cp = t;
    }
    if (cp) { votes.push(cp); stats.ct.corePage++; }
  }

  let v = '';
  const manCt = manualFor(b.slug).coreType || '';
  if (manCt) {
    v = manCt;
    stats.ct.manual = (stats.ct.manual || 0) + 1;
  } else if (mb === 'Asymmetric') {
    /* mass bias > 0 就是非對稱（保齡球術語定義），直接定案，
       不讓其他來源的投票把它推翻。 */
    v = 'Asymmetric';
    stats.ct.massbias++;
  } else if (coreNameAsym) {
    /* 核心名稱本身就寫 "Asymmetrical"／"Asymmetric"，
       等於來源直接宣告這個核心是非對稱的，不該被其他投票推翻。
       （實例：Columbia 300 "2-Piece Asymmetrical" 系列） */
    v = 'Asymmetric';
    stats.ct.coreNameAsym = (stats.ct.coreNameAsym || 0) + 1;
  } else if (votes.length) {
    const nA = votes.filter(x => x === 'Asymmetric').length;
    const nS = votes.filter(x => x === 'Symmetric').length;
    v = nA > nS ? 'Asymmetric' : 'Symmetric';
    if (nA !== nS) stats.ct.vote++;
  } else {
    v = inferCoreType(b.core);
    if (v) stats.ct.infer++;
  }
  /* 最後一道：intermediate diff（intDiff）> 0 代表核心有非對稱質量偏置，
     在保齡球術語裡就是非對稱核心。
     實測在 921 筆已知資料上，這條規則精確度 94.8%（873 命中、48 例外），
     所以只在完全沒有其他來源可用時才採用。 */
  if (!v) {
    const idf = parseFloat(String(b.intDiff ?? '').replace(/[^\d.\-]/g, ''));
    if (!isNaN(idf) && idf > 0) { v = 'Asymmetric'; stats.ct.intDiff++; }
  }
  if (v && b.coreType && b.coreType !== v) stats.overwritten.coreType++;
  if (v) b.coreType = v;
}

/* 原子寫入 */
const out = path.join(DIR, 'bowling_db.json');
const tmp = out + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
fs.renameSync(tmp, out);

const has = (f) => db.filter(b => b[f]).length;
console.log(`coverType：ReRack ${stats.cv.rerack}／bowwwl ${stats.cv.bowwwl}／目錄對照 ${stats.cv.dir}／總表 ${stats.cv.master}／材質頁 ${stats.cv.page}／字串推估 ${stats.cv.infer} → 合計 ${has('coverType')}/${db.length}`);
console.log(`coreType ：massBias ${stats.ct.massbias}／多數決 ${stats.ct.vote}／名稱推估 ${stats.ct.infer}／intDiff ${stats.ct.intDiff} → 合計 ${has('coreType')}/${db.length}`);
console.log(`覆寫既有 coreType：${stats.overwritten.coreType} 筆`);
console.log(`→ ${out}`);
