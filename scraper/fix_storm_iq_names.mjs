/* Storm IQ 家族：名稱統一 + 去重 + 圖檔/索引重新對齊
 *
 * 背景（使用者回報）：顯示應該是 Storm IQ Tour A.I.。
 *   Storm 的 IQ 家族有兩種寫法：
 *     - 2025 A.I. 世代：官方就是 'IQ Tour A.I.'
 *     - 舊世代：官方寫法是 '!Q Tour …'（ReRack h1 / bowwwl 頁標都是 '!Q'），
 *       但球上的 logo 也是 '!Q'，所以看起來像 IQ。
 *   爬蟲只能從 slug 推導 → 變成 'Iq Tour A I'、'!Q Tour A I' 等各種寫法。
 *
 * 決定：顯示層一律用不帶驚嘆號的 'IQ …'（使用者指定的 'Storm IQ Tour A.I.'），
 *   因為前端 ballKeyOf() 會把 '!q' 正規化成 'iq'，
 *   所以 '!Q Tour Pink' 與 'IQ Tour Pink' 對應到同一個 key
 *   → 使用者已加入的球不會走失，球照索引也不會斷。
 *
 * 同時處理：
 *   1. 資料庫裡同一顆球有 ReRack 版（'Iq Tour Pink'）與 bowwwl 色款版
 *      （'!Q Tour Pink'）兩筆重複 → 合併成一筆。
 *   2. 舊球照檔名是 storm_q_tour_*.webp → 改名成 storm_iq_tour_*.webp，
 *      並同步更新 ball_images.json / ball_images_local.json 等索引的 key。
 *
 * 原子寫入，中途失敗不會留下半截 JSON。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(process.cwd(), 'balls', 'ballimg');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const writeAtomic = (f, data) => {
  const p = path.join(DIR, f);
  const t = p + '.tmp';
  fs.writeFileSync(t, data, 'utf8');
  fs.renameSync(t, p);
};

/* ── 1. 名稱統一 ───────────────────────────────────────────── */
/* 人工校正的官方名稱（唯一依據，slug → 名稱） */
const OVERRIDES = read('model_name_overrides.json', {});

function canonicalModel(model) {
  let m = String(model || '').trim();
  /* '!Q Tour …' / 'Iq Tour …' / 'IQ Tour …' → 'IQ Tour …' */
  m = m.replace(/^!Q\s+(?=Tour|Spear)/i, 'IQ ');
  m = m.replace(/^Iq\s+(?=Tour|Spear)/i, 'IQ ');
  m = m.replace(/^IQ\s+(?=Tour|Spear)/i, 'IQ ');
  /* 'Blue Iq' → 'Blue IQ' */
  m = m.replace(/\bIq$/i, 'IQ');
  return m;
}

