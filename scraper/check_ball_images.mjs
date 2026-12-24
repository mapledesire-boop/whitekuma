/* 球圖完整性檢查
 *
 * 問題背景（2026-12-24 實測事故）：
 *   scripts/push_gh.py 把「遠端有、本地 HEAD 沒有」的路徑一律當成刪除送出，
 *   但本 repo 的 5000+ 張 balls/ballimg/*.webp 是在 GitHub Actions runner 上
 *   下載的，本地 clone 永遠沒有 → 誤刪 368 張圖，線上 368 顆球變成破圖。
 *
 * 這個腳本做兩件事：
 *   1. 檢查 bowling_db.json 裡每顆球的 img / coreImg 指向的本機縮圖是否真的存在
 *   2. 檢查圖檔是不是空檔或過小（壞檔）
 *
 * 用法：
 *   node scraper/check_ball_images.mjs          # 報告 + 有問題時 exit 1
 *   node scraper/check_ball_images.mjs --quiet  # 只在有問題時輸出
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const QUIET = process.argv.includes('--quiet');

const readJson = (f, d) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return d; }
};

const db = readJson('bowling_db.json', []);
const balls = Array.isArray(db) ? db : (db.balls || []);
const imgDir = path.join(process.cwd(), 'balls', 'ballimg');

if (!fs.existsSync(imgDir)) {
  console.error('❌ 找不到 balls/ballimg 目錄');
  process.exit(1);
}

const MIN_BYTES = 800;   // 比 download_*_thumbs.mjs 的門檻略寬
const files = new Set(fs.readdirSync(imgDir));

const missing = [];   // DB 指向但檔案不存在
const broken = [];    // 檔案存在但太小/空檔
const seen = new Set();

for (const b of balls) {
  for (const field of ['img', 'coreImg']) {
    const v = b[field];
    if (typeof v !== 'string') continue;
    const list = v.startsWith('[') ? v : [v];
    for (const one of list) {
      if (typeof one !== 'string') continue;
      if (!one.includes('/whitekuma/balls/ballimg/')) continue;
      const rel = 'balls/ballimg/' + one.split('/').pop();
      seen.add(rel);
      if (!files.has(rel.split('/').pop())) {
        missing.push(`${b.brand} | ${b.model} → ${one}`);
        continue;
      }
      const st = fs.statSync(path.join(imgDir, rel.split('/').pop()));
      if (st.size < MIN_BYTES) {
        broken.push(`${b.brand} | ${b.model} → ${rel} (${st.size} bytes)`);
      }
    }
  }
}

// 反向：有檔案但沒有任何球引用���不是錯誤，只是統計）
const orphan = [...files].filter(f => !seen.has('balls/ballimg/' + f));

if (!QUIET || missing.length || broken.length) {
  console.log(`球庫 ${balls.length} 顆、ballimg ${files.size} 檔`);
  console.log(`  缺圖（指向不存在的檔案）: ${missing.length}`);
  console.log(`  壞圖（過小/空檔）      : ${broken.length}`);
  console.log(`  未被引用的孤兒圖        : ${orphan.length}`);
}
for (const m of missing.slice(0, 30)) console.log('  ❌ ' + m);
for (const m of broken.slice(0, 30)) console.log('  ⚠️  ' + m);

if (missing.length || broken.length) {
  console.error(`\n❌ 球圖完整性檢查失敗：缺圖 ${missing.length}、壞圖 ${broken.length}`);
  process.exit(1);
}
if (!QUIET) console.log('✅ 球圖完整性檢查通過');
