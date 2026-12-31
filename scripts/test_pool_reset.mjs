/* 測試「場次池每日結算 + 半年制重置」規則（不依賴瀏覽器、不呼叫網路）
 *
 * 規則來源：scripts/pool_reset_src.mjs（前端與排程共用同一份）
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/* 直接 import 規則模組（它本身就是合法 ESM） */
const mod = await import(path.join(ROOT, 'scripts/pool_reset_src.mjs'));
const {
  isValidResetDate, nextHalfYearDate, nextHalfYearFromToday, diffDays,
  needsPoolReset, applyPoolReset, manualPoolReset, applyPoolDailyUpdate,
  poolCountAfterReset, POOL_RESET_HISTORY_LIMIT, POOL_RESET_DEFAULT_DATE,
} = mod;

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}
function eq(a, b, msg) { ok(a === b, msg + ' (got: ' + JSON.stringify(a) + ') '); }
function near(a, b, msg) { ok(Math.abs(a - b) < 1e-9, msg + ' (got: ' + a + ') '); }

const mkData = (over = {}) => ({
  lastUpdatedDate: '2026-12-30',
  dailyIncrement: 3,
  pools: [
    { id: 'pool_1', name: '場次池 A', count: 100 },
    { id: 'pool_2', name: '場次池 B', count: 50 },
  ],
  ...over,
});

console.log('\n【1】日期格式檢查');
ok(isValidResetDate('2027-06-30') === true, '合法日期通過');
ok(isValidResetDate('2026-02-31') === false, '不存在的日期被擋（2/31）');
ok(isValidResetDate('2026-13-01') === false, '月份超界被擋（13 月）');
ok(isValidResetDate('2026-00-10') === false, '月份 0 被擋');
ok(isValidResetDate('2026-1-1') === false, '格式不完整被擋（缺前導零）');
ok(isValidResetDate('') === false, '空字串被擋');
ok(isValidResetDate(undefined) === false, 'undefined 被擋');
ok(isValidResetDate(null) === false, 'null 被擋');

console.log('\n【2】半年節點推算');
eq(nextHalfYearDate('2026-12-31'), '2027-06-30', '12/31 → 隔年 6/30');
eq(nextHalfYearDate('2027-06-30'), '2027-12-31', '6/30 → 同年 12/31');
eq(nextHalfYearDate('2026-06-30'), '2026-12-31', '2026 年 6/30 → 2026 年 12/31');
eq(nextHalfYearDate('2027-01-15'), '2027-06-30', '1/15 → 同年 6/30');
eq(nextHalfYearDate('2027-07-15'), '2027-12-31', '7/15 → 同年 12/31');
eq(nextHalfYearDate('不合法'), POOL_RESET_DEFAULT_DATE, '不合法日期 → 預設值（空字串 = 不設定）');
eq(nextHalfYearFromToday('2026-12-31'), '2027-06-30', '從今天找下一個半年節點');
eq(nextHalfYearFromToday('2026-07-01'), '2026-12-31', '7/1 → 同年 12/31');

console.log('\n【3】日期差');
eq(diffDays('2026-12-31', '2027-01-01'), 1, '跨年差 1 天');
eq(diffDays('2026-12-30', '2026-12-31'), 1, '差 1 天');
eq(diffDays('2026-12-31', '2026-12-31'), 0, '同一天差 0 天');
eq(diffDays('2027-02-28', '2027-03-01'), 1, '閏年 2/28 → 3/1');

console.log('\n【4】是否到期需要歸零');
ok(needsPoolReset(mkData({ resetDate: '2026-12-31' }), '2026-12-31') === true,
  '今天 == 重置日 → 需要歸零');
ok(needsPoolReset(mkData({ resetDate: '2026-12-31' }), '2027-01-05') === true,
  '今天 > 重置日 → 需要歸零');
ok(needsPoolReset(mkData({ resetDate: '2026-12-31' }), '2026-12-30') === false,
  '今天 < 重置日 → 不需要');
ok(needsPoolReset(mkData({ resetDate: '2026-12-31' }), '2026-12-31') === true,
  '尚未重置過 → 需要');
ok(needsPoolReset(mkData({ resetDate: '2026-12-31', lastResetDate: '2026-12-31' }), '2026-12-31') === false,
  '已經針對這個重置日重置過 → 不重複歸零');
ok(needsPoolReset(mkData({}), '2026-12-31') === false,
  '沒設定重置日 → 永不歸零（舊資料不會被意外清空）');
ok(needsPoolReset(mkData({ resetDate: '' }), '2027-01-01') === false,
  '重置日為空字串 → 永不歸零');
