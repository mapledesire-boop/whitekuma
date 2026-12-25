/* 把日本品牌球款併入保齡球資料庫
 *
 * 來源：scraper/japan_balls.json （ABS 日本站抓的日本品牌球款）
 *
 * 處理步驟：
 *   1. 清理型號：去掉全形括號補述、版本號尾巴（例：Accu Drive Ⅶ → Accu Drive Ⅶ 保留）
 *   2. 去重：同一品牌 + 相同規格（RG/Diff/Core）視為同款不同配色 → 保留規格最完整者
 *   3. 補上 releaseTs（讓「我的球庫」排序與「近一個月新球」運作正常）
 *   4. 追加進 bowling_db.json（不覆蓋既有美國品牌資料）
 *
 * 用法：node scraper/merge_japan_balls.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { frontKeyOf } from './ball_key.mjs';
import { canonicalBrand } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };

const japan = read('japan_balls.json', []);
const db = read('bowling_db.json', []);
const imgLocal = read('ball_images_local.json', {});

console.log(`日本來源: ${japan.length} 顆`);
console.log(`既有資料庫: ${db.length} 顆`);

/* ⚠️ 安全閘：日本來源為空時直接中止，不得讓任何日本球從資料庫消失。
 * （需求：掃描只新增／更新，不要刪除既有的球。）
 * 舊版會把「本次來源抓到的日本球」當成全集，
 * 來源失敗時資料庫裡的日本球會被清空——這就是日本球消失的原因。 */
if (!japan.length) {
  console.error('⚠️ japan_balls.json 沒有資料 → 中止合併，資料庫裡的日本球不會被刪除');
  process.exit(1);
}

