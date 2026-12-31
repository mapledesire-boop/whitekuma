/* 測試「聖手插旗」的開關規則（使用者需求 2026-12-31 晚間）：
     1) 開關只有管理者能決定 → 成員端沒有自己的開關（不看 localStorage 備援）
     2) 額度用完就自動隱藏，有額度再自動開放
     3) 個人開關仍由管理者在後台控制，且對該成員生效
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

console.log('\n【1】成員端沒有自己的開關');
ok(!s.includes('ORACLE_LOCAL_ENABLED_KEY'), '已移除 localStorage 備援開關');
ok(!s.includes('oracleSetLocalEnabled'), '已移除成員端設定開關的函式');
const enabledFn = grab('oracleEnabledForMe');
ok(!enabledFn.includes('localStorage'), 'oracleEnabledForMe 不讀 localStorage');
ok(!enabledFn.includes('ORACLE_LOCAL_ENABLED_KEY'), 'oracleEnabledForMe 不用備援鍵');

console.log('\n【2】全域開關（管理者決定）仍然生效');
ok(enabledFn.includes('oracleAdminState.globalEnabled === false'), '全域關閉 → 不顯示');

console.log('\n【3】管理者對個別成員的開關仍然生效');
ok(enabledFn.includes('rec.oracleEnabled === false'), '管理者關掉該成員 → 不顯示');
ok(enabledFn.includes("rec.oracleEnabled === false) return false;"), '判斷式正確');

console.log('\n【4】額度用完 → 自動隱藏');
ok(enabledFn.includes('oracleRemaining() <= 0'), '剩餘額度 <= 0 → 不顯示');

console.log('\n【5】額度恢復 → 自動開放');
/* 可見性必須在「每次更新計數器」時重算，否則用完額度後入口不會消失 */
const counterFn = grab('oracleUpdateCounter');
ok(counterFn.includes('applyOracleVisibility()'), 'oracleUpdateCounter 會重算可見性（額度用完自動隱藏）');

console.log('\n【6】跨日自動恢復');
ok(s.includes('oracleWatchDayChange'), '有跨日巡檢函式');
ok(s.includes('oracleLastSeenDay'), '記住上次看到的日期');
ok(/setInterval\(oracleWatchDayChange,\s*\d+\)/.test(s), '有定時執行跨日巡檢');

console.log('\n【7】後台說明與管理開關仍在');
ok(s.includes('只有管理者能決定'), '後台說明寫了「只有管理者能決定」');
ok(s.includes('window.toggleMemberOracle'), '管理者仍可逐個成員開關');
const toggleFn = (s.match(/window\.toggleMemberOracle\s*=\s*async\s+function[\s\S]{0,600}/) || [''])[0];
ok(toggleFn.length > 0, '找到 toggleMemberOracle');
ok(/can\('oracle'\)/.test(toggleFn) && /authState\.isAdmin/.test(toggleFn),
  'toggleMemberOracle 有權限檢查（oracle 權限或總管理員）');

console.log('\n【8】重置節點 = 1/1 與 7/1');
const poolSrc = fs.readFileSync(path.join(__dirname, 'scripts', 'pool_reset_src.mjs'), 'utf8');
ok(poolSrc.includes('POOL_RESET_HALF_YEAR_MONTHS = [1, 7]'), '半年月份 = 1 月與 7 月');
ok(poolSrc.includes('POOL_RESET_HALF_YEAR_DAYS = [1, 1]'), '節點都是當月第 1 天');
ok(!poolSrc.includes('POOL_RESET_HALF_YEAR_MONTHS = [6, 12]'), '不再是 6/30、12/31');
ok(s.includes('每半年（1/1、7/1）'), '後台選項文字已更新');

console.log('\n【9】歸零當天就算當天的每日加場');
ok(poolSrc.includes('export function poolCountAfterReset'), '有 poolCountAfterReset');
ok(/days\s*=\s*Math\.max\(1,\s*diffDays\(resetDate,\s*today\)\s*\+\s*1\)/.test(poolSrc),
  '天數含首尾（歸零當天就算一份）');

console.log(`\n=== 通過 ${pass} 項，失敗 ${fail} 項 ===`);
process.exit(fail > 0 ? 1 : 0);
