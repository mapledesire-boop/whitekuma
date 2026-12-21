/* 把 SUNBRIDGE 自有品牌球款併入保齡球資料庫
 *
 * 來源：scraper/sunbridge_balls.json （sunbridge-group.com 抓的 SUNBRIDGE 自有品牌）
 *
 * 處理步驟：
 *   1. 以品牌+型號去重（避免每日流程重複加入）
 *   2. 補上 releaseTs（讓「我的球庫」排序與「近一個月新球」運作正常）
 *   3. 追加進 bowling_db.json（不覆寫既有美國品牌資料）
 *
 * 用法：node scraper/merge_sunbridge_balls.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };

const balls = read('sunbridge_balls.json', []);
const db = read('bowling_db.json', []);
const imgLocal = read('ball_images_local.json', {});
const OG = read('ball_images.json', {});
/* ⚠️ 使用者手動指定／上傳的球照（不覆蓋機制）
 *
 * 需求：某些球款官網只有預設配色，但使用者手上的是別的色款。
 * 這些圖片是使用者指定的權威版本，每日掃描絕對不能改掉。
 * 這份清單裡的球款：縮圖一律沿用本機檔案，不重新下載、不覆蓋。 */
const IMG_OVERRIDES = read('ball_image_overrides.json', {});
const overriddenKeys = new Set(Object.keys(IMG_OVERRIDES));

console.log(`SUNBRIDGE 球款: ${balls.length} 顆`);
console.log(`既有資料庫: ${db.length} 顆`);

/* ⚠️ 安全閘：來源為空時中止合併，不得讓既有 SUNBRIDGE 球從資料庫消失。
 * （需求：掃描只新增／更新，不要刪除既有的球。） */
if (!balls.length) {
  console.error('⚠️ sunbridge_balls.json 沒有資料 → 中止合併，資料庫裡的 SUNBRIDGE 球不會被刪除');
  process.exit(1);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const MAX_EDGE = 420;
const MIN_BYTES = 1200;

const slugify = s => String(s || '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const keyOf = (brand, model) => norm(brand) + '|' + norm(model);
const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const existing = new Map(db.map(b => [keyOf(b.brand, b.model), b]));

/* 下載 420px webp 縮圖（不縮圖／不重編碼來源原圖 → 只做顯示用縮圖，來源 URL 仍保留） */
async function ensureThumb(key, url) {
  const file = key + '.webp';
  const fp = path.join(IMG_DIR, file);
  fs.mkdirSync(IMG_DIR, { recursive: true });
  /* 使用者指定版本 → 絕不覆蓋 */
  if (overriddenKeys.has(key)) {
    if (fs.existsSync(fp) && fs.statSync(fp).size >= MIN_BYTES) {
      imgLocal[key] = { file, bytes: fs.statSync(fp).size, source: 'user_upload' };
      return file;
    }
    console.log(`  ⚠️ ${key} 有使用者指定圖片但本機檔案遺失 → 保留來源 URL 不覆寫`);
    return '';
  }
  if (fs.existsSync(fp) && fs.statSync(fp).size >= MIN_BYTES) {
    imgLocal[key] = { file, bytes: fs.statSync(fp).size };
    return file;
  }
  if (!url) return '';
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) return '';
    const tmp = path.join(IMG_DIR, '_t_sun_' + file + '.img');
    fs.writeFileSync(tmp, buf);
    await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
      '-vf', `scale='min(${MAX_EDGE},iw)':'min(${MAX_EDGE},ih)':force_original_aspect_ratio=decrease`,
      '-quality', '80', '-compression_level', '6', fp]);
    fs.unlinkSync(tmp);
    const st = fs.statSync(fp);
    if (st.size < MIN_BYTES) { fs.unlinkSync(fp); return ''; }
    imgLocal[key] = { file, bytes: st.size };
    return file;
  } catch {
    return '';
  }
}

