/*!
 * test_calendar_regstatus.mjs — 活動日曆的「已報名」狀態
 *
 * 使用者的需求：「活動日曆 新增 已報名的狀態，
 *   用意是區分 可報名 為未報名顯示，如果已報名 會顯示已報名」
 *
 * 日曆是獨立 ES module，拿不到主程式的 authState / regState，
 * 所以由主程式把「我在哪幾場已報名」發布到 window.whitekumaMyRegStatus。
 * 這支測試驗證：
 *   1. 有發布且 joined → 該場顯示「已報名」，不再是「可報名」
 *   2. 沒發布 → 維持原本的「可報名」（舊行為不受影響）
 *   3. 管理員預選（byAdmin）→ 顯示「已報名（管理員預選）」
 *   4. 已報名優先於「待開始」（報名截止了但我已報名 → 仍是已報名）
 *   5. 已結束的場次 → 維持「已結束」（不被已報名蓋掉）
 *   6. 明細列：已報名的活動可點擊，且按鈕寫「取消報名」
 *   7. 長輩友善版型 → 圓點顏色不同，且圖例有「已報名」
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const ROOT = new URL('..', import.meta.url).pathname;
const calSrc = readFileSync(ROOT + 'scripts/whitekuma_calendar.js', 'utf8');
const lunarSrc = readFileSync(ROOT + 'scripts/compact_lunar.js', 'utf8');
const almanacSrc = readFileSync(ROOT + 'scripts/compact_almanac.js', 'utf8');

/* ── 假的 DOM ─────────────────────────────────────────────── */
const els = {};
function makeEl(id) {
  return {
    id, style: {}, innerHTML: '', textContent: '', value: '',
    disabled: false,
    setAttribute() { },
    getAttribute() { return null; }
  };
}
const document = {
  readyState: 'complete',
  documentElement: {
    _attrs: {},
    getAttribute(k) { return this._attrs[k] === undefined ? null : this._attrs[k]; },
    setAttribute(k, v) { this._attrs[k] = String(v); }
  },
  getElementById(id) {
    if (!els[id]) els[id] = makeEl(id);
    return els[id];
  },
  addEventListener() { },
  querySelectorAll() { return []; }
};

/* ── 假的 Firebase ───────────────────────────────────────── */
/* 用可控的假時鐘（釘在 2026-06-15 上午 09:00），
   這樣測試不會因為一天中的時間不同而有不同結果，
   也不會因為真實日期漂移而失效。 */
function pad2n(n) { return (n < 10 ? '0' : '') + n; }
const MOCK_NOW = new Date(2026, 5, 15, 9, 0, 0);
const TODAY = '2026-06-15';

const KEY_OPEN = '2026-06-20T14:00';   /* 未截止 → 可報名 */
const KEY_DEADLINE = '2026-07-05T14:00'; /* 已過截止 → 待開始 */
const KEY_PAST = '2026-06-10T14:00';   /* 過去 → 已結束 */

const MOCK_MS = MOCK_NOW.getTime();

const dbData = {
  'settings/calendarEnabled': true,
  'settings/calendarMarks': {},
  'openEvents': {
    [KEY_OPEN]: { restaurant: '台中金典酒店', drawDeadline: MOCK_MS + 86400000, mealTime: '18:30' },
    [KEY_DEADLINE]: { restaurant: '逢甲夜市', drawDeadline: MOCK_MS - 86400000 },
    [KEY_PAST]: { restaurant: '老地方', drawDeadline: MOCK_MS - 86400000 }
  },
  'historyRounds': [],
  'members/u1/calendarMarks': {},
  'admins/u1': true,
  'permissions/u1': { activity: true }
};

const onValueImpl = (refObj, cb, errCb) => {
  const val = dbData[refObj.key];
  if (val === undefined) { if (errCb) errCb({ code: 'PERMISSION_DENIED' }); return () => { }; }
  cb({ val: () => val });
  return () => { };
};
const setImpl = async (refObj, v) => { dbData[refObj.key] = v; };
const removeImpl = async (refObj) => { delete dbData[refObj.key]; };
const getImpl = async (refObj) => {
  const v = dbData[refObj.key];
  if (v === undefined) throw { code: 'PERMISSION_DENIED', message: 'permission denied' };
  return { val: () => v };
};

const windowObj = {
  solarToLunar: null, lunarFestival: null,
  showToast: (m) => { console.log('  toast:', m); }
};

const lunarCtx = vm.createContext({ module: undefined, define: undefined, console });
vm.runInContext(lunarSrc, lunarCtx);
Object.assign(windowObj, {
  solarToLunar: lunarCtx.solarToLunar,
  lunarFestival: lunarCtx.lunarFestival
});
const almanacCtx = vm.createContext({ module: undefined, define: undefined, console });
vm.runInContext(almanacSrc, almanacCtx);
Object.assign(windowObj, {
  whitekumaAlmanac: almanacCtx.whitekumaAlmanac || (almanacCtx.window && almanacCtx.window.whitekumaAlmanac)
});

const IMPORT_BLOCK = /^import \{[^}]*\} from "[^"]*";\n(?:import \{[^}]*\} from "[^"]*";\n)*/m;
const patched = calSrc.replace(IMPORT_BLOCK, [
  'const initializeApp = () => ({});',
  'const getDatabase = () => ({});',
  'const getAuth = () => ({});',
  'const ref = (d, p) => ({ key: p });',
  'const set = setImpl;',
  'const remove = removeImpl;',
  'const onValue = onValueImpl;',
  'const get = getImpl;',
  'const onAuthStateChanged = onAuthStateChangedImpl;',
  ''
].join('\n'));
if (patched === calSrc) { console.error('❌ import 區塊沒有被取代'); process.exit(1); }

