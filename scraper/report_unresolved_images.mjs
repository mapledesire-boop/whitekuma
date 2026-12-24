/* 列出尚未解決的錯配球圖（待人工/下次自動修復）
 *
 * 資料來源：scraper/ball_image_unresolved.json
 * （由 fix_ball_image_mismatch.mjs 產生 —— 自動修復找不到可靠替代時記錄）
 *
 * 用法：node scraper/report_unresolved_images.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const UNRESOLVED = path.join(DIR, 'ball_image_unresolved.json');

let data;
try {
  data = JSON.parse(fs.readFileSync(UNRESOLVED, 'utf8'));
} catch {
  console.log('✅ 沒有待解的錯配球圖紀錄');
  process.exit(0);
}

const list = Array.isArray(data) ? data : (data.unresolved || data.items || []);
if (!list.length) {
  console.log('✅ 沒有待解的錯配球圖紀錄');
  process.exit(0);
}

console.log(`⚠️ 待解錯配球圖 ${list.length} 筆（自動修復找不到可靠替代）\n`);
for (const u of list) {
  console.log(`❌ ${u.ball || u.key || '?'}`);
  console.log(`   問題: ${u.reason || ''}`);
  console.log(`   現有: ${u.url || ''}`);
  if (u.tried) console.log(`   已試: ${u.tried}`);
  console.log('');
}
console.log('這些會在下次每日更新時自動重試（來源可能已上線新頁）。');
