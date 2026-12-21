/* 色款球照下載器
 *
 * 把 bowling_db.json 裡 source='bowwwl' 的色款條目照片下載成 420px webp，
 * 存到 balls/ballimg/<ballKey>.webp，並更新 bowling_db.json 裡的 img 欄位
 * 指向本機縮圖（來源站改版就不會破圖）。
 *
 * 用法：node scraper/download_colourway_thumbs.mjs [起始索引] [數量]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const MAX_EDGE = 420;
const MIN_BYTES = 1200;

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

/* ⚠️ 使用者手動指定／上傳的球照 → 每日掃描絕不覆蓋 */
let IMG_OVERRIDES = {};
try { IMG_OVERRIDES = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_image_overrides.json'), 'utf8')); } catch { }
const overriddenKeys = new Set(Object.keys(IMG_OVERRIDES));

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
fs.mkdirSync(IMG_DIR, { recursive: true });

/* 目標：source='bowwwl' 且 img 是遠端網址的色款條目 */
const targets = db.map((b, i) => ({ i, b }))
  .filter(x => x.b.source === 'bowwwl' && /^https?:\/\//i.test(x.b.img || ''));

const from = Number(process.argv[2] || 0);
const count = Number(process.argv[3] || targets.length);
const slice = targets.slice(from, from + count);
console.log(`色款球照目標 ${targets.length} 筆，本次處理 ${slice.length}（從 ${from} 開始）`);

let dl = 0, skip = 0, fail = 0;
const CONC = 3;
let cursor = 0;

async function waitMs(ms) { return new Promise(r => setTimeout(r, ms)); }

async function processOne(x) {
  const key = frontKey(x.b.brand, x.b.model);
  const file = key + '.webp';
  const outPath = path.join(IMG_DIR, file);
  /* 使用者指定版本 → 絕不覆蓋 */
  if (overriddenKeys.has(key)) {
    if (fs.existsSync(outPath) && fs.statSync(outPath).size >= MIN_BYTES) {
      x.b.img = '/whitekuma/balls/ballimg/' + file;
      skip++;
    } else {
      console.error(`  ⚠️ ${key} 有使用者指定圖片但本機檔案遺失 → 不覆寫`);
    }
    return;
  }
  if (fs.existsSync(outPath) && fs.statSync(outPath).size >= MIN_BYTES) {
    x.b.img = '/whitekuma/balls/ballimg/' + file;
    skip++;
    return;
  }
  try {
    const tmpRaw = '/tmp/col_' + key + '.png';
    const r = await fetch(x.b.img, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(tmpRaw, buf);
    await execFileP('ffmpeg', [
      '-y', '-loglevel', 'error', '-i', tmpRaw,
      '-vf', `scale='min(${MAX_EDGE},iw)':-2`,
      '-c:v', 'libwebp', '-quality', '82', outPath,
    ]);
    fs.unlinkSync(tmpRaw);
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < MIN_BYTES) throw new Error('輸出太小');
    x.b.img = '/whitekuma/balls/ballimg/' + file;
    dl++;
  } catch (e) {
    fail++;
    if (fail <= 5) console.error(`  ✗ ${key}: ${e.message || e}`);
  }
}

async function worker() {
  while (cursor < slice.length) {
    const x = slice[cursor++];
    await processOne(x);
    if ((cursor % 25) === 0) {
      console.log(`  ${cursor}/${slice.length}（下載 ${dl}，沿用 ${skip}，失敗 ${fail}）`);
      writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));
    }
  }
}

await Promise.all(Array.from({ length: CONC }, worker));
writeAtomic(path.join(DIR, 'bowling_db.json'), JSON.stringify(db, null, 2));
console.log(`\n完成：下載 ${dl}、沿用 ${skip}、失敗 ${fail}`);
console.log(`→ ${IMG_DIR}`);