const slugify = s => String(s || '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/* 日本官方頁的「カバータイプ」原文 → 我們的材質類型
 * 例："パールリアクティブResin" → Pearl、"ポリエステル" → Polyester */
function mapCoverType(raw) {
  const t = String(raw || '');
  if (!t) return '';
  if (/hybrid|ハイブリッド/i.test(t)) return 'Hybrid';
  if (/pearl|パール/i.test(t)) return 'Pearl';
  if (/urethane|ウレタン/i.test(t)) return 'Urethane';
  if (/polyester|ポリエステル/i.test(t)) return 'Polyester';
  if (/polymer|ポリマー/i.test(t)) return 'Polymer';
  if (/rubber|ラバー/i.test(t)) return 'Rubber';
  if (/particle|パーティクル/i.test(t)) return 'Solid';
  if (/solid|ソリッド/i.test(t)) return 'Solid';
  return '';
}

/* 正規化比對鍵（品牌+型號） */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/* 保留羅馬數字與全形數字（Ⅹ / Ⅸ / Ⅲ）的正規化，用於區分世代 */
const normGen = s => String(s || '').toLowerCase()
  .replace(/[Ⅰ-ⅿ]/g, c => 'r' + (c.codePointAt(0) - 0x2160))
  .replace(/[^a-z0-9]+/g, '');
const keyOf = (brand, model) => norm(brand) + '|' + norm(model);

/* 已有鍵（避免重複加入） */
const existing = new Set(db.map(b => keyOf(b.brand, b.model)));
/* 既有條目的索引：讓日本來源能更新既有條目（例如補上分磅數規格） */
const dbIndex = new Map();
for (const b of db) {
  const k = keyOf(b.brand, b.model);
  if (!dbIndex.has(k)) dbIndex.set(k, b);
}

/* 1) 型號清理 */
const cleanModel = m => {
  let s = String(m || '').trim();
  /* 去掉全形括號內的補述（例：PureRise NANODESU 74D EIGHT PEARL → 保留） */
  s = s.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  s = s.replace(/\s+/g, ' ');
  return s;
};

/* 2) 規格指紋：同品牌同規格視為同款不同配色
 *    但只有「型號主幹相同、只差顏色/材質字」才算同款變體；
 *    不同世代（例如 Accu Rise Ⅹ vs IX、GRASP Ⅲ vs GRASP）要分開保留。 */
const modelStem = s => normGen(s)
  .replace(/(pearl|solid|hybrid|black|blue|red|green|gold|purple|pink|silver|white|yellow|orange|various|colors|color)/g, '');
const specFp = b => {
  const stem = modelStem(b.model);
  /* 型號主幹相同 → 視為同款變體，用主幹分組 */
  if (stem) return norm(b.brand) + '#stem#' + stem;
  return [norm(b.brand), b.rg, b.differential, norm(b.core)].join('~');
};

/* 3) 依規格指紋去重，保留規格最完整的一筆 */
const byFp = new Map();
for (const b of japan) {
  const fp = specFp(b);
  const prev = byFp.get(fp);
  if (!prev) { byFp.set(fp, b); continue; }
  /* 保留：型號較短（較不像配色變體）、有 RG、圖片較多 */
  const score = x => (x.rg ? 100 : 0) + (x.differential ? 50 : 0) + (x.intDiff ? 25 : 0)
    + (x.image ? 10 : 0) - x.model.length;
  if (score(b) > score(prev)) byFp.set(fp, b);
}
let deduped = [...byFp.values()];
console.log(`規格去重後: ${deduped.length} 顆（移除 ${japan.length - deduped.length} 顆同款變體）`);

/* 4) 追加 */
const added = [];
let updated = 0;
for (const b of deduped) {
  const model = cleanModel(b.model);
  if (!model) continue;
  const k = keyOf(b.brand, model);
  if (existing.has(k)) {
    /* 已在資料庫裡 → 只補日本官方獨有的欄位（不覆蓋美國來源的資料） */
    const cur = dbIndex.get(k);
    if (cur) {
      let changed = false;
      /* 分磅數規格：日本官方頁有完整的 RG / ▲RG / InterDiff 表 */
      if (b.weights && Object.keys(b.weights).length
        && !(cur.weights && Object.keys(cur.weights).length)) {
        cur.weights = b.weights; changed = true;
      }
      /* 日本官方是權威（ReRack 的欄位語意不同），直接覆蓋 */
      if (b.differential) { cur.differential = b.differential; changed = true; }
      if (b.intDiff) { cur.intDiff = b.intDiff; changed = true; }
      /* 材質類型：官方頁的「カバータイプ」欄 */
      const ct = mapCoverType(b.coverTypeRaw || '') || mapCoverType(b.coverstock || '');
      if (ct && !cur.coverType) { cur.coverType = ct; changed = true; }
      /* 核心對稱性：官方頁的 InterDiff 欄（「対象コア（0.000）」= 對稱核心） */
      if (b.coreType && !cur.coreType) { cur.coreType = b.coreType; changed = true; }
      if (!cur.hardness && b.hardness) { cur.hardness = b.hardness; changed = true; }
      if (!cur.color && b.color) { cur.color = b.color; changed = true; }
      if (!cur.condition && b.condition) { cur.condition = b.condition; changed = true; }
      if (changed) updated++;
    }
    continue;
  }
  existing.add(k);

  /* 圖片優先用本機縮圖（420px webp），沒有才用原始 URL */
  const fk = frontKeyOf(b.brand, model);
  const localImg = imgLocal[fk] && imgLocal[fk].file
    ? '/whitekuma/balls/ballimg/' + imgLocal[fk].file
    : '';

  /* releaseTs */
  let releaseTs = null;
  if (b.released) {
    const m = String(b.released).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (m) {
      const d = m[3] ? +m[3] : 15;
      const t = new Date(+m[1], +m[2] - 1, d).getTime();
      if (!isNaN(t)) releaseTs = t;
    }
  }

  added.push({
    slug: slugify(b.brand + '-' + model) || slugify(model),
    img: localImg || b.image || '',
    brand: canonicalBrand(b.brand),
    model,
    rg: b.rg || '',
    differential: b.differential || '',
    intDiff: b.intDiff || '',
    /* 分磅數規格（ABS 官方頁的 RG / ▲RG / InterDiff 表） */
    weights: b.weights || {},
    core: b.core || '',
    coreType: b.coreType || (/asym/i.test(b.core || '') ? 'Asymmetric'
      : /sym/i.test(b.core || '') ? 'Symmetric' : ''),
    coverstock: b.coverstock || '',
    /* 材質類型：優先用官方頁的「カバータイプ」欄（原文），
       沒有才從 coverstock 字串推估 */
    coverType: mapCoverType(b.coverTypeRaw || '') || mapCoverType(b.coverstock || ''),
    finish: b.finish || '',
    massBias: '',
    usbcApproved: '',
    released: b.released || '',
    releaseTs,
    status: null,
    isNew: false,
    /* 日本球額外資訊（比較頁可選顯示） */
    hardness: b.hardness || '',
    color: b.color || '',
    weight: b.weight || '',
    condition: b.condition || '',
    origin: 'Japan',
    sourceUrl: b.page || '',
  });
}

console.log(`新增 ${added.length} 顆日本品牌球款，更新既有 ${updated} 顆`);
{
  const out = added.length ? db.concat(added) : db;
  /* 排序：新品優先 → 上市日期新到舊 */
  out.sort((x, y) => {
    if (x.isNew !== y.isNew) return x.isNew ? -1 : 1;
    return (y.releaseTs || 0) - (x.releaseTs || 0);
  });
  /* 原子寫入（避免中斷留下半截 JSON） */
{
  const outFile = path.join(DIR, 'bowling_db.json');
  const tmp = outFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, outFile);
}
  const brands = {};
  for (const m of out) brands[m.brand] = (brands[m.brand] || 0) + 1;
  console.log(`\n合併後總數: ${out.length} 顆`);
  console.log('日本品牌分布:');
  for (const [k, v] of Object.entries(brands).filter(([k]) => added.some(a => a.brand === k) || updated))
    console.log(`  ${String(k).padEnd(16)} ${v}`);
  console.log('\n=== 新增日本球款（前 25）===');
  added.slice(0, 25).forEach(m => console.log(
    `  ${String(m.brand).padEnd(12)} ${String(m.model).padEnd(34)} RG ${m.rg.padEnd(6)} Diff ${m.differential.padEnd(6)} ${m.coverstock.slice(0, 30)}`
  ));
}
console.log('\n→ scraper/bowling_db.json');