let authStateCb = null;
/* 假的 Date：new Date() 回傳固定的 MOCK_NOW，讓測試不受一天中的時間影響 */
class MockDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(MOCK_NOW.getTime());
    else super(...args);
  }
  static now() { return MOCK_NOW.getTime(); }
}
const ctx = vm.createContext({
  console, window: windowObj, document,
  setImpl, removeImpl, getImpl, onValueImpl,
  onAuthStateChangedImpl: (auth, cb) => { authStateCb = cb; },
  setTimeout: (fn) => fn(),
  Date: MockDate, Math, String, Number, Array, Object, URL, console
});
vm.runInContext(patched, ctx);
if (authStateCb) authStateCb({ uid: 'u1' });

/* ── 測試 ────────────────────────────────────────────────── */
let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅', name);
  else { fails++; console.log('  ❌', name, extra === undefined ? '' : extra); }
}
function grid() { return els['calendarGrid'].innerHTML; }
function detailOf(ds) { windowObj.calPickDate(ds); return els['calendarDetail'].innerHTML; }

console.log('\n=== 1. 沒發布狀態時（未登入）維持原行為 ===');
check('未發布時該場是「可報名」', /可報名/.test(grid()), grid().slice(0, 200));
check('未發布時沒有「已報名」badge', !/cal-badge joined/.test(grid()));
check('未發布時沒有 joined 的圓點', !/cal-dot joined/.test(grid()));

console.log('\n=== 2. 發布 joined → 顯示「已報名」 ===');
windowObj.whitekumaMyRegStatus = { [KEY_OPEN]: { joined: true, byAdmin: false } };
windowObj.whitekumaCalendar.render();
const g2 = grid();
check('有 joined badge', /cal-badge joined/.test(g2), g2.slice(0, 300));
check('顯示「已報名」文字', />已報名</.test(g2));
check('那場不再顯示「可報名」', !/cal-badge open[^>]*>可報名/.test(g2));

console.log('\n=== 3. byAdmin → 「已報名（管理員預選）」 ===');
windowObj.whitekumaMyRegStatus = { [KEY_OPEN]: { joined: true, byAdmin: true } };
windowObj.whitekumaCalendar.render();
const d3 = detailOf('2026-06-20');
check('明細顯示「已報名（管理員預選）」', /已報名（管理員預選）/.test(d3), d3.slice(0, 400));

console.log('\n=== 4. 已報名優先於「待開始」 ===');
windowObj.whitekumaMyRegStatus = { [KEY_DEADLINE]: { joined: true, byAdmin: false } };
windowObj.whitekumaCalendar.render();
const d4 = detailOf('2026-07-05');
check('已截止但已報名 → 顯示「已報名」', /已報名/.test(d4) && !/待開始/.test(d4), d4.slice(0, 400));

console.log('\n=== 5. 已結束的場次維持「已結束」 ===');
windowObj.whitekumaMyRegStatus = { [KEY_PAST]: { joined: true, byAdmin: false } };
windowObj.whitekumaCalendar.render();
const d5 = detailOf('2026-06-10');
check('過去的場次仍是「已結束」', /已結束/.test(d5) && !/已報名/.test(d5), d5.slice(0, 400));

console.log('\n=== 6. 明細列：已報名可點擊、按鈕是「取消報名」 ===');
windowObj.whitekumaMyRegStatus = { [KEY_OPEN]: { joined: true, byAdmin: false } };
windowObj.whitekumaCalendar.render();
const d6 = detailOf('2026-06-20');
check('已報名的列可點擊', /cal-row act joined clickable/.test(d6), d6.slice(0, 400));
check('按鈕寫「取消報名」', /取消報名 ▸/.test(d6));
check('帶上 eventKey', new RegExp('calGoSignup\\(\'' + KEY_OPEN + '\'\\)').test(d6));

console.log('\n=== 7. 長輩友善版型：圓點 + 圖例 ===');
document.documentElement.setAttribute('data-layout', 'friendly');
windowObj.whitekumaMyRegStatus = { [KEY_OPEN]: { joined: true, byAdmin: false } };
windowObj.whitekumaCalendar.render();
const g7 = grid();
check('friendly 版型有 joined 圓點', /cal-dot joined/.test(g7), g7.slice(0, 400));
check('friendly 版型圖例有「已報名」', /cal-legend-item"><i class="cal-dot joined"><\/i>已報名/.test(g7));
check('friendly 版型不顯示文字 badge', !/cal-badge joined/.test(g7));
document.documentElement.setAttribute('data-layout', 'default');

console.log('\n=== 8. 登出（狀態清空）→ 回到「可報名」 ===');
windowObj.whitekumaMyRegStatus = {};
windowObj.whitekumaCalendar.render();
const g8 = grid();
check('清空後不再有 joined badge', !/cal-badge joined/.test(g8));
check('清空後回到「可報名」', /可報名/.test(g8));

console.log('\n=== 9. 發布格式容錯 ===');
windowObj.whitekumaMyRegStatus = null;
windowObj.whitekumaCalendar.render();
check('null 發布不會壞掉', /可報名/.test(grid()));
windowObj.whitekumaMyRegStatus = { [KEY_OPEN]: { joined: false } };
windowObj.whitekumaCalendar.render();
check('joined:false 不算已報名', !/cal-badge joined/.test(grid()));

console.log(`\n=== ${fails === 0 ? '全部通過' : fails + ' 項失敗'} ===`);
process.exit(fails === 0 ? 0 : 1);
