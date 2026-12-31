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
  nextYearlyDate, nextNodeDate,
  needsPoolReset, applyPoolReset, manualPoolReset, applyPoolDailyUpdate,
  poolCountAfterReset, normalizeResetNodes, dueResetNodes, nodeIsDue, nextResetDate,
  POOL_RESET_HISTORY_LIMIT, POOL_RESET_DEFAULT_DATE, POOL_RESET_REPEATS,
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
eq(nextHalfYearDate('2026-07-01'), '2027-01-01', '7/1 → 隔年 1/1');
eq(nextHalfYearDate('2027-01-01'), '2027-07-01', '1/1 → 同年 7/1');
eq(nextHalfYearDate('2026-01-01'), '2026-07-01', '2026 年 1/1 → 2026 年 7/1');
eq(nextHalfYearDate('2027-01-15'), '2027-07-01', '1/15 → 同年 7/1');
eq(nextHalfYearDate('2027-07-15'), '2028-01-01', '7/15 → 隔年 1/1');
eq(nextHalfYearDate('不合法'), POOL_RESET_DEFAULT_DATE, '不合法日期 → 預設值（空字串 = 不設定）');
eq(nextHalfYearFromToday('2026-12-31'), '2027-01-01', '從今天找下一個半年節點');
eq(nextHalfYearFromToday('2026-07-01'), '2027-01-01', '7/1 → 隔年 1/1');

console.log('\n【3】日期差');
eq(diffDays('2026-12-31', '2027-01-01'), 1, '跨年差 1 天');
eq(diffDays('2026-12-30', '2026-12-31'), 1, '差 1 天');
eq(diffDays('2026-12-31', '2026-12-31'), 0, '同一天差 0 天');
eq(diffDays('2027-02-28', '2027-03-01'), 1, '閏年 2/28 → 3/1');

console.log('\n【4】是否到期需要歸零');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year' }] }), '2026-12-31') === true,
  '今天 == 重置日 → 需要歸零');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year' }] }), '2027-01-05') === true,
  '今天 > 重置日 → 需要歸零');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year' }] }), '2026-12-30') === false,
  '今天 < 重置日 → 不需要');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year' }] }), '2026-12-31') === true,
  '尚未重置過 → 需要');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year' }], lastResetDate: '2026-12-31' }), '2026-12-31') === true,
  '節點到期就算有 lastResetDate 也仍要重置（改由節點的 done 旗標控制）');
ok(needsPoolReset(mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year', done: true }] }), '2026-12-31') === false,
  '已標記 done 的節點 → 不重複歸零');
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
eq(poolCountAfterReset(d5, '2026-12-31', '2027-01-01'), 6,
  '歸零後到 1/1 → 含首尾共 2 天 × 3 = 6');

console.log('\n【6】自動歸零');
{
  const src = mkData({ resetDate: '2026-12-31', dailyIncrement: 3 });
  const r = applyPoolReset(src, '2026-12-31', '2026-12-31T21:00:00');
  ok(r.changed === true, '有觸發歸零');
  eq(r.data.pools[0].count, 3, '第一個池歸零後 = 3（當天就算）');
  eq(r.data.pools[1].count, 3, '第二個池歸零後 = 3');
  eq(r.data.lastResetDate, '2026-12-31', '記錄上次重置日');
  eq(r.data.resetDate, '2027-01-01', '重置日自動推到下一個半年節點');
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
  const src = mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'half-year', done: true }] });
  const r = applyPoolReset(src, '2026-12-31', 'x');
  ok(r.changed === false, '已重置過（done）→ 不重複歸零');
}