ok(needsPoolReset(mkData({ resetDate: '亂寫' }), '2027-01-01') === false,
  '重置日不合法 → 永不歸零');
ok(needsPoolReset(null, '2026-12-31') === false, '資料為 null → 安全');
ok(needsPoolReset({ pools: null }, '2026-12-31') === false, 'pools 不存在 → 安全');

console.log('\n【5】歸零後的數量（使用者需求：歸零當天就要算）');
const d5 = mkData({ resetDate: '2026-12-31', dailyIncrement: 3 });
eq(poolCountAfterReset(d5, '2026-12-31', '2026-12-31'), 3,
  '歸零當天 → 1 天份 × 3 = 3');
eq(poolCountAfterReset(d5, '2026-12-31', '2027-01-02'), 9,
  '歸零後第 3 天 → 3 天份 × 3 = 9');
eq(poolCountAfterReset(d5, '2026-12-31', '2027-06-30'), 546,
  '歸零後到 6/30 → 含首尾共 182 天 × 3 = 546');

console.log('\n【6】自動歸零');
{
  const src = mkData({ resetDate: '2026-12-31', dailyIncrement: 3 });
  const r = applyPoolReset(src, '2026-12-31', '2026-12-31T21:00:00');
  ok(r.changed === true, '有觸發歸零');
  eq(r.data.pools[0].count, 3, '第一個池歸零後 = 3（當天就算）');
  eq(r.data.pools[1].count, 3, '第二個池歸零後 = 3');
  eq(r.data.lastResetDate, '2026-12-31', '記錄上次重置日');
  eq(r.data.resetDate, '2027-06-30', '重置日自動推到下一個半年節點');
  eq(r.data.lastUpdatedDate, '2026-12-31', 'lastUpdatedDate = 今天（避免重複計算）');
  ok(Array.isArray(r.data.resetHistory) && r.data.resetHistory.length === 1, '留下 1 筆重置紀錄');
  eq(r.data.resetHistory[0].reason, 'auto', '紀錄原因 = auto');
  eq(src.pools[0].count, 100, '原資料物件沒有被就地修改（方便測試與避免副作用）');
}
{
  const src = mkData({ resetDate: '2026-12-31' });
  const r = applyPoolReset(src, '2026-12-30', 'x');
  ok(r.changed === false, '未到期 → 不歸零');
  eq(r.data.pools[0].count, 100, '未到期 → 數量不變');
}
{
  const src = mkData({ resetDate: '2026-12-31', lastResetDate: '2026-12-31' });
  const r = applyPoolReset(src, '2026-12-31', 'x');
  ok(r.changed === false, '已重置過 → 不重複歸零');
}

console.log('\n【7】手動歸零');
{
  const src = mkData({ resetDate: '2027-06-30', dailyIncrement: 3 });
  const r = manualPoolReset(src, '2026-12-31', '2026-12-31T21:00:00', 'manual');
  ok(r.changed === true, '手動歸零有觸發');
  eq(r.data.pools[0].count, 3, '手動歸零後 = 3（當天就算）');
  eq(r.data.pools[1].count, 3, '所有池都歸零');
  eq(r.data.resetDate, '2027-06-30', '未到期的重置日不變');
  eq(r.data.lastResetDate, '2026-12-31', '記錄手動重置日');
  eq(r.data.resetHistory.length, 1, '留下 1 筆紀錄');
  eq(r.data.resetHistory[0].reason, 'manual', '紀錄原因 = manual');
}
{
  /* 重要：手動歸零後，若當下的 resetDate 已經到期，
     必須標記成「已重置過」，否則下次載入頁面會又歸零一次。 */
  const src = mkData({ resetDate: '2026-12-31', dailyIncrement: 3 });
  const r = manualPoolReset(src, '2026-12-31', 'x', 'manual');
  eq(r.data.lastResetDate, '2026-12-31', '已到期的重置日 → lastResetDate 標記為該日期');
  eq(r.data.resetDate, '2027-06-30', '已到期的重置日 → 推到下一個半年節點');
  ok(needsPoolReset(r.data, '2026-12-31') === false,
    '手動歸零後不會被自動歸零再觸發（同一天）');
  ok(needsPoolReset(r.data, '2027-01-01') === false,
    '手動歸零後隔天也不會重複觸發');
}

