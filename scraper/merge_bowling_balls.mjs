/* 合併兩個來源，產生保齡球比較資料庫
 *
 * 來源 A：scraper/bowling_balls.json        （ReRack，2,432 顆，完整規格）
 * 來源 B：scraper/bowlrevolution_balls.json （Bowl Revolution，在售球 + USBC 核准日期）
 *
 * 合併策略：
 *   - 以 A 為主（規模大、欄位齊）
 *   - B 補上「USBC 核准日期」與「Mass bias」
 *   - 用正規化的名稱（品牌+型號）比對兩邊
 *   - 標記「🔥 新品」= USBC 核准日期在近 N 天內
 *
 * 用法：node scraper/merge_bowling_balls.mjs [newDays]
 * 輸出：scraper/bowling_db.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';
import { canonicalBrand } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const NEW_DAYS = Number(process.argv[2] || 120);

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return []; }
};

const a = read('bowling_balls.json');
const b = read('bowlrevolution_balls.json');
const imgMap = read('ball_images.json');   // 真實球照 {ballKey: {url,...}}
const imgLocal = read('ball_images_local.json'); // 已下載縮圖 {ballKey: {file,...}}
console.log(`來源 A (ReRack): ${a.length} 顆`);
console.log(`來源 B (Bowl Revolution): ${b.length} 顆`);
console.log(`來源 C (真實球照): ${Object.keys(imgMap).length} 顆`);
console.log(`來源 D (本機縮圖): ${Object.keys(imgLocal).length} 顆`);

/* 正規化比對鍵：品牌 + 型號，小寫、去掉空白與標點 */
const norm = (s) => (s || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

const keyOf = (brand, model) => norm(brand) + '|' + norm(model);

/* ball_images.json 的鍵是前端 ballKeyOf() 規則（不是 keyOf），所以另建一張對照表 */
const imgIndex = new Map();
for (const ball of a) {
  const frontKey = frontKeyOf(ball.brand, ball.model);
  const img = imgMap[frontKey];
  if (img && img.url) imgIndex.set(frontKey, img.url);
  const loc = imgLocal[frontKey];
  if (loc && loc.file) imgIndex.set(frontKey, '/whitekuma/balls/ballimg/' + loc.file);
}

/* 來源 B 建立索引：多個鍵都試（品牌可能不同寫法） */
const bIndex = new Map();
for (const ball of b) {
  const keys = [
    keyOf(ball.brand, ball.ball),
    keyOf(ball.brand, ball.ball + ' ' + ball.cover),
  ];
  for (const k of keys) if (!bIndex.has(k)) bIndex.set(k, ball);
}

const now = new Date();
const cutoff = new Date(now.getTime() - NEW_DAYS * 86400000);

const merged = [];
let matched = 0;
for (const ball of a) {
  const k = keyOf(ball.brand, ball.model);
  const hit = bIndex.get(k) || bIndex.get(keyOf(ball.brand, ball.model + ' ' + (ball.coverType || '')));
  const usbc = hit ? (hit.usbcApproved || '') : '';
  const massBias = hit ? (hit.massBias || '') : '';
  if (hit) matched++;

  /* releaseDate 才是真正的上市日期；released 欄位是狀態列（Released / In Production） */
  const release = ball.releaseDate || '';
  /* 解析 "Aug 2020" / "2020-08" */
  const parsed = release ? new Date(release) : null;
  const releaseTs = parsed && !isNaN(parsed) ? parsed.getTime() : null;

  merged.push({
    slug: ball.slug,
    img: imgIndex.get(
      frontKeyOf(ball.brand, ball.model)
    ) || '',
    brand: canonicalBrand(ball.brand),
    model: ball.model || '',
    rg: ball.rg || '',
    differential: ball.differential || '',
    intDiff: ball.intDiff && ball.intDiff !== '—' ? ball.intDiff : '',
    core: ball.core || '',
    coreType: ball.core && /asym/i.test(ball.core) ? 'Asymmetric'
      : ball.core && /sym/i.test(ball.core) ? 'Symmetric' : '',
    coverstock: ball.coverstock || '',
    coverType: ball.coverType || '',
    finish: ball.finish || '',
    massBias,
    usbcApproved: usbc,
    released: release,
    releaseTs,
    status: ball.status || null,
    isNew: usbc ? (new Date(usbc).getTime() >= cutoff.getTime()) : false,
  });
}

/* ─────────────────────────────────────────────────────────────────────
 * 保留「其他來源」加入的條目（日本品牌、SUNBRIDGE、色款…）
 *
 * 歷史問題：這個腳本原本是「從零重建」整個 bowling_db.json，
 * 只用 ReRack + Bowl Revolution 兩個來源，所以每次跑完都會把
 * merge_japan_balls / merge_sunbridge_balls / merge_colourways
 * 加進來的球（尤其日本品牌球）全部洗掉。
 * 只要後面其中一個合併步驟失敗（抓不到、逾時、記憶體不足…），
 * 日本球就會從網站上消失。
 *
 * 需求（使用者）：以後掃描只新增新球並更新，不要刪掉既有的球。
 *
 * 修法（欄位級合併 + 保持既有順序）：
 *   - 以「既有 bowling_db.json 的順序」為主幹，只更新變了的欄位
 *   - 本次來源沒有的球 → 原樣保留（不刪）
 *   - 本次來源新增的球 → 插到「isNew 最前」的那一區
 *   - 既有條目上由其他腳本補的欄位（weights / origin / coreImg /
 *     hardness / color / condition / coreImg…）必須保留，
 *     否則每天重建都會把它們洗掉，造成巨大且錯誤的 diff。
 * ───────────────────────────────────────────────────────────────────── */
const prevDb = read('bowling_db.json');
/* 欄位級更新時，「空值不覆蓋既有值」——避免來源某天缺欄位就把資料清空 */
const MERGE_FIELDS = [
  'slug', 'img', 'rg', 'differential', 'intDiff', 'core',
  'coverstock', 'finish', 'massBias', 'usbcApproved',
  'released', 'releaseTs', 'status', 'isNew',
  'weights', 'coreImg', 'origin', 'sourceUrl', 'hardness', 'color',
  'condition', 'weight', 'baseModel', 'cover', 'diff',
];
/* 這些欄位若本次來源沒給值，就沿用既有的 */
function mergeEntry(prev, next) {
  const out = { ...prev };
  for (const f of MERGE_FIELDS) {
    const v = next[f];
    if (v === undefined || v === null || v === '') continue;
    if (f === 'weights' && (!v || typeof v !== 'object' || !Object.keys(v).length)) continue;
    out[f] = v;
  }
  /* 材質類型 / 核心對稱性：既有值優先（空值才補）。
   * 這兩個欄位是我們花很多人工查證 + 多個官方來源補到 100% 的，
   * ReRack 的原始欄位語意不同（它是廠商行銷描述），直接覆蓋會讓
   * 人工查證結果被洗掉。每日流程最後的 enrich_cover_core_types
   * 仍會再做一次權威判斷。 */
  for (const f of ['coreType', 'coverType']) {
    if (!out[f] && next[f]) out[f] = next[f];
  }
  return out;
}

{
  const nextByKey = new Map(merged.map(x => [keyOf(x.brand, x.model), x]));
  const seen = new Set();
  let kept = 0, updated = 0, added = 0;

  /* 主幹：依既有順序走，把有變更的欄位更新上去 */
  const result = [];
  for (const b of prevDb) {
    if (!b.brand && !b.model) continue;      /* 垃圾資料 */
    const k = keyOf(b.brand, b.model);
    if (seen.has(k)) continue;              /* 既有資料本身重複 → 只留第一筆 */
    seen.add(k);
    const nx = nextByKey.get(k);
    if (nx) {
      result.push(mergeEntry(b, nx));
      updated++;
    } else {
      result.push(b);                       /* 本次來源沒這顆 → 原樣保留 */
      kept++;
    }
  }
  /* 本次來源新增的球 → 接在後面 */
  for (const x of merged) {
    const k = keyOf(x.brand, x.model);
    if (seen.has(k)) continue;
    seen.add(k);
    result.push(x);
    added++;
  }
  merged.length = 0;
  merged.push(...result);
  console.log(`既有資料合併: 更新 ${updated} 顆、保留 ${kept} 顆（來源未提供）、新增 ${added} 顆`);
}

/* ═══════════════════════════════════════════════════════════════════
 * 品牌名正規化（最後一道防線）
 *
 * 來源站的品牌寫法不一致：ReRack / bowling.com 用官方寫法（DV8），
 * bowwwl 系列爬蟲把 URL slug 標題化 → Dv8。
 * 兩邊混在資料庫裡會讓比較頁與「我的球庫」的品牌篩選分裂成兩組。
 *
 * 這裡在寫檔前把所有條目的 brand 過一次 canonicalBrand()，
 * 並把正規化後 brand+model 重複的條目合併（保留先出現的那筆）。
 * 注意：比對鍵本來就忽略大小寫，所以重複只可能來自大小寫差異。
 * ═══════════════════════════════════════════════════════════════════ */
{
  let renamed = 0;
  for (const x of merged) {
    const cb = canonicalBrand(x.brand);
    if (cb !== x.brand) { x.brand = cb; renamed++; }
  }
  const dupSeen = new Set();
  const before = merged.length;
  const dedup = merged.filter(x => {
    const k = keyOf(x.brand, x.model);
    if (dupSeen.has(k)) return false;
    dupSeen.add(k);
    return true;
  });
  merged.length = 0;
  merged.push(...dedup);
  console.log(`品牌名正規化: 改名 ${renamed} 筆、合併重複 ${before - dedup.length} 筆`);
}

/* 排序：穩定排序（Array.sort 在 V8 是穩定的），
 * 只讓「新品」與「日期變了」的條目換位，既有順序盡量不動，
 * 避免每天產生巨大的無意義 diff。 */
merged.sort((x, y) => {
  if (x.isNew !== y.isNew) return x.isNew ? -1 : 1;
  const rx = y.releaseTs || 0, ry = x.releaseTs || 0;
  if (rx !== ry) return rx - ry;
  return 0;
});

/* 原子寫入：先寫暫存檔再 rename，避免中途被 kill 掉時留下半截的 JSON */
{
  const out = path.join(DIR, 'bowling_db.json');
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, out);
}