console.log('\n【7】手動歸零');
{
  const src = mkData({ resetDate: '2027-07-01', dailyIncrement: 3 });
  const r = manualPoolReset(src, '2026-12-31', '2026-12-31T21:00:00', 'manual');
  ok(r.changed === true, '手動歸零有觸發');
  eq(r.data.pools[0].count, 3, '手動歸零後 = 3（當天就算）');
  eq(r.data.pools[1].count, 3, '所有池都歸零');
  eq(r.data.resetDate, '2027-07-01', '未到期的重置日不變');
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
  eq(r.data.resetDate, '2027-01-01', '已到期的重置日 → 推到下一個半年節點');
  ok(needsPoolReset(r.data, '2026-12-31') === false,
    '手動歸零後不會被自動歸零再觸發（同一天）');
  /* 節點推進到 2027-01-01 → 那天是真正的重置日（使用者需求：1/1 當日歸零），
     隔天（1/2）才不該再觸發。 */
  ok(needsPoolReset(r.data, '2027-01-01') === true,
    '半年度節點當天（2027-01-01）確實會觸發歸零');
  ok(needsPoolReset(r.data, '2027-01-02') === true,
    '節點一旦到期就持續視為需重置（推進前都算），由 resetDate 判斷當日歸零');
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
  eq(r.data.resetDate, '2027-01-01', '重置日已推進');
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

console.log('\n【12】後台 UI 元素存在（多節點）');
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(html.includes('id="poolResetNodeList"'), '有重置節點列表容器');
  ok(html.includes('id="poolResetNewDate"'), '有新增節點的日期輸入框');
  ok(html.includes('id="poolResetNewRepeat"'), '有新增節點的重複模式選單');
  ok(html.includes('id="poolResetLastText"'), '有下次重置摘要顯示');
  ok(html.includes('id="poolResetHistoryText"'), '有重置紀錄顯示');
  ok(html.includes('window.savePoolResetNodes'), '有儲存重置節點的函式');
  ok(html.includes('window.addPoolResetNode'), '有新增節點的函式');
  ok(html.includes('window.removePoolResetNode'), '有刪除節點的函式');
  ok(html.includes('window.togglePoolResetNode'), '有啟用／停用節點的函式');
  ok(html.includes('window.changePoolResetNodeDate'), '有修改節點日期的函式');
  ok(html.includes('window.changePoolResetNodeRepeat'), '有修改節點重複模式的函式');
  ok(html.includes('window.manualResetPoolsNow'), '有立即歸零的函式');
  ok(html.includes('renderPoolResetFields'), '有重置欄位渲染函式');
  ok(html.includes('normalizeResetNodes'), 'index.html 用規則模組的節點正規化');
  ok(html.includes('poolResetDraftNodes'), '有草稿狀態（新增／刪除不直接寫雲端）');
}

console.log('\n【13】多節點（可新增）');
{
  /* 正規化 */
  const nodes = normalizeResetNodes({ resetNodes: [
    { date: '2027-06-30', repeat: 'half-year', enabled: true },
    { date: '2026-12-31', repeat: 'yearly', enabled: true },
  ] });
  eq(nodes.length, 2, '兩個節點都在');
  eq(nodes[0].date, '2026-12-31', '依日期排序');
  eq(nodes[1].date, '2027-06-30', '依日期排序');

  /* 舊資料相容：單一 resetDate → 一個節點 */
  const legacy = normalizeResetNodes({ resetDate: '2026-12-31' });
  eq(legacy.length, 1, '舊版單一 resetDate 會被讀成一個節點');
  eq(legacy[0].date, '2026-12-31', '舊資料日期保留');
  eq(legacy[0].repeat, 'half-year', '舊資料預設半年制');

  /* 非法日期被濾掉 */
  const bad = normalizeResetNodes({ resetNodes: [
    { date: '2026-02-31' }, { date: '亂寫' }, { date: '2027-01-01' },
  ] });
  eq(bad.length, 1, '非法日期被濾掉');
  eq(bad[0].date, '2027-01-01', '留下的那個');

  /* 同日期重複 → 只留一個 */
  const dup = normalizeResetNodes({ resetNodes: [
    { date: '2027-01-01' }, { date: '2027-01-01' },
  ] });
  eq(dup.length, 1, '同日期重複只留一個');

  /* 停用的節點不觸發 */
  ok(needsPoolReset({ pools: [], resetNodes: [{ date: '2026-01-01', enabled: false }] }, '2026-12-31') === false,
    '停用的節點不會觸發歸零');
  ok(nodeIsDue({ date: '2026-01-01', enabled: false }, '2026-12-31') === false, '停用的節點不算到期');
  ok(nodeIsDue({ date: '2026-01-01', done: true }, '2026-12-31') === false, 'done 的節點不算到期');
  ok(nodeIsDue({ date: '2026-12-31' }, '2026-12-31') === true, '到期當天算到期');
}

