/* 下載核心圖縮圖
 *
 * 來源兩種：
 *   - 美國球：bowwwl 的核心 3D 渲染圖（URL 存在 bowling_db.json 的 coreImg）
 *   - 日本球：ABS 日本站的 core_*.png
 *
 * 存到 balls/ballimg/core_<key>.webp（420px），並寫入 scraper/ball_core_local.json
 *
 * 用法：node scraper/download_core_thumbs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const OUT = path.join(DIR, 'ball_core_local.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const MAX_EDGE = 420;
const MIN_BYTES = 800;

const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
let local = {};
try { local = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { }
fs.mkdirSync(IMG_DIR, { recursive: true });

const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

const todo = db.filter(b => b.coreImg && !local[frontKey(b.brand, b.model)]);
console.log(`有核心圖的球 ${db.filter(b => b.coreImg).length} 顆，需下載 ${todo.length} 張`);

let dl = 0, skip = 0, fail = 0;

for (const b of todo) {
  const k = frontKey(b.brand, b.model);
  const file = 'core_' + k + '.webp';
  const fp = path.join(IMG_DIR, file);
  if (fs.existsSync(fp)) {
    const st = fs.statSync(fp);
    if (st.size >= MIN_BYTES) { local[k] = { file, bytes: st.size }; skip++; continue; }
    fs.unlinkSync(fp);
  }
  try {
    const res = await fetch(b.coreImg, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) { fail++; continue; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500) { fail++; continue; }
    const tmp = path.join(IMG_DIR, '_t_core_' + file + '.img');
    fs.writeFileSync(tmp, buf);
    await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
      '-vf', `scale='min(${MAX_EDGE},iw)':'min(${MAX_EDGE},ih)':force_original_aspect_ratio=decrease`,
      '-quality', '82', '-compression_level', '6', fp]);
    fs.unlinkSync(tmp);
    const st = fs.statSync(fp);
    if (st.size < MIN_BYTES) { fs.unlinkSync(fp); fail++; continue; }
    local[k] = { file, bytes: st.size };
    dl++;
  } catch (e) {
    fail++;
  }
  if ((dl + skip + fail) % 100 === 0) {
    fs.writeFileSync(OUT, JSON.stringify(local, null, 1), 'utf8');
    console.log(`  進度 ${dl + skip + fail}/${todo.length}`);
  }
}

fs.writeFileSync(OUT, JSON.stringify(local, null, 1), 'utf8');
const bytes = Object.values(local).reduce((a, v) => a + (v.bytes || 0), 0);
console.log(`\n完成：新下載 ${dl}、沿用 ${skip}、失敗 ${fail}`);
console.log(`核心圖共 ${Object.keys(local).length} 張，總大小 ${(bytes / 1024 / 1024).toFixed(2)} MB`);