const added = [];
const updated = [];
for (const b of balls) {
  const model = String(b.model || '').trim();
  if (!model) continue;
  const k = keyOf(b.brand, model);
  const prior = existing.get(k);
  if (prior) {
    /* 已有這顆 → 欄位有變就更新（規格可能隨官方修正） */
    const changed = [];
    const patch = {
      core: b.core || prior.core,
      coreType: b.coreType || prior.coreType,
      coverstock: b.coverstock || prior.coverstock,
      coverType: b.coverType || prior.coverType,
      rg: b.rg || prior.rg,
      differential: b.differential || prior.differential,
      released: b.released || prior.released,
      hardness: b.hardness ? b.hardness.split(/※/)[0].trim() : prior.hardness,
      color: b.color || prior.color,
      weight: b.weight ? b.weight.split(/※/)[0].trim() : prior.weight,
      condition: b.condition || prior.condition,
      sourceUrl: b.url || prior.sourceUrl,
    };
    for (const [f, v] of Object.entries(patch)) {
      if (v && v !== prior[f]) { prior[f] = v; changed.push(f); }
    }
    if (Object.keys(b.weights || {}).length) {
      const w = {};
      for (const [lb, x] of Object.entries(b.weights)) w[lb] = { rg: x.rg || '', diff: x.rgDiff || '', mbDiff: '' };
      prior.weights = w;
      changed.push('weights');
    }
    if (changed.length) { updated.push({ b, prior, changed }); console.log(`  ↻ 更新: ${b.brand} ${model} (${changed.join(', ')})`); }
    continue;
  }
  existing.set(k, b);

  const fk = frontKey(b.brand, model);
  const thumb = await ensureThumb(fk, b.image);

  /* 分磅數：RG MAX 為代表值，diff 用 RG DIFF */
  const weights = {};
  for (const [lb, w] of Object.entries(b.weights || {})) {
    weights[lb] = { rg: w.rg || '', diff: w.rgDiff || '', mbDiff: '' };
  }

  let releaseTs = null;
  if (b.released) {
    const m = String(b.released).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (m) {
      const d = m[3] ? +m[3] : 15;
      const t = new Date(+m[1], +m[2] - 1, d).getTime();
      if (!isNaN(t)) releaseTs = t;
    }
  }

  const ogEntry = OG[fk] || OG[b.slug] || {};
  added.push({
    slug: slugify(b.brand + '-' + model) || slugify(b.slug) || slugify(model),
    img: thumb ? '/whitekuma/balls/ballimg/' + thumb : (b.image || ogEntry.url || ''),
    brand: b.brand || 'SUNBRIDGE',
    model,
    rg: b.rg || '',
    differential: b.differential || '',
    intDiff: '',
    core: b.core || '',
    coreType: b.coreType || '',
    coverstock: b.coverstock || '',
    coverType: b.coverType || '',
    finish: b.finish ? b.finish.split(/※/)[0].trim() : '',
    massBias: '',
    usbcApproved: '',
    released: b.released || '',
    releaseTs,
    status: null,
    isNew: false,
    /* 日系球款額外資訊（比較頁可選顯示） */
    hardness: b.hardness ? b.hardness.split(/※/)[0].trim() : '',
    color: b.color || '',
    weight: b.weight ? b.weight.split(/※/)[0].trim() : '',
    condition: b.condition || '',
    origin: 'Japan',
    sourceUrl: b.url || '',
    coreImg: b.coreImage || '',
    weights,
  });
  console.log(`  ✓ ${b.brand} ${model} → ${thumb || '(無縮圖)'}`);
}

if (added.length || updated.length) {
  const out = db.concat(added);
  out.sort((x, y) => {
    if (x.isNew !== y.isNew) return x.isNew ? -1 : 1;
    return (y.releaseTs || 0) - (x.releaseTs || 0);
  });
  const outFile = path.join(DIR, 'bowling_db.json');
  const tmp = outFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, outFile);
  fs.writeFileSync(path.join(DIR, 'ball_images_local.json'), JSON.stringify(imgLocal, null, 1), 'utf8');
  console.log(`\n合併後總數: ${out.length} 顆（新增 ${added.length}、更新 ${updated.length}）`);
} else {
  console.log('\n沒有新球款需要加入');
}
console.log('→ scraper/bowling_db.json');