console.log('\n【8】每日結算（跨日增加）');
{
  const src = mkData({ lastUpdatedDate: '2026-12-30', dailyIncrement: 3 });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  ok(r.changed === true, '跨日 → 有變更');
  eq(r.data.pools[0].count, 103, '跨 1 天 → 100 + 3');
  eq(r.data.pools[1].count, 53, '跨 1 天 → 50 + 3');
  eq(r.data.lastUpdatedDate, '2026-12-31', '更新結算日');
  eq(r.reset, false, '沒有觸發重置');
}
{
  const src = mkData({ lastUpdatedDate: '2026-12-28', dailyIncrement: 3 });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  eq(r.data.pools[0].count, 109, '跨 3 天 → 100 + 9');
}
{
  const src = mkData({ lastUpdatedDate: '2026-12-31', dailyIncrement: 3 });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  ok(r.changed === false, '同一天 → 沒有變更（不重複寫 Firebase）');
}
{
  const src = mkData({ lastUpdatedDate: '', dailyIncrement: 3 });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  ok(r.changed === true, '沒有結算日 → 補上今天');
  eq(r.data.pools[0].count, 100, '沒有結算日時不補加（避免舊資料暴增）');
}
{
  const src = mkData({ lastUpdatedDate: '2026-12-30', dailyIncrement: 0 });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  eq(r.data.pools[0].count, 100, 'dailyIncrement = 0 → 不增加');
}

console.log('\n【9】重置 + 每日結算的優先順序');
{
  /* 同時到期又跨日 → 先歸零，歸零的結果已經包含「從重置日累積到今天」，
     不應該再疊一次每日增加。 */
  const src = mkData({
    lastUpdatedDate: '2026-12-01',
    dailyIncrement: 3,
    resetDate: '2026-12-31',
  });
  const r = applyPoolDailyUpdate(src, '2026-12-31', 'x');
  ok(r.reset === true, '有觸發重置');
  eq(r.data.pools[0].count, 3, '歸零結果 = 3（沒有再疊 30 天的每日增加）');
  eq(r.data.resetDate, '2027-06-30', '重置日已推進');
}

console.log('\n【10】重置歷史上限');
{
  let data = mkData({ resetDate: '2026-12-31' });
  for (let i = 0; i < POOL_RESET_HISTORY_LIMIT + 5; i++) {
    const r = manualPoolReset({ ...data, resetDate: '' }, '2026-12-31', 'x', 'manual');
    data = r.data;
  }
  eq(data.resetHistory.length, POOL_RESET_HISTORY_LIMIT,
    '重置紀錄不超過上限（' + POOL_RESET_HISTORY_LIMIT + ' 筆）');
}

console.log('\n【11】前端與排程共用同一份規則');
{
  const src = fs.readFileSync(path.join(ROOT, 'scripts/pool_reset_src.mjs'), 'utf8');
  const built = fs.readFileSync(path.join(ROOT, 'scripts/pool_reset.js'), 'utf8');
  ok(built.includes('export function applyPoolDailyUpdate'), '瀏覽器版有 applyPoolDailyUpdate');
  const job = fs.readFileSync(path.join(ROOT, 'scripts/pool_reset_job.mjs'), 'utf8');
  ok(job.includes("from './pool_reset_src.mjs'"), '排程腳本 import 同一份規則');
  ok(job.includes('applyPoolDailyUpdate'), '排程腳本用同一個結算入口');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(html.includes('from "./scripts/pool_reset.js'), 'index.html import 瀏覽器版規則');
  ok(html.includes('applyPoolDailyUpdate'), 'index.html 用同一個結算入口');
  ok(!html.includes('function checkAndApplyDailyAutoIncrement(data) {\n            if (!data || !data.pools) return data;\n            if (data.dailyIncrement === undefined)'),
    '舊的「自己刻一份跨日邏輯」已被移除（避免兩份規則漂移）');

  /* 前端 import 的必須是 build 產生的版本，而不是直接吃 .mjs */
  ok(built.startsWith('/* 自動產生'), 'pool_reset.js 是 build 產生的檔案');
  ok(src.includes('poolCountAfterReset'), '規則模組有歸零數量計算');
}

console.log('\n【12】後台 UI 元素存在');
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(html.includes('id="poolResetDateInput"'), '有重置日期輸入框');
  ok(html.includes('id="poolResetLastText"'), '有上次重置日顯示');
  ok(html.includes('id="poolResetHistoryText"'), '有重置紀錄顯示');
  ok(html.includes('window.savePoolResetDate'), '有儲存重置日期的函式');
  ok(html.includes('window.manualResetPoolsNow'), '有立即歸零的函式');
  ok(html.includes('window.resetPoolResetDateDefault'), '有恢復預設半年節點的函式');
  ok(html.includes('renderPoolResetFields'), '有重置欄位渲染函式');
}

console.log(`\n${fail === 0 ? '✅' : '❌'} 通過 ${pass} 項，失敗 ${fail} 項\n`);
process.exit(fail === 0 ? 0 : 1);
