/* 下載日本品牌球款的縮圖
 *
 * 日本球的圖片來自 ABS 日本站（WordPress uploads），檔名 = 產品 slug。
 * 存到 balls/ballimg/<ballKey>.webp，並寫入 scraper/ball_images_local.json。
 *
 * 用法：node scraper/download_japan_thumbs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const OUT = path.join(DIR, 'ball_images_local.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const MAX_EDGE = 420;
const MIN_BYTES = 1200;

const japan = JSON.parse(fs.readFileSync(path.join(DIR, 'japan_balls.json'), 'utf8'));
let local = {};
try { local = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { }
/* ⚠️ 使用者手動指定／上傳的球照 → 每日掃描絕不覆蓋 */
let IMG_OVERRIDES = {};
try { IMG_OVERRIDES = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_image_overrides.json'), 'utf8')); } catch { }
const overriddenKeys = new Set(Object.keys(IMG_OVERRIDES));
fs.mkdirSync(IMG_DIR, { recursive: true });

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

/* 只下載還沒本機縮圖的日本球 */
const todo = japan.filter(b => b.image && !local[frontKey(b.brand, b.model)]);
console.log(`日本球 ${japan.length} 顆，需下載 ${todo.length} 張`);

let dl = 0, skip = 0, fail = 0;

for (const b of todo) {
  const k = frontKey(b.brand, b.model);
  const file = k + '.webp';
  const fp = path.join(IMG_DIR, file);
  /* 使用者指定版本 → 絕不覆蓋 */
  if (overriddenKeys.has(k)) {
    if (fs.existsSync(fp) && fs.statSync(fp).size >= MIN_BYTES) {
      local[k] = { file, bytes: fs.statSync(fp).size, source: 'user_upload' };
      skip++;
    } else {
      console.log(`  ⚠️ ${b.brand} ${b.model} 有使用者指定圖片但本機檔案遺失 → 不覆寫`);
    }
    continue;
  }
  if (fs.existsSync(fp)) {
    const st = fs.statSync(fp);
    if (st.size >= MIN_BYTES) { local[k] = { file, bytes: st.size }; skip++; continue; }
    fs.unlinkSync(fp);
  }
  try {
    const res = await fetch(b.image, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) { fail++; console.log(`  ✗ ${b.brand} ${b.model} HTTP ${res.status}`); continue; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) { fail++; console.log(`  ✗ ${b.brand} ${b.model} 圖太小`); continue; }
    const tmp = path.join(IMG_DIR, '_t_japan_' + file + '.img');
    fs.writeFileSync(tmp, buf);
    await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
      '-vf', `scale='min(${MAX_EDGE},iw)':'min(${MAX_EDGE},ih)':force_original_aspect_ratio=decrease`,
      '-quality', '80', '-compression_level', '6', fp]);
    fs.unlinkSync(tmp);
    const st = fs.statSync(fp);
    if (st.size < MIN_BYTES) { fs.unlinkSync(fp); fail++; continue; }
    local[k] = { file, bytes: st.size };
    dl++;
    console.log(`  ✓ ${b.brand} ${b.model} (${(st.size / 1024).toFixed(1)} KB)`);
  } catch (e) {
    fail++;
    console.log(`  ✗ ${b.brand} ${b.model} ${e.message.slice(0, 60)}`);
  }
}

fs.writeFileSync(OUT, JSON.stringify(local, null, 1), 'utf8');
console.log(`\n完成：新下載 ${dl}、沿用 ${skip}、失敗 ${fail}`);
console.log(`本機縮圖共 ${Object.keys(local).length} 張`);
