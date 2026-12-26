#!/usr/bin/env node
/* 驗證「台北時間」日期處理：
 *   - taipeiToday() 在 UTC 與台北跨日時都回正確的台北日期
 *   - resolveMonthDay() 在跨年邊界不會組出差一年的日期
 *   - addDays() 不受系統時區影響
 *
 * 為什麼要測：
 *   之前 fetch_horoscope.mjs 用 new Date().getFullYear() 組年份，
 *   runner 是 UTC、來源站是台北時區 → 跨年時會組出「2026-01-01」
 *   這種差一年的日期，而且看起來完全正常、測試也抓不到。
 */
import { taipeiToday, taipeiYear, addDays, resolveMonthDay } from './_tz.mjs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra); }
};

console.log('\n[測試 1] taipeiToday：UTC 深夜應回台北的隔天');
/* 2026-12-26 16:30 UTC = 2026-12-27 00:30 台北 */
check('UTC 2026-12-26T16:30 → 2026-12-27',
  taipeiToday(new Date('2026-12-26T16:30:00Z')) === '2026-12-27',
  taipeiToday(new Date('2026-12-26T16:30:00Z')));

check('UTC 2026-12-26T10:00 → 2026-12-26（還沒過午夜）',
  taipeiToday(new Date('2026-12-26T10:00:00Z')) === '2026-12-26',
  taipeiToday(new Date('2026-12-26T10:00:00Z')));

console.log('\n[測試 2] taipeiToday：跨年');
check('UTC 2026-12-31T16:30 → 2027-01-01',
  taipeiToday(new Date('2026-12-31T16:30:00Z')) === '2027-01-01',
  taipeiToday(new Date('2026-12-31T16:30:00Z')));
check('taipeiYear 同理 → 2027',
  taipeiYear(new Date('2026-12-31T16:30:00Z')) === 2027,
  taipeiYear(new Date('2026-12-31T16:30:00Z')));

console.log('\n[測試 3] resolveMonthDay：跨年邊界');
/* 台北 2027-01-01，頁面顯示「12月31日」→ 那是昨天 2026-12-31 */
check('今天 2027-01-01，頁面「12月31日」→ 2026-12-31',
  resolveMonthDay('12月31日', '2027-01-01') === '2026-12-31',
  resolveMonthDay('12月31日', '2027-01-01'));

/* 台北 2026-12-31，頁面顯示「1月1日」→ 那是明天 2027-01-01
   （舊碼會回 2026-01-01 → 整整差一年） */
check('今天 2026-12-31，頁面「1月1日」→ 2027-01-01（不是 2026-01-01）',
  resolveMonthDay('1月1日', '2026-12-31') === '2027-01-01',
  resolveMonthDay('1月1日', '2026-12-31'));

check('今天 2026-06-15，頁面「6月15日」→ 2026-06-15',
  resolveMonthDay('6月15日', '2026-06-15') === '2026-06-15',
  resolveMonthDay('6月15日', '2026-06-15'));

check('非日期文字 → 空字串',
  resolveMonthDay('運勢', '2026-06-15') === '',
  resolveMonthDay('運勢', '2026-06-15'));

check('不合法月份（13月）→ 空字串',
  resolveMonthDay('13月1日', '2026-06-15') === '',
  resolveMonthDay('13月1日', '2026-06-15'));

console.log('\n[測試 4] addDays：不受系統時區影響');
check('2026-12-31 +1 → 2027-01-01',
  addDays('2026-12-31', 1) === '2027-01-01', addDays('2026-12-31', 1));
check('2027-01-01 -1 → 2026-12-31',
  addDays('2027-01-01', -1) === '2026-12-31', addDays('2027-01-01', -1));
check('2028-02-28 +1 → 2028-02-29（閏年）',
  addDays('2028-02-28', 1) === '2028-02-29', addDays('2028-02-28', 1));
check('2027-02-28 +1 → 2027-03-01（非閏年）',
  addDays('2027-02-28', 1) === '2027-03-01', addDays('2027-02-28', 1));

console.log(`\n=== 結果：${pass} 通過 / ${fail} 失敗 ===`);
process.exit(fail ? 1 : 0);
