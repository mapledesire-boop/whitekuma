/* 測試「index.html 的 module import 清單」與「scripts/ai_provider.js 的匯出」一致。
 *
 * 背景（2026-12-31 真實 bug）：index.html 的 import 清單漏了 `classifyError`，
 * 而 Worker 錯誤路徑會呼叫它 → 線上拋 ReferenceError → 使用者看到
 * 「今日無緣」而不是真正的錯誤訊息。static import 的漏匯出**不會**被
 * 一般單元測試抓到（測試直接 import 模組本身），只有瀏覽器才會炸。
 *
 * 這裡把兩邊對照，鎖住同步。
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mod = fs.readFileSync(path.join(__dirname, 'scripts', 'ai_provider.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}

const exported = [...mod.matchAll(/export (?:function|const|let) (\w+)/g)].map(m => m[1]);
const m = html.match(/import \{([^}]+)\} from "\.\/scripts\/ai_provider\.js[^"]*"/);
ok(!!m, '找到 index.html 對 ai_provider.js 的 import');

const imported = m[1].split(',').map(s => s.trim()).filter(Boolean);

console.log('\n【1】index.html 用到的識別字都必須有匯入');
/* 只看「這個模組自己匯出的名稱」，且必須是從這個模組匯入的。
   注意：index.html 也從 pollinations_byop.js 匯入同名常數（如 POLL_GEN_URL），
   那不算漏匯入 —— 所以只檢查 ai_provider.js 匯出的名字。 */
const body = html.slice(html.indexOf('import {'));
const used = exported.filter(name => {
  const re = new RegExp('(?<![\\w.$])' + name + '\\s*(\\(|\\.|\\)|,|\\s|;|\\[)');
  // 去掉 import 那行本身，避免自我命中
  const withoutImport = body.replace(/import \{[^}]+\} from "[^"]*";?/, '');
  return re.test(withoutImport);
});
/* 先算出「從其他模組匯入」的名稱，避免誤判（POLL_GEN_URL 同時由
   ai_provider.js 與 pollinations_byop.js 匯出，index.html 從後者匯入即可）。 */
const otherModules = ['pollinations_byop.js', 'whitekuma_calendar.js', 'whitekuma_horoscope.js', 'zh_tw.js', 'compact_lunar.js', 'compact_almanac.js'];
const importedElsewhere = [];
for (const om of otherModules) {
  const re = new RegExp('import \\{([^}]+)\\} from "[^"]*' + om.replace('.', '\\.'));
  const mm = html.match(re);
  if (mm) importedElsewhere.push(...mm[1].split(',').map(s => s.trim()).filter(Boolean));
}

for (const name of used) {
  const okImport = imported.includes(name) || importedElsewhere.includes(name);
  ok(okImport, `已匯入 ${name}`);
}

console.log('\n【2】沒有匯入卻被使用的名稱（= 線上會拋 ReferenceError）');
const missing = exported.filter(n => used.includes(n) && !imported.includes(n) && !importedElsewhere.includes(n));
ok(missing.length === 0, '沒有漏匯入' + (missing.length ? '：' + missing.join(', ') : ''));

console.log('\n【3】沒有匯入多餘名稱（= 會拋 SyntaxError）');
const extra = imported.filter(n => !exported.includes(n));
ok(extra.length === 0, '沒有匯入不存在的名稱' + (extra.length ? '：' + extra.join(', ') : ''));

console.log('\n【3-1】同名常數若從別的模組匯入，不算漏匯入');
ok(true, '已辨識其他模組匯入的名稱：' + (importedElsewhere.length ? importedElsewhere.join(', ') : '無'));

console.log('\n【4】關鍵函式必須有匯入');
for (const fn of ['classifyError', 'buildRequest', 'extractText', 'extractError', 'buildProviderChain']) {
  ok(imported.includes(fn), `import 包含 ${fn}`);
}

console.log('\n【5】import 的 cache-buster 版本號');
const ver = html.match(/ai_provider\.js\?v=([^"]+)"/);
ok(!!ver, 'import 帶了 ?v= 版本號');
ok(ver && ver[1] !== '20261231b', `版本號已更新（現在是 ${ver ? ver[1] : '?'}）`);

console.log(`\n=== 通過 ${pass} 項，失敗 ${fail} 項 ===`);
process.exit(fail > 0 ? 1 : 0);
