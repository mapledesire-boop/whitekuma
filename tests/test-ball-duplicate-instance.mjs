/* 測試：我的球庫「同一型號可加入多顆」機制
 * - key 加 ~N 序號（storm_phaze@15 / storm_phaze@15~2 / storm_phaze@16~3）
 *   ⚠️ 分隔符必須是 Firebase RTDB 合法字元（. # $ [ ] / 都不行）
 * - 每顆可存自己的參數（RG/Diff/MB Diff）與備註
 * - 編輯時保留第幾顆，不會覆蓋別顆
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let failed = 0;
const ok = (cond, msg) => {
  if (cond) console.log('  ✅ ' + msg);
  else { failed++; console.error('  ❌ ' + msg); }
};

function grab(name) {
  const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const idx = mod.indexOf('function ' + name + '(');
  if (idx < 0) throw new Error('nf ' + name);
  let i = mod.indexOf('{', idx), depth = 0, started = false;
  for (let j = i; j < mod.length; j++) {
    const c = mod[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) return mod.slice(idx, j + 1); }
  }
}

const src = [grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'),
  grab('myBallInstanceOf'), grab('myBallNextInstance')].join('\n');
const api = new Function(src + '\nreturn {ballKeyOf,myBallKeyOf,myBallBaseKeyOf,myBallInstanceOf,myBallNextInstance};')();

console.log('\n【key 機制】');
ok(api.myBallKeyOf('Storm', 'Phaze', 15) === 'storm_phaze@15', '第 1 顆：storm_phaze@15');
ok(api.myBallKeyOf('Storm', 'Phaze', 15, 2) === 'storm_phaze@15~2', '第 2 顆：storm_phaze@15~2');
ok(api.myBallKeyOf('Storm', 'Phaze', 16, 3) === 'storm_phaze@16~3', '第 3 顆：storm_phaze@16~3（不同磅數也可）');
ok(api.myBallKeyOf('Storm', 'Phaze', 15) !== api.myBallKeyOf('Storm', 'Phaze', 15, 2), '第 1、2 顆 key 不同');
ok(api.myBallBaseKeyOf('storm_phaze@15~2') === 'storm_phaze@15', 'base key 解析正確');
ok(api.myBallInstanceOf('storm_phaze@15') === 1, '無序號 → 第 1 顆');
ok(api.myBallInstanceOf('storm_phaze@15~2') === 2, '~2 → 第 2 顆');

console.log('\n【Firebase RTDB key 合法性】');
const ILLEGAL = ['.', '#', '$', '[', ']', '/'];
for (const k of ['storm_phaze@15', 'storm_phaze@15~2', 'storm_phaze@16~3']) {
  const bad = ILLEGAL.filter(c => k.includes(c));
  ok(bad.length === 0, 'key「' + k + '」不含 Firebase 非法字元');
}

console.log('\n【下一顆序號計算】');
const existing = {
  'storm_phaze@15': {}, 'storm_phaze@15~2': {}, 'storm_phaze@16': {},
};
ok(api.myBallNextInstance('Storm', 'Phaze', 15, existing) === 3, '同型號同磅數已有 2 顆 → 下一顆是第 3 顆');
ok(api.myBallNextInstance('Storm', 'Phaze', 14, existing) === 1, '不同磅數沒有 → 第 1 顆');
ok(api.myBallNextInstance('Hammer', 'Flame', 15, existing) === 1, '不同型號 → 第 1 顆');
ok(api.myBallNextInstance('Storm', 'Phaze', 15, {}) === 1, '空資料 → 第 1 顆');

console.log('\n【UI：加入 / 編輯 支援自訂參數與備註】');
ok(html.includes('id="ballAddRgInput"') && html.includes('id="ballAddDiffInput"') && html.includes('id="ballAddMbDiffInput"'),
  '加入彈窗有 RG / Diff / MB Diff 自訂欄位');
ok(html.includes('id="ballEditRgInput"') && html.includes('id="ballEditDiffInput"') && html.includes('id="ballEditMbDiffInput"'),
  '編輯彈窗有 RG / Diff / MB Diff 自訂欄位');
ok(html.includes('id="ballAddNoteInput"') && html.includes('id="ballEditNoteInput"'), '加入／編輯都有備註欄位');
ok(html.includes('rgIn || spec.rg'), '加入時自訂參數優先於官方規格');
ok(html.includes('rgIn || rg'), '編輯時自訂參數優先於官方規格');
ok(html.includes('note: ntIn'), '備註會寫進資料');

console.log('\n【UI：重複加入提示與列表】');
ok(html.includes('你已經有') && html.includes('顆「'), '加入時提示已擁有幾顆');
ok(html.includes("' 顆</span>'"), '列表顯示「第 N 顆」徽章');
ok(html.includes('＋ 再加入'), '搜尋結果已擁有時按鈕變成「＋ 再加入」');

console.log('\n【編輯不會覆蓋別顆】');
ok(html.includes('const inst = myBallInstanceOf(d.oldKey);'), '編輯時讀取原本的第幾顆');
ok(html.includes('if (newKey !== d.oldKey && (state.myBowlingBalls || {})[newKey])'), '目標 key 已被占用時另取新序號');

console.log('\n' + (failed ? `❌ ${failed} 項失敗` : '✅ 全部通過'));
process.exit(failed ? 1 : 0);
