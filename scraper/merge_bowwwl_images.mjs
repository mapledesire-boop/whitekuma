/* 把 bowwwl.com 的球照結果併入主 ball_images.json
 *
 * 規則：
 *  - 僅採用 URL 含 /public/balls/ 的（排除 bowwwl 的網站 logo 佔位圖）
 *  - 已存在的 key 不覆蓋，**除非**既有來源也是 bowwwl.com
 *    （只有在比對規則修正後才允許改寫 bowwwl 自己的舊結果，
 *      其他來源的官方照仍優先保留）
 *  - 使用者手動指定／上傳的球照（ball_image_overrides.json）由縮圖下載器保護，
 *    不會被覆蓋；但這裡仍會修正它的來源 URL（避免舊的錯配 URL 留著）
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

let added = 0, updated = 0, skipped = 0;

/* tier 越高越可靠；既有結果的 tier 若高於或等於新的就不覆寫。
 * 舊版（未標 tier）的結果視為 0，可被新規則修正。 */
const tierOf = e => Number(e && e.tier) || 0;

for (const f of SOURCES) {
  const src = read(f, {});
  for (const [k, v] of Object.entries(src)) {
    if (!v || !v.url || !/\/public\/balls\//.test(v.url)) { skipped++; continue; }
    if (main[k] && main[k].url) {
      /* 只有 bowwwl 自己的舊結果可以被修正，而且新結果不能比舊的弱 */
      if ((main[k].source || '') === 'bowwwl.com' && tierOf(v) >= tierOf(main[k])) {
        main[k] = {
          url: v.url,
          brand: v.brand || '',
          model: v.model || '',
          source: 'bowwwl.com',
          title: v.title || '',
          tier: tierOf(v),
        };
        updated++;
      } else { skipped++; continue; }
      continue;
    }
    main[k] = {
      url: v.url,
      brand: v.brand || '',
      model: v.model || '',
      source: 'bowwwl.com',
      title: v.title || '',
      tier: tierOf(v),
    };
    added++;
  }
}

fs.writeFileSync(MAIN, JSON.stringify(main, null, 1));
console.log(`bowwwl 併入：新增 ${added}，修正舊 bowwwl 結果 ${updated}，略過 ${skipped}（已存在或佔位圖）`);
console.log(`ball_images.json 總數：${Object.keys(main).length}`);
