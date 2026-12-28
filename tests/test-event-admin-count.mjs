#!/usr/bin/env node
/* 驗證「活動開放管理 → 已開放的活動」顯示的人數是否正確。
 *
 * 使用者的回報：「活動開放管理理念 下面已開放活動的人數 好像會不含一開始預選的人 導致人數錯誤」
 *
 * 這支測試用「真實的 RTDB 資料形狀」跑過一遍計算，確認：
 *   1. 人數 = 基本隊員（預選）＋ 額外報名者（同名去重）
 *   2. 基本隊員若自己也按了報名，不會被重複計算
 *   3. 空字串／只有 children 沒按報名的節點不計入
 */
import { buildModule } from './_event_count_harness.mjs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra); }
};

/* 抽出 baseNamesOf / regListOf / playersForEvent */
const modSrc = buildModule(['baseNamesOf', 'regListOf', 'playersForEvent']);
const mod = await import('data:text/javascript;base64,' +
  Buffer.from(modSrc).toString('base64'));

const { baseNamesOf, regListOf, playersForEvent } = mod;

/* 模擬 index.html 的環境 */
function makeState(openEvents, registrations) {
  const eventState = { open: openEvents };
  const regState = { events: registrations };
  /* regListOf 與 playersForEvent 都會去抓全域的 eventState / regState，
       所以要把它們掛到 globalThis。 */
  globalThis.eventState = eventState;
  globalThis.regState = regState;
  return { eventState, regState };
}

/* ── 測試 1：預選的人要算進去 ─────────────────────────────── */
console.log('\n[測試 1] 預選（基本隊員）要計入人數');
{
  const key = '2027-01-06T14:00';
  makeState({
    [key]: { baseMembers: { '團團': true } }
  }, {
    [key]: {
      u1: { name: '花', createdAt: 1 },
      u2: { name: '老朱', createdAt: 2, children: 1 },
      u3: { name: '圓圓', createdAt: 3 }
    }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  const baseSet = new Set(base.map(n => String(n).trim()));
  const extra = regs.filter(r => !baseSet.has(String((r.name || '').trim())));
  const total = base.length + extra.length;

  check('基本隊員 = 1 人（團團）', base.length === 1, JSON.stringify(base));
  check('額外報名 = 3 人', extra.length === 3, JSON.stringify(extra.map(r => r.name)));
  check('總人數 = 4（1 預選 + 3 報名）', total === 4, String(total));
  check('playersForEvent 也要 = 4', playersForEvent(key).length === 4,
    String(playersForEvent(key).length));
}

console.log('\n[測試 2] 預選的人也自己報名 → 不重複算');
{
  const key = '2027-01-09T13:00';
  makeState({
    [key]: { baseMembers: { '團團': true, '破鳳': true, '阿卡': true } }
  }, {
    [key]: {
      u1: { name: '團團', createdAt: 1 },   /* 預選又自己報名 */
      u2: { name: '花', createdAt: 2 }
    }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  const baseSet = new Set(base.map(n => String(n).trim()));
  const extra = regs.filter(r => !baseSet.has(String((r.name || '').trim())));
  check('基本 3 人 + 額外 1 人 = 4', base.length + extra.length === 4,
    `base=${base.length} extra=${extra.length}`);
  check('團團只算一次', playersForEvent(key).filter(n => n === '團團').length === 1);
}

console.log('\n[測試 3] 空名稱／只有 children 不計入');
{
  const key = '2027-01-13T14:00';
  makeState({
    [key]: { baseMembers: { 'Peter': true, '團團': true } }
  }, {
    [key]: {
      u1: { name: '   ', createdAt: 1 },        /* 空白名稱 */
      u2: { children: 2, createdAt: 2 },        /* 只選兒童人數、沒按報名 */
      u3: { name: '花', createdAt: 3 }
    }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  check('regListOf 只回 1 個有效報名', regs.length === 1, JSON.stringify(regs));
  const baseSet = new Set(base.map(n => String(n).trim()));
  const extra = regs.filter(r => !baseSet.has(String((r.name || '').trim())));
  check('總人數 = 2 預選 + 1 報名 = 3', base.length + extra.length === 3,
    `base=${base.length} extra=${extra.length}`);
}

console.log('\n[測試 4] baseMembers 是陣列的舊資料也要能用');
{
  const key = '2027-01-16T13:00';
  makeState({
    [key]: { baseMembers: ['團團', '破鳳'] }
  }, {
    [key]: { u1: { name: '花', createdAt: 1 } }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  check('陣列格式 → 2 人', base.length === 2, JSON.stringify(base));
  check('總人數 = 3', playersForEvent(key).length === 3, String(playersForEvent(key).length));
}

console.log('\n[測試 5] 沒有基本隊員時只算報名');
{
  const key = '2027-01-20T13:00';
  makeState({ [key]: {} }, {
    [key]: { u1: { name: '花', createdAt: 1 }, u2: { name: '圓圓', createdAt: 2 } }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  check('基本 0 人', base.length === 0);
  check('總人數 = 2', playersForEvent(key).length === 2, String(playersForEvent(key).length));
}

console.log('\n[測試 6] 只有預選、沒人報名的場次（使用者回報的情境）');
{
  const key = '2027-02-01T14:00';
  /* openEvents 有這一場（3 個預選），registrations 完全沒有這個 key */
  makeState({
    [key]: { baseMembers: { '團團': true, '破鳳': true, '阿卡': true } }
  }, {});
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  check('基本隊員 3 人', base.length === 3, JSON.stringify(base));
  check('報名紀錄 0 人', regs.length === 0);
  check('人數還是 3（不能因為沒人報名就變成 0）', playersForEvent(key).length === 3,
    String(playersForEvent(key).length));
}

console.log('\n[測試 7] 預選的人自己也報名 → 去重後不重複計數');
{
  const key = '2027-02-03T14:00';
  makeState({
    [key]: { baseMembers: { '團團': true } }
  }, {
    [key]: { u1: { name: '團團', createdAt: 1 }, u2: { name: '花', createdAt: 2 } }
  });
  const ev = eventState.open[key];
  const base = baseNamesOf(ev);
  const regs = regListOf(key);
  const baseSet = new Set(base.map(n => String(n).trim()));
  const extra = regs.filter(r => !baseSet.has(String((r.name || '').trim())));
  check('基本 1 + 額外 1 = 2', base.length + extra.length === 2,
    `base=${base.length} extra=${extra.length}`);
  check('總人數 = 2（團團只算一次）', playersForEvent(key).length === 2,
    String(playersForEvent(key).length));
}

console.log(`\n=== 結果：${pass} 通過 / ${fail} 失敗 ===`);
process.exit(fail ? 1 : 0);
