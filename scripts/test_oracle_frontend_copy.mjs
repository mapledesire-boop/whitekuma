/* 測試「前台不顯示館方額度說明詞」與「預設問題」。
   使用者需求（2026-12-31）：館方已提供 AI 額度的說明詞只留後台，前台一律不顯示。
   這裡把規則鎖住，避免日後被改回去。 */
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

/* 抽出 oracleRenderPollRow 的函式本體 */
function grab(name) {
  const re = new RegExp('(?:function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{)');
  const m = re.exec(s);
  if (!m) throw new Error('not found: ' + name);
  let i = m.index + m[0].length - 1;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(m.index, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

/* --- 找出前台 vs 後台的分界 ---
   後台 = 求神問卜管理 modal（oracleAdminModal），前台 = oracleModal。 */
const adminModalIdx = s.indexOf('id="oracleAdminModal"');
const frontModalIdx = s.indexOf('id="oracleModal"');
ok(adminModalIdx > 0, '找到後台管理 modal');
ok(frontModalIdx > 0, '找到前台問卜 modal');

/* 把 HTML 切成「後台區」與「前台區」兩段，用來分辨說明詞的出現位置。 */
const adminSection = s.slice(Math.min(adminModalIdx, frontModalIdx),
  Math.max(adminModalIdx, frontModalIdx));
const frontSection = s.slice(Math.max(adminModalIdx, frontModalIdx));

console.log('\n【1】前台不得出現館方額度說明詞');
const FORBIDDEN = [
  '館方已提供 AI 額度',
  '館方已提供，額度不用跟別人搶',
  '不用跟其他人搶',
  '館方已提供',
];
for (const phrase of FORBIDDEN) {
  ok(!frontSection.includes(phrase),
    '前台區不含「' + phrase + '」（出現於後台的說明詞不應出現在前台）');
}
/* 前台 JS 執行的 renderPollRow 也不得塞入那些字樣 */
const renderFn = grab('oracleRenderPollRow');
for (const phrase of FORBIDDEN) {
  ok(!renderFn.includes(phrase), 'oracleRenderPollRow 不含「' + phrase + '」');
}

console.log('\n【2】館方有額度時，前台整列留空');
ok(renderFn.includes('hasVenueKey'), 'oracleRenderPollRow 有判斷館方是否已提供額度');
ok(/if\s*\(hasVenueKey\)\s*\{[^}]*row\.innerHTML\s*=\s*''/.test(renderFn),
  '館方有額度時 → row.innerHTML = ""（整列空白）');
ok(/if\s*\(hasVenueKey\)\s*\{[^}]*row\.style\.display\s*=\s*'none'/.test(renderFn),
  '館方有額度時 → row.style.display = none（不佔空間）');
/* 順序：館方有額度的判斷必須在 BYOP 已連接之前，避免館方有額度還顯示 BYOP 狀態 */
const idxVenue = renderFn.indexOf('hasVenueKey');
const idxPoll = renderFn.indexOf('oraclePollConnected()');
ok(idxVenue < idxPoll, '館方額度判斷在 BYOP 判斷之前（館方有額度就不顯示任何供應商狀態）');

console.log('\n【3】沒有館方額度時，BYOP 提示仍在（隊友才有辦法自己動手）');
ok(renderFn.includes('oraclePollConnectAsync'), '仍提供 BYOP 連接按鈕');
ok(renderFn.includes('oraclePollConnected'), '仍處理 BYOP 已連接狀態');

console.log('\n【4】後台說明詞要保留');
ok(s.includes('館方 AI 代理'), '後台仍有「館方 AI 代理」說明');

console.log('\n【5】預設問題');
const chipsStart = s.indexOf('const ORACLE_CHIPS = [');
const chipsEnd = s.indexOf('];', chipsStart);
const chips = s.slice(chipsStart, chipsEnd);
ok(chips.includes('我今天的穿什麼顏色比較好？'), '預設問題包含「我今天的穿什麼顏色比較好？」');
ok(!chips.includes('他對我有意思嗎？'), '舊的預設問題「他對我有意思嗎？」已移除');

console.log('\n【6】前台 modal 不得殘留說明詞區塊');
const pollRowIdx = s.indexOf('id="oraclePollRow"');
ok(pollRowIdx > 0, '找到 oraclePollRow 容器');
const rowCtx = s.slice(pollRowIdx - 400, pollRowIdx + 200);
ok(!rowCtx.includes('館方已提供'), 'oraclePollRow 附近沒有寫死「館方已提供」');

console.log(`\n=== 通過 ${pass} 項，失敗 ${fail} 項 ===`);
process.exit(fail > 0 ? 1 : 0);
