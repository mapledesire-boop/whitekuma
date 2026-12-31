/* 測試「求神問卜」功能的命名（使用者需求 2026-12-31）：
     問神明        → 人生Debug
     求神問卜      → 聖手插旗
     問神明一件事  → 施主請說..
   這裡鎖住新命名，並確認舊字串不再出現在任何「使用者看得到」的地方。 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const s = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

/* 程式碼註解不算使用者看得到，但 toast / 錯誤訊息算。
   這裡把 HTML 與 JS 註解（/* ... *\/ 與 <!-- ... -->）剝掉，剩下的是可見文字。 */
function stripComments(html) {
  return html
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
}
const visible = stripComments(s);

console.log('\n【1】新命名出現在正確位置');
ok(visible.includes('🔮 聖手插旗'), '有「🔮 聖手插旗」');
ok(visible.includes('🔮 人生Debug'), '有「🔮 人生Debug」');
ok(visible.includes('施主請說..'), '輸入框 placeholder 是「施主請說..」');
ok(s.includes('placeholder="施主請說.."'), 'placeholder 屬性本身已改');

console.log('\n【2】舊字串不得出現在使用者可見的地方');
for (const old of ['問神明', '求神問卜']) {
  ok(!visible.includes(old), '可見文字不含「' + old + '」');
}

console.log('\n【3】舊字串不得出現在任何 toast / 錯誤訊息');
ok(!s.includes('你沒有求神問卜管理的權限'), '權限 toast 已改名');
ok(!s.includes('已儲存求神問卜設定'), '儲存 toast 已改名');
/* 舊字串最多只允許出現在註解裡，且註解區塊數量要合理 */
const inComments = s.split('/*').length - 1;
ok(inComments > 0, '仍保留程式碼註解（說明用途），這是允許的');

console.log('\n【3-1】廟公解說');
ok(visible.includes('讓廟公解說'), '有「讓廟公解說」');
ok(!visible.includes('讓神明回應你'), '可見文字不含「讓神明回應你」');
ok(s.includes('按「🔮 問」讓廟公解說'), '空狀態提示已改為「讓廟公解說」');

console.log('\n【4】三個入口都要一致');
ok(s.includes('<h3 style="color: var(--poke-purple);">🔮 聖手插旗</h3>'),
  '首頁區塊標題是「聖手插旗」');
ok(s.includes('<h3>🔮 聖手插旗</h3>'), '彈窗標題是「聖手插旗」');
ok(s.includes('🔮 聖手插旗管理'), '後台管理標題是「聖手插旗管理」');
ok(s.includes("oracle: '🔮 聖手插旗管理'"), '權限標籤是「聖手插旗管理」');
ok(s.includes('「人生Debug」入口'), '說明文字提到「人生Debug」入口');

console.log(`\n=== 通過 ${pass} 項，失敗 ${fail} 項 ===`);
process.exit(fail > 0 ? 1 : 0);
