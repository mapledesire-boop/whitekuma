/**
 * 測試「求神問卜」的繁體台灣用語轉換
 *
 * 覆蓋：
 *   1. 轉換器存在且可用
 *   2. 簡體字 → 繁體（字形層）
 *   3. 大陸用語 → 台灣用語（詞彙層）
 *   4. 已經是繁體台灣的字，不會被改壞
 *   5. 頁面確實接上轉換器（script 標籤 + 呼叫點）
 *   6. 頁面 UI 文字不含簡體字殘留
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  →  ' + detail : '')); }
}
function eq(actual, expected, name) {
  ok(actual === expected, name, '得到「' + actual + '」預期「' + expected + '」');
}

/* ---------- 載入轉換器 ---------- */
console.log('\n[1] 轉換器載入');
global.window = global;
const zhTwPath = path.join(ROOT, 'scripts/zh_tw.js');
ok(fs.existsSync(zhTwPath), 'scripts/zh_tw.js 存在');
let convert = null;
try {
  /* zh_tw.js 是 IIFE（非 ES module），用 createRequire 載入 */
  const require = (await import('node:module')).createRequire(import.meta.url);
  require(zhTwPath);
  convert = global.zhTW ? global.zhTW.convert : null;
} catch (e) {
  console.log('    載入錯誤：' + e.message);
  convert = null;
}
ok(typeof convert === 'function', 'zhTW.convert 可呼叫');

if (typeof convert === 'function') {
  /* ---------- 字形層：簡體 → 繁體 ---------- */
  console.log('\n[2] 簡體字轉繁體');
  const charCases = [
    ['晒太陽', '曬太陽'],
    ['这個', '這個'],
    ['个', '個'],
    ['么', '麼'],
    ['为', '為'],
    ['时', '時'],
    ['会', '會'],
    ['说', '說'],
    ['头', '頭'],
    ['恶', '惡'],
    ['优', '優'],
  ];
  for (const [src, want] of charCases) {
    eq(convert(src), want, '「' + src + '」→「' + want + '」');
  }

  /* ---------- 詞彙層：大陸用語 → 台灣用語 ---------- */
  console.log('\n[3] 大陸用語轉台灣用語');
  const wordCases = [
    ['软件', '軟體'],
    ['視頻', '影片'],
    ['网络', '網路'],
    ['默認', '預設'],
    ['數據', '資料'],
    ['用戶', '使用者'],
    ['鏈接', '連結'],
    ['內存', '記憶體'],
    ['磁盤', '磁碟'],
    ['程序', '程式'],
    ['点击', '點選'],
    ['優化', '最佳化'],
    ['打印', '列印'],
    ['麻將', '麻雀'],
    ['質量', '品質'],
    ['硬件', '硬體'],
    ['短信', '簡訊'],
  ];
  for (const [src, want] of wordCases) {
    eq(convert(src), want, '「' + src + '」→「' + want + '」');
  }

  /* ---------- 已在繁體台灣：不應被改壞 ---------- */
  console.log('\n[4] 已是繁體台灣用語 → 不變');
  const keepCases = [
    '我今天該去打球嗎？',
    '保齡球俱樂部的幸運球',
    '這場比賽我會贏嗎？',
    '軟體、影片、網路',
    '台灣',
    '神明',
  ];
  for (const src of keepCases) {
    eq(convert(src), src, '保持不變：「' + src + '」');
  }

  /* ---------- 真實 AI 回應樣本 ---------- */
  console.log('\n[5] 真實 AI 回應整句轉換');
  const aiSample = '老頭兒跟你說聲氣：你的身體現在是要緊要緊的！如果今天是休息日，就趁著陽光好好晒太陽，或者去打打麻將消消悶。';
  const aiOut = convert(aiSample);
  ok(!aiOut.includes('晒'), '「晒」已轉為「曬」', aiOut);
  ok(!aiOut.includes('麻��'), '「麻將」已轉為「麻雀」', aiOut);
  ok(aiOut.includes('曬太陽'), '含「曬太陽」', aiOut);
  ok(aiOut.includes('麻雀'), '含「麻雀」', aiOut);
}

