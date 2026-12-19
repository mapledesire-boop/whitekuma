/* 把 bowwwl.com 的球照結果併入主 ball_images.json
 *
 * 規則：
 *  - 僅採用 URL 含 /public/balls/ 的（排除 bowwwl 的網站 logo 佔位圖）
 *  - 已存在的 key 不覆蓋（優先保留官方/原爬蟲來源）
 *  - 輸出 key 使用前端 ballKeyOf() 規則
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, p), 'utf8')); } catch { return d; } };

const MAIN = path.join(DIR, 'ball_images.json');
const main = read('ball_images.json', {});

const SOURCES = [
  'ball_images_bowwwl.json',
  'ball_images_bowwwl_rest.json',
  'ball_images_bowwwl_aggressive.json',
];

let added = 0, skipped = 0;
for (const f of SOURCES) {
  const src = read(f, {});
  for (const [k, v] of Object.entries(src)) {
    if (!v || !v.url || !/\/public\/balls\//.test(v.url)) { skipped++; continue; }
    if (main[k] && main[k].url) { skipped++; continue; }
    main[k] = {
      url: v.url,
      brand: v.brand || '',
      model: v.model || '',
      source: 'bowwwl.com',
      title: v.title || '',
    };
    added++;
  }
}

fs.writeFileSync(MAIN, JSON.stringify(main, null, 1));
console.log(`bowwwl 併入：新增 ${added}，略過 ${skipped}（已存在或佔位圖）`);
console.log(`ball_images.json 總數：${Object.keys(main).length}`);