const brands = {};
for (const m of merged) brands[m.brand] = (brands[m.brand] || 0) + 1;
const withRg = merged.filter(m => m.rg).length;
const withDiff = merged.filter(m => m.differential).length;
const withCore = merged.filter(m => m.core).length;
const withUsbc = merged.filter(m => m.usbcApproved).length;
const withImg = merged.filter(m => m.img).length;
const newBalls = merged.filter(m => m.isNew);

console.log(`\n合併結果: ${merged.length} 顆（對上來源 B: ${matched}）`);
console.log(`欄位覆蓋： RG ${withRg}  Diff ${withDiff}  Core ${withCore}  USBC日期 ${withUsbc}  真實球照 ${withImg}`);
console.log(`🔥 新品（近 ${NEW_DAYS} 天核准）: ${newBalls.length} 顆`);
console.log('\n品牌分布:');
Object.entries(brands).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${String(k).padEnd(18)} ${v}`));
console.log('\n=== 最新 15 顆 ===');
merged.slice(0, 15).forEach(m => console.log(
  `  ${m.isNew ? '🔥' : '  '} ${(m.released || '?').padEnd(9)} ${String(m.brand).padEnd(16)} ${String(m.model).padEnd(26)} RG ${m.rg.padEnd(6)} Diff ${m.differential}`
));
console.log('\n→ scraper/bowling_db.json');