/* ---------- 頁面接線 ---------- */
console.log('\n[6] 頁面接線');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok(/<script src="scripts\/zh_tw\.js[^"]*" defer><\/script>/.test(html),
  'index.html 有載入 zh_tw.js（defer）');
ok(/scripts\/zh_tw\.js\?v=\d+/.test(html), 'zh_tw.js 有版本參數（可快取失效）');
ok(html.includes('oracleToTw'), '有 oracleToTw 轉接函式');
ok(/return oracleToTw\(text\.trim\(\)\)/.test(html), 'AI 回應經過 oracleToTw');
ok(/function oracleToTw\(text\)/.test(html), 'oracleToTw 有定義');
ok(/window\.zhTW && window\.zhTW\.convert/.test(html), 'oracleToTw 讀取 window.zhTW（轉換器缺失時有 fallback）');

/* ---------- 頁面 UI 文字：無簡體殘留 ---------- */
console.log('\n[7] 頁面 UI 文字無簡體殘留');
const lines = html.split('\n');
/* 求神問卜相關範圍：HTML 入口 + modal + JS 區塊 */
const oracleRanges = [[3290, 3312], [4520, 4560], [15200, 15600]];
const SIMP = '为个么这们时会说对没来进过还发后里实现关点动国东车马长门问间无业书义习乐买卖学产权获标电别点压质厂区专历义';
let simpHits = [];
for (const [a, b] of oracleRanges) {
  for (let i = a; i <= b && i <= lines.length; i++) {
    const L = lines[i - 1];
    if (!L) continue;
    /* 註解行不算 UI 文字 */
    const code = L.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '');
    const hits = [...code].filter(c => SIMP.includes(c));
    if (hits.length) simpHits.push('第 ' + i + ' 行：' + hits.join(','));
  }
}
ok(simpHits.length === 0, '求神問卜區塊無簡體字', simpHits.join(' / '));

/* ---------- Markdown 轉換（頁面層） ---------- */
console.log('\n[9] Markdown 轉換');
/* 把 oracleMarkdownToHtml 從 index.html 抽出來測（避免測試再依賴 DOM） */
const mdSrc = html.match(/function oracleMarkdownToHtml\(text, opts\) \{[\s\S]*?\n        \}/);
ok(!!mdSrc, 'oracleMarkdownToHtml 存在');
if (mdSrc) {
  const esc = html.match(/function escapeHtml\(str\) \{[\s\S]*?\n        \}/)[0];
  const fn = new Function('escapeHtml', mdSrc[0] + '\n return oracleMarkdownToHtml;')(eval('(' + esc + ')'));
  const cases = [
    ['**有球感**', '<strong>有球感</strong>', '粗體'],
    ['普通文字', '<p>普通文字</p>', '一般文字'],
    ['<script>alert(1)</script>', '&lt;script&gt;', 'XSS 被轉義'],
  ];
  for (const [src, want, name] of cases) {
    const got = fn(src);
    ok(got.includes(want), name + '：' + src, '得到「' + got + '」');
  }
  ok(!fn('**粗體**').includes('**'), '輸出不含原始星號');

  /* 使用者要求：訊息欄位盡量不要顯示程式碼 */
  const codeBlock = fn('前面一段\n\n```js\nconst a = 1;\n```\n\n後面一段');
  ok(!codeBlock.includes('const a = 1'), '程式碼內容不顯示', codeBlock);
  ok(codeBlock.includes('程式碼略'), '程式碼取代為「程式碼略」', codeBlock);
  ok(!codeBlock.includes('<pre'), '不渲染 <pre> 區塊', codeBlock);
  const inline = fn('這是 `npm install` 指令');
  ok(!inline.includes('<code'), '行內程式碼不渲染 <code>', inline);
  ok(inline.includes('npm install'), '行內程式碼文字仍保留', inline);
}

