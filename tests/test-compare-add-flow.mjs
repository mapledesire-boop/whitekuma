/* 測試：保齡球規格比較頁（balls/index.html）的「加入我的球庫」
 * 必須跟主站「我的球庫」一致：
 *   - 加入時跳出視窗，選磅數 + 球路（單手／雙手／飛碟）
 *   - key 帶磅數：<ballKey>@<weight>
 *   - 寫入欄位含 weight / hand / rg / df / mbDiff
 *   - 已擁有判定要認得 @磅數 的 key
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'balls/index.html'), 'utf8');

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log('  ✅ ' + msg);
  else { failed++; console.error('  ❌ ' + msg); }
};

/* 取出 <script> 內容（此頁只有一段 inline script） */
const m = html.match(/<script>([\s\S]*?)<\/script>/);
ok(!!m, 'balls/index.html 有 inline script');
const js = m ? m[1] : '';

console.log('\n【視窗與 UI】');
ok(html.includes('id="addModal"'), '有加入彈窗 #addModal');
ok(html.includes('id="addWeightBox"'), '有磅數選擇區 #addWeightBox');
ok(html.includes('id="addHandBox"'), '有球路選擇區 #addHandBox');
ok(html.includes('data-hand="one"') && html.includes('data-hand="two"') && html.includes('data-hand="fly"'),
  '球路選項包含單手／雙手／飛碟');
ok(js.includes('請先選磅數與球路'), '未選齊時按鈕提示「請先選磅數與球路」');
ok(js.includes("classList.add('open')"), '加入時會開啟彈窗');

console.log('\n【資料格式與主站一致】');
ok(/function myBallKeyOf\(brand, model, weight, instance\)\{[\s\S]{0,260}@/.test(js), 'myBallKeyOf 會把磅數接在 key 後面（@weight）');
ok(js.includes("base + '~' + n"), 'myBallKeyOf 支援同型號多顆（~N 序號，Firebase 合法字元）');
ok(js.includes('function myBallNextInstance('), '有 myBallNextInstance（計算下一顆序號）');
ok(js.includes("weight:d.weight") && js.includes("hand:d.hand"), '寫入時帶 weight 與 hand');
ok(js.includes('rg:rgIn||spec.rg') && js.includes('df:dfIn||spec.diff') && js.includes('mbDiff:mbIn||spec.mbDiff'),
  '寫入時帶該磅數的 rg / df / mbDiff（可自訂覆寫）');
ok(js.includes('instance:instance') && js.includes('note:ntIn'), '寫入時帶 instance 與 note');
ok(js.includes('function ownedWeightKeys('), '有 ownedWeightKeys（認得 @磅數 的 key）');
ok(js.includes("ownedWeightKeys(ballKeyOf(x.b,x.m)).length===0"), '「只看我的球」改用 ownedWeightKeys 判斷');
ok(js.includes("ownedWeightKeys(k).length") || js.includes('ownedWeightKeys(bkey)'), '表格「移除」會處理所有磅數的 key');

console.log('\n【主站相容性】');
const mainHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const mainKey = mainHtml.match(/function myBallKeyOf\(brand, model, weight, instance\)/);
ok(!!mainKey, '主站 index.html 的 myBallKeyOf 也是 @weight 格式（兩邊 key 一致）');
ok(mainHtml.includes('function myBallNextInstance(') && mainHtml.includes("base + '~' + n"),
  '主站也支援同型號多顆（~N 序號）');
ok(mainHtml.includes('id="ballAddRgInput"') && mainHtml.includes('id="ballEditRgInput"'),
  '主站加入／編輯都有自訂參數欄位');
ok(mainHtml.includes('id="ballAddNoteInput"') && mainHtml.includes('id="ballEditNoteInput"'),
  '主站加入／編輯都有備註欄位');

console.log('\n' + (failed ? `❌ ${failed} 項失敗` : '✅ 全部通過'));
process.exit(failed ? 1 : 0);