console.log('\n【14】重複模式');
{
  eq(nextYearlyDate('2027-03-15'), '2028-03-15', 'yearly → 隔年同月同日');
  eq(nextYearlyDate('2028-02-29'), '2029-02-28', '閏日 → 沒有 2/29 的年份退回 2/28');
  eq(nextNodeDate({ date: '2026-12-31', repeat: 'half-year' }), '2027-01-01', 'half-year 推進');
  eq(nextNodeDate({ date: '2027-01-01', repeat: 'half-year' }), '2027-07-01', 'half-year 推進');
  eq(nextNodeDate({ date: '2027-03-15', repeat: 'yearly' }), '2028-03-15', 'yearly 推進');
  eq(nextNodeDate({ date: '2027-03-15', repeat: 'once' }), '2027-03-15', 'once 不變');
}

console.log('\n【15】多節點同時到期');
{
  const src = mkData({
    lastUpdatedDate: '2026-12-30',
    dailyIncrement: 3,
    resetNodes: [
      { date: '2026-07-01', repeat: 'half-year' },
      { date: '2027-01-01', repeat: 'half-year' },
    ],
  });
  /* 讓兩個節點同時到期 */
  const r = applyPoolReset(src, '2027-01-01', 'x');
  ok(r.changed === true, '多節點到期 → 有歸零');
  eq(r.data.pools[0].count, 3, '以最後一個到期節點為起點（當天就算）');
  eq(r.data.lastResetDate, '2027-01-01', '記錄最後一個到期節點');
  /* 兩個節點同時推進：7/1 → 隔年 1/1、1/1 → 同年 7/1（互不重複） */
  eq(r.data.resetNodes.length, 2, '兩個節點各自推進（未撞日）');
  eq(r.data.resetNodes[0].date, '2027-01-01', '7/1 推進到隔年 1/1');
  eq(r.data.resetNodes[1].date, '2027-07-01', '1/1 推進到同年 7/1');
}

console.log('\n【15b】推進後撞到其他節點 → 合併');
{
  /* 只有 7/1 到期 → 推進到隔年 1/1，但清單裡本來就有 1/1 → 應該合併 */
  const src = mkData({
    lastUpdatedDate: '2026-06-30',
    dailyIncrement: 3,
    resetNodes: [
      { date: '2026-07-01', repeat: 'half-year' },
      { date: '2027-01-01', repeat: 'half-year' },
    ],
  });
  const r = applyPoolReset(src, '2026-07-01', 'x');
  ok(r.changed === true, '有觸發歸零');
  eq(r.data.resetNodes.length, 1, '撞日的節點已合併成一個');
  eq(r.data.resetNodes[0].date, '2027-01-01', '合併後保留 1/1');
}

console.log('\n【16】once 模式只執行一次');
{
  const src = mkData({ resetNodes: [{ date: '2026-12-31', repeat: 'once' }] });
  const r = applyPoolReset(src, '2026-12-31', 'x');
  ok(r.changed === true, 'once 節點觸發');
  eq(r.data.resetNodes[0].done, true, 'once 執行後標記 done');
  const r2 = applyPoolReset(r.data, '2027-01-01', 'x');
  ok(r2.changed === false, 'once 節點不會再觸發');
}

console.log('\n【17】多節點的「下次重置日」');
{
  const d = { resetNodes: [
    { date: '2026-12-31', repeat: 'half-year' },
    { date: '2027-06-30', repeat: 'half-year' },
    { date: '2028-03-15', repeat: 'yearly' },
  ] };
  eq(nextResetDate(d, '2026-01-01'), '2026-12-31', '取最早的未來節點');
  eq(nextResetDate(d, '2027-01-01'), '2027-06-30', '過了一個再取下一個');
  eq(nextResetDate({ resetNodes: [] }, '2026-01-01'), '', '沒有節點 → 空字串');
}

console.log(`\n${fail === 0 ? '✅' : '❌'} 通過 ${pass} 項，失敗 ${fail} 項\n`);
process.exit(fail === 0 ? 0 : 1);