/* ---------- 擲筊效果 ---------- */
console.log('\n[10] 擲筊效果');
ok(/id="oracleJiaobei"/.test(html), '有 oracleJiaobei 容器');
ok(/id="oracleJbLabel"/.test(html), '有 oracleJbLabel 標籤');
ok(/function oracleJiaobeiShow\(\)/.test(html), '有 oracleJiaobeiShow');
ok(/function oracleJiaobeiResult\(kind\)/.test(html), '有 oracleJiaobeiResult');
ok(/function oracleJiaobeiHide\(\)/.test(html), '有 oracleJiaobeiHide');
ok(html.includes("oracleJiaobeiShow();"), '按下問會觸發擲筊動畫');
ok(html.includes("oracleJiaobeiResult('sheng')") || html.includes("oracleJiaobeiResult(drawnKind === 'xiao' ? 'xiao' : 'sheng')"),
  '有回應 → 依抽到的籤種顯示（聖筊／笑筊）');
ok(html.includes("oracleJiaobeiResult('yin')"), '無回應/無法辨識 → 陰筊');
ok(html.includes("xiao: '笑筊・神明鬧著玩"), '有笑筊文案');
ok(/sheng: '聖筊/.test(html), '聖筊文案存在');
ok(/yin: '陰筊/.test(html), '陰筊文案存在');
ok(/unknown: '陰筊/.test(html), '無法辨識也顯示陰筊');
ok(/\.or-jb-cup\{/.test(html), '筊杯 CSS 存在');
ok(/@keyframes orJbFlip/.test(html), '擲筊翻轉動畫存在');

/* ---------- 文案替換 ---------- */
console.log('\n[11] 文案替換');
ok(html.includes('解籤中'), '「請神明中」已改為「解籤中」');
ok(!html.includes('請神明中'), '不再有「請神明中」');
ok(html.includes('免費籤詩 ➔'), '「免費 AI 籤詩」已改為「免費籤詩」');
ok(!html.includes('免費 AI 籤詩'), '不再有「免費 AI 籤詩」');
ok(html.includes('今日無緣，下次再會'), '「訊息傳不過去…」已改為「今日無緣 下次再會」');
ok(!html.includes('訊息傳不過去'), '不再有「訊息傳不過去」');
ok(!html.includes('額度用完會自動換下一位神明上線'), '額度說明文字已移除');
ok(!/每位神明每天.*次/.test(html), '不再顯示「每位神明每天 N 次」');

/* ---------- 神明名稱自訂 ---------- */
console.log('\n[12] 神明名稱自訂');
const personas = (html.match(/const ORACLE_PERSONAS = \[[\s\S]*?\n        \];/) || [''])[0];
const nameRe = /id: '([a-z]+)', name: '([^']+)'/g;
const personaList = [];
let pm;
while ((pm = nameRe.exec(personas))) personaList.push({ id: pm[1], name: pm[2] });
ok(personaList.length === 5, '共有 5 位神明', '得到 ' + personaList.length);
ok(/function oraclePersonaName\(persona\)/.test(html), '有 oraclePersonaName');
ok(/function oraclePersonaPrompt\(persona\)/.test(html), '有 oraclePersonaPrompt（改名後 prompt 也跟著改）');
ok(/function oracleRename\(personaId, newName\)/.test(html), '有 oracleRename');
ok(/function oracleRenameMany\(map\)/.test(html), '有 oracleRenameMany');
ok(/window\.oracleRename = oracleRename/.test(html), 'oracleRename 掛到 window（console 可用）');
ok(/Object\.defineProperty\(window, 'oraclePersonas'/.test(html), 'oraclePersonas 掛到 window（可查目前名稱）');
ok(/deityEl\.textContent = oraclePersonaName\(answerPersona\)/.test(html),
  '顯示名稱用 oraclePersonaName（無 emoji）');
ok(html.includes("'oracleNames'"), 'localStorage key 為 oracleNames');

/* ---------- build 腳本存在且可重跑 ---------- */
console.log('\n[8] 建置腳本');
ok(fs.existsSync(path.join(ROOT, 'scripts/build_zh_tw.mjs')), 'scripts/build_zh_tw.mjs 存在');

console.log('\n通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
if (fail > 0) process.exit(1);
