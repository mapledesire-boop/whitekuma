/* 測試「額度不该被白白吃掉」（使用者回報 2027-01-02：聖手插旗很常不見）：
     1) 抽到陰筊 → 根本沒問 AI → 不該計次
     2) 問了但沒回應（逾時／連線中斷／回應空）→ 不該計次（退費）
     3) 沒登入／服務端額度用完 → 不計次（既有規則）
     4) 真的問到回應 → 計 1 次
     5) 額度預設值放寬到 10（館方金鑰容量遠遠夠用）
 */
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

/* 抓出某個函式的完整內容（用大括號配對） */
function grab(name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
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

console.log('\n【1】陰筊不計次（沒問 AI 就沒消耗）');
/* askOracle 是 window.askOracle = async function (...) 的形式 → 另抓一次 */
const askSrc = (s.match(/window\.askOracle\s*=\s*async\s+function[\s\S]*?\n        \};/) || [''])[0];
ok(askSrc.length > 0, '找到 askOracle 實作');
ok(/if \(!skipBump && drawnKind !== 'yin'\) \{/.test(askSrc),
  '計次條件排除陰筊（drawnKind !== yin）');
ok(!/if \(!skipBump\) \{[\s\S]{0,200}drawnKind/.test(askSrc),
  '計次不再無條件扣款');

console.log('\n【2】問不到回應 → 退費');
ok(s.includes('function oracleRefundOne'), '有統一的退費函式');
const refundFn = grab('oracleRefundOne');
ok(refundFn.includes('oracleTotalUsed') && refundFn.includes('- 1'),
  '退費 = 用量 -1');
ok(/oracleUsageCacheSet[\s\S]{0,200}oracleUsageWrite/.test(refundFn),
  '退費先更新本機快取再寫 Firebase（寫入失敗也不會白扣）');
ok(refundFn.includes('if (skipBump) return'), '自動重試（skipBump）不退費，避免重複退');

/* 「其他錯誤」分支必須呼叫退費 */
const otherBranch = (askSrc.match(/\} else \{\s*\/\* 問不到回應[\s\S]*?\n                \}/) || [''])[0];
ok(otherBranch.length > 0, '找到「問不到回應」分支');
ok(otherBranch.includes('oracleRefundOne(skipBump)'), '問不到回應 → 退費');

console.log('\n【3】沒登入 / 服務端額度用完 → 不計次（既有規則保留）');
ok(/oracleNeedsLogin[\s\S]{0,400}oracleRefundOne\(skipBump\)/.test(askSrc),
  '沒登入 → 退費');
ok(/oracleDailyLimitReached[\s\S]{0,400}oracleRefundOne\(skipBump\)/.test(askSrc),
  '服務端每日額度用完 → 退費');

console.log('\n【4】真的問到回應 → 照樣計 1 次');
/* 計次寫入必須還在（不能為了修 bug 整段刪掉） */
ok(/oracleUsageWrite\(oracleUid\(\), oracleToday\(\), used\)/.test(askSrc),
  '計次仍會寫入 Firebase');

console.log('\n【5】失敗時不要只說「今日無緣」');
ok(otherBranch.includes('oracleTimeout'), '逾時有專屬訊息');
ok(/不扣額度/.test(otherBranch), '訊息告知這次不扣額度');

console.log('\n【6】額度預設值放寬');
ok(/dailyLimit:\s*10/.test(s), '預設每日上限 = 10');
ok(/\(Number\.isFinite\(n\) && n > 0\) \? n : 10/.test(s), 'fallback 也是 10');
ok(/Number\.isFinite\(dl\) && dl > 0\) \? dl : 10/.test(s),
  '從後台讀設定時 fallback 也是 10');

console.log('\n【7】重複呼叫退費不會把用量扣成負數');
ok(/Math\.max\(0, oracleTotalUsed/.test(refundFn), '退費不會扣成負數');

console.log(`\n=== 通過 ${pass} 項，失敗 ${fail} 項 ===`);
process.exit(fail > 0 ? 1 : 0);
