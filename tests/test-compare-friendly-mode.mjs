/* 測試：保齡球規格比較頁（balls/index.html）
 *
 * 兩件事：
 *   1. 長輩友善模式
 *      - 版型軸線 html[data-layout="friendly"] 有放大字級的規則
 *      - 開關與主站共用同一套：
 *          settings/friendlyModeEnabled（後台開關）
 *          members/<uid>/friendlyMode（跟登入帳號走）
 *      - 頁面最下方有切換卡，切換鈕存在
 *   2. RG / Diff 只保留在「各磅數規格」裡
 *      - 表格不再有獨立的 RG / Diff 欄位
 *      - 分磅數區塊含 RG / Diff / MB 三欄
 *      - 篩選與排序用的是看得到的數字（displayRg / displayDf）
 *      - 沒有分磅數資料的球不能變成一片空白（要有「通用」列）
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

const m = html.match(/<script>([\s\S]*?)<\/script>/);
ok(!!m, 'balls/index.html 有 inline script');
const js = m ? m[1] : '';

console.log('\n【長輩友善模式：版型與視覺】');
ok(html.includes('html[data-layout="friendly"]'), '有 friendly 版型軸線的 CSS');
ok(/html\[data-layout="friendly"\]\s*\{[\s\S]{0,200}font-size:\s*20px/.test(html),
  'friendly 把根字級拉到 20px（rem 只用在字級 → 全頁一起放大）');
ok(html.includes('html[data-layout="friendly"] .btn'), 'friendly 放大按鈕');
ok(html.includes('html[data-layout="friendly"] td'), 'friendly 放大表格內容');
ok(html.includes('html[data-layout="friendly"] .wt-row'), 'friendly 放大分磅數區塊');

console.log('\n【長輩友善模式：開關與綁定跟主站同一套】');
ok(js.includes("'settings/friendlyModeEnabled'"), '讀後台開關 settings/friendlyModeEnabled');
ok(js.includes("'members/'+me+'/'+FRIENDLY_TOGGLE_KEY"), '讀寫個人綁定 members/<uid>/friendlyMode');
ok(js.includes("FRIENDLY_TOGGLE_KEY = 'friendlyMode'"), '綁定欄位名是 friendlyMode（與主站相同）');
ok(js.includes('onFriendlyEnabledSnap') && js.includes('onFriendlyBindingSnap'), '有開關與綁定的處理函式');
ok(/friendlyState\.enabled\s*=\s*val === true/.test(js), '後台開關為 false 時不讓人切進友善模式');
ok(/const effective = friendlyState\.active && friendlyState\.enabled/.test(js),
  '個人綁定 + 後台開關 兩個都成立才真正套用版型');

console.log('\n【長輩友善模式：切換卡】');
ok(html.includes('id="friendlyToggleCard"'), '頁面有切換卡 #friendlyToggleCard');
ok(html.includes('id="friendlyToggleBtn"'), '有切換鈕 #friendlyToggleBtn');
ok(html.includes('onclick="toggleFriendlyMode()"'), '切換鈕呼叫 toggleFriendlyMode()');
ok(js.includes('window.toggleFriendlyMode = async function()'), '有 toggleFriendlyMode 函式');
ok(html.includes('id="friendlyToggleState"') && html.includes('id="friendlyToggleLocked"'),
  '有狀態文字與「尚未開放」說明');

console.log('\n【RG / Diff 只留在各磅數規格】');
const thead = (html.match(/<thead><tr>([\s\S]*?)<\/tr><\/thead>/) || [])[1] || '';
ok(!/\<th>RG<\/th>/.test(thead), '表頭沒有獨立的 RG 欄位');
ok(!/\<th>Diff<\/th>/.test(thead), '表頭沒有獨立的 Diff 欄位');
ok(!html.includes('data-l="RG"'), '沒有用 data-l="RG" 的儲存格');
ok(!html.includes('data-l="Diff"'), '沒有用 data-l="Diff" 的儲存格');
ok(thead.includes('分磅數規格'), '表頭保留「分磅數規格」欄位');

console.log('\n【分磅數區塊的內容】');
ok(js.includes("const rows = [['RG','rg'],['Diff','diff'],['MB','mbDiff']]"),
  '分磅數含 RG / Diff / MB 三欄');
ok(js.includes('wt-row') && js.includes('wt-generic'), '有一般列與「通用」列兩種');
ok(/function weightCell\(x\)/.test(js), 'weightCell 改成吃整顆球（才能帶頂層值）');
ok(js.includes("h += '<div class=\"wt-row wt-generic\">"), '沒有分磅數資料時會補一列「通用」');

console.log('\n【篩選／排序用看得到的數字】');
ok(js.includes('function displayRg(x)') && js.includes('function displayDf(x)'),
  '有 displayRg / displayDf（取看得到的磅數值）');
ok(js.includes('num(displayRg(x))<=rgmax'), 'RG 上限篩選改用 displayRg');
ok(js.includes('num(displayDf(x))<=dfmax'), 'Diff 上限篩選改用 displayDf');
ok(js.includes('num(displayRg(a))-num(displayRg(b))'), 'RG 排序改用 displayRg');
ok(js.includes('num(displayDf(a))-num(displayDf(b))'), 'Diff 排序改用 displayDf');
ok(js.includes("const DISPLAY_WT_ORDER = ['15','16','14','13']"), '顯示值優先取 15 磅（主站預設磅數）');

console.log('\n【並排比較也一致】');
ok(js.includes('weightCell(x)'), '並排比較面板用同一個 weightCell');
ok(!/renderCmp[\s\S]{0,900}data-l="RG"/.test(js), '並排比較沒有另外單獨的 RG 格');

console.log('\n【主站相容性：兩邊的綁定路徑一致】');
const mainHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
ok(mainHtml.includes("FRIENDLY_TOGGLE_KEY = 'friendlyMode'"), '主站也是 friendlyMode 這個欄位名');
ok(mainHtml.includes("settings/friendlyModeEnabled"), '主站也用 settings/friendlyModeEnabled 當後台開關');
ok(mainHtml.includes('members/${authState.user.uid}') || mainHtml.includes("'members/'+authState.user.uid"),
  '主站把個人綁定放在 members/<uid>');

console.log('\n' + (failed ? `❌ ${failed} 項失敗` : '✅ 全部通過'));
process.exit(failed ? 1 : 0);