/* 去重鍵：品牌 + 正規化型號（去掉所有非英數字元） */
const dupKey = (b) => {
  const m = canonicalModel(b.model);
  return `${String(b.brand || '').toLowerCase().replace(/[^a-z0-9]+/g, '')}|${m.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
};

/* 合併時的欄位優先序 */
function score(b) {
  let s = 0;
  if (b.weights && Object.keys(b.weights).length) s += 10;
  if (b.coreImg) s += 6;
  if (b.sourcePage) s += 4;
  if (b.img) s += 2;
  if (b.core && b.core !== 'Symmetric') s += 3;
  if (b.coverstock && b.coverstock !== 'Hybrid Reactive') s += 1;
  if (b.rg) s += 1;
  /* 有 ReRack slug 的優先（slug 是穩定的外部識別碼） */
  if (b.slug && !/colorway/i.test(String(b.source || ''))) s += 2;
  return s;
}
function mergeTwo(base, extra) {
  const out = { ...base };
  for (const k of Object.keys(extra)) {
    const v = extra[k];
    if (v === undefined || v === null || v === '') continue;
    if (k === 'weights' && (!v || typeof v !== 'object' || !Object.keys(v).length)) continue;
    if (k === 'modelFixedAt') continue;
    out[k] = v;
  }
  if (out.core === 'Symmetric' && extra.core && extra.core !== 'Symmetric') out.core = extra.core;
  if (out.coverstock === 'Hybrid Reactive' && extra.coverstock && extra.coverstock !== 'Hybrid Reactive') {
    out.coverstock = extra.coverstock;
  }
  return out;
}

/* ── 2. 資料庫：改名 + 去重 ────────────────────────────────── */
const db = read('bowling_db.json', []);
if (!Array.isArray(db)) throw new Error('bowling_db.json 格式錯誤');

let renamed = 0;
for (const b of db) {
  const c = OVERRIDES[b.slug] || canonicalModel(b.model);
  if (c !== b.model) {
    console.log(`  ✏️ ${b.slug || b.model}: '${b.model}' → '${c}'`);
    b.model = c;
    b.modelFixedAt = new Date().toISOString().slice(0, 10);
    renamed++;
  }
}

const groups = new Map();
const order = [];
for (const b of db) {
  const k = dupKey(b);
  if (!groups.has(k)) { groups.set(k, []); order.push(k); }
  groups.get(k).push(b);
}
const kept = [];
let dupGroups = 0, dupRemoved = 0;
for (const k of order) {
  const g = groups.get(k);
  if (g.length === 1) { kept.push(g[0]); continue; }
  g.sort((a, b) => score(b) - score(a));
  let base = g[0];
  for (let i = 1; i < g.length; i++) base = mergeTwo(base, g[i]);
  dupGroups++;
  dupRemoved += g.length - 1;
  console.log(`  🔗 合併重複：${base.brand} ${base.model}（${g.length} 筆 → 1 筆，slug ${base.slug || '-'}）`);
  kept.push(base);
}
writeAtomic('bowling_db.json', JSON.stringify(kept, null, 2));

/* ── 3. 球照索引：重新對齊 key ───────────────────────────────
 * 舊 key：storm_q_tour_pink（來自 '!Q Tour Pink'）
 * 新 key：storm_iq_tour_pink（來自 'IQ Tour Pink'）
 * 兩者指的是同一顆球，所以索引也要搬過去。 */
const frontKeyOf = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/!q/g, 'iq')
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

/* 舊 → 新 key 對照（用資料庫的實際名稱推出來） */
const dbByKey = new Map();
for (const b of kept) dbByKey.set(frontKeyOf(b.brand, b.model), b);

for (const f of ['ball_images.json', 'ball_images_local.json', 'ball_weights.json', 'ball_core_local.json', 'ball_colourways.json']) {
  const obj = read(f, null);
  if (!obj || typeof obj !== 'object') continue;
  const out = {};
  let moved = 0;
  for (const [k, v] of Object.entries(obj)) {
    let nk = k;
    if (v && typeof v === 'object') {
      const bm = v.brand && v.model ? frontKeyOf(v.brand, v.model) : null;
      if (bm && dbByKey.has(bm)) nk = bm;
    }
    if (!nk.startsWith('storm_q_tour') && !nk.startsWith('storm_iq_tour')) {
      out[nk] = v;
      continue;
    }
    /* storm_q_tour_x → storm_iq_tour_x */
    const m = nk.match(/^storm_(q|iq)_tour_(.+)$/);
    if (m) {
      const cand = `storm_iq_tour_${m[2]}`;
      if (out[cand]) { moved++; continue; }   /* 已有 → 丟棄重複 */
      nk = cand;
      moved++;
    }
    if (v && typeof v === 'object') {
      if (v.file) v.file = nk + '.webp';
      if (v.model && /!?Q\s|^Iq\s/i.test(v.model)) v.model = canonicalModel(v.model);
    }
    out[nk] = v;
  }
  writeAtomic(f, JSON.stringify(out, null, 2));
  console.log(`  📇 ${f}: 重新對齊 ${moved} 筆`);
}

/* ── 4. 球照檔名：storm_q_tour_*.webp → storm_iq_tour_*.webp ── */
let renamedFiles = 0;
for (const f of fs.readdirSync(IMG_DIR)) {
  const m = f.match(/^storm_q_tour_(.+)\.webp$/);
  if (!m) continue;
  const from = path.join(IMG_DIR, f);
  const to = path.join(IMG_DIR, `storm_iq_tour_${m[1]}.webp`);
  if (fs.existsSync(to)) { fs.unlinkSync(from); renamedFiles++; continue; }
  fs.renameSync(from, to);
  renamedFiles++;
}
console.log(`  🖼️  球照檔名重新對齊 ${renamedFiles} 個`);

/* ── 5. 資料庫裡的 img 路徑同步 ────────────────────────────── */
const db2 = read('bowling_db.json', []);
let imgFixed = 0;
for (const b of db2) {
  if (typeof b.img === 'string' && b.img.includes('/ballimg/storm_q_tour_')) {
    b.img = b.img.replace('/storm_q_tour_', '/storm_iq_tour_');
    imgFixed++;
  }
}
writeAtomic('bowling_db.json', JSON.stringify(db2, null, 2));

console.log(`\n✅ 完成：改名 ${renamed} 筆、合併重複 ${dupGroups} 組（移除 ${dupRemoved} 筆）、球照路徑修正 ${imgFixed} 筆`);
console.log(`   資料庫 ${db2.length} 顆`);
