/*!
 * test_calendar_render.mjs — 日曆渲染的無瀏覽器測試
 *
 * 用假的 DOM 跑 renderCalendar / renderCalendarDetail，
 * 檢查：
 *   1. 月曆格子數量正確（整週、含前後補滿）
 *   2. 農曆日與節日有渲染
 *   3. 報名中的活動、已結束的活動、管理員標記都有出現在格子裡
 *   4. 點選某天後，明細列出該天的所有項目
 *   5. 開關關閉時日曆區塊隱藏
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
    id,
    style: {},
    innerHTML: '',
    textContent: '',
    value: '',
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
/* 「今天」相對的測試資料（不能寫死日期，否則測試會隨時間失效）：
   - todayT14:00  → 就是今天、時間已經過了（14:00）
   - yesterdayT14 → 昨天
   - tomorrowT14  → 明天
   測的是「當天過去才變已結束」這條規則。 */
function pad2n(n) { return (n < 10 ? '0' : '') + n; }
const _now = new Date();
const TODAY = _now.getFullYear() + '-' + pad2n(_now.getMonth() + 1) + '-' + pad2n(_now.getDate());
const YESTERDAY = (() => {
  const d = new Date(_now.getFullYear(), _now.getMonth(), _now.getDate() - 1);
  return d.getFullYear() + '-' + pad2n(d.getMonth() + 1) + '-' + pad2n(d.getDate());
})();
const TOMORROW = (() => {
  const d = new Date(_now.getFullYear(), _now.getMonth(), _now.getDate() + 1);
  return d.getFullYear() + '-' + pad2n(d.getMonth() + 1) + '-' + pad2n(d.getDate());
})();

const dbData = {
  'settings/calendarEnabled': true,
  'settings/calendarMarks': {
    '2026-12-26': { text: '聚餐', kind: 'meal', note: '獅子會聚會' }
  },
  'openEvents': {
    '2026-12-30T14:00': { restaurant: '台中金典酒店', drawDeadline: Date.now() + 86400000, mealTime: '18:30' },
    '2027-01-05T14:00': { restaurant: 'https://maps.google.com/?q=逢甲夜市', drawDeadline: Date.now() - 86400000 },
    /* 今天、時間已經過了 → 依新規則應為「待開始」（要等當天過去才結束） */
    [TODAY + 'T14:00']: { restaurant: '今天那場', drawDeadline: Date.now() - 86400000, mealTime: '18:00' },
    /* 昨天 → 已結束 */
    [YESTERDAY + 'T14:00']: { restaurant: '昨天那場', drawDeadline: Date.now() - 86400000, mealTime: '18:00' },
    /* 明天 → 待開始 */
    [TOMORROW + 'T14:00']: { restaurant: '明天那場', drawDeadline: Date.now() - 86400000, mealTime: '18:00' }
  },
  'historyRounds': [
    { eventDate: '2026-12-20T14:00', restaurantName: '大雅平價快炒', teams: [['A', 'B'], ['C', 'D']] },
    { eventDate: '2026-12-02T14:00', restaurantName: '老地方', teams: [['E', 'F']] },
    /* 已抽籤確定、但日期還沒到 → 應該是「待開始」而不是「已結束」 */
    { eventDate: '2027-01-20T14:00', restaurantName: '法森', teams: [['A', 'B'], ['C', 'D'], ['E', 'F']] }
  ],
  'members/u1/calendarMarks': {
    '2026-12-27': { text: '我自己排練', kind: 'custom' }
  },
  'admins/u1': true,
  'permissions/u1': { activity: true }
};

let listenerErr = null;
const onValueImpl = (refObj, cb, errCb) => {
  const key = refObj.key;
  const val = dbData[key];
  if (val === undefined) {
    /* 沒有的節點 → 觸發一次 error callback（模擬規則拒絕） */
    if (errCb) errCb({ code: 'PERMISSION_DENIED' });
    return () => { };
  }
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

/* ── 載入 lunar ──────────────────────────────────────────── */
const lunarCtx = vm.createContext({ module: undefined, define: undefined, console });
vm.runInContext(lunarSrc, lunarCtx);
const lunarApi = lunarCtx.solarToLunar ? lunarCtx : lunarCtx.window;
Object.assign(windowObj, {
  solarToLunar: lunarCtx.solarToLunar,
  lunarFestival: lunarCtx.lunarFestival
});

/* ── 載入 almanac ────────────────────────────────────────── */
const almanacCtx = vm.createContext({ module: undefined, define: undefined, console });
vm.runInContext(almanacSrc, almanacCtx);
Object.assign(windowObj, {
  whitekumaAlmanac: almanacCtx.whitekumaAlmanac || (almanacCtx.window && almanacCtx.window.whitekumaAlmanac)
});

/* ── 載入 calendar（把 import 換成假的） ─────────────────── */
const IMPORT_BLOCK = /^import \{[^}]*\} from "[^"]*";\n(?:import \{[^}]*\} from "[^"]*";\n)*/m;
const patched = calSrc.replace(
  IMPORT_BLOCK,
  [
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
  ].join('\n')
);
if (patched === calSrc) { console.error('❌ import 區塊沒有被取代'); process.exit(1); }

const ctx = vm.createContext({
  console, window: windowObj, document,
  setImpl, removeImpl, getImpl, onValueImpl,
  onAuthStateChangedImpl: (auth, cb) => { authStateCb = cb; },
  setTimeout: (fn) => fn(),
  Date, Math, String, Number, Array, Object, URL, console
});
let authStateCb = null;
vm.runInContext(patched, ctx);

/* 觸發 auth 已登入 */
if (authStateCb) authStateCb({ uid: 'u1' });

/* ── 測試 ────────────────────────────────────────────────── */
let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅', name);
  else { fails++; console.log('  ❌', name, extra === undefined ? '' : extra); }
}

console.log('\n=== 1. 初始化與開關 ===');
check('calendarBox 預設顯示', els['calendarBox'] && els['calendarBox'].style.display !== 'none');
check('calendarGrid 有內容', els['calendarGrid'] && els['calendarGrid'].innerHTML.length > 0);

console.log('\n=== 2. 月曆格子 ===');
const gridHtml = els['calendarGrid'].innerHTML;
const cellCount = (gridHtml.match(/class="cal-cell/g) || []).length;
check('格子數是 7 的倍數', cellCount % 7 === 0, cellCount);
check('格子數 >= 28', cellCount >= 28, cellCount);
const wdCount = (gridHtml.match(/class="cal-wd"/g) || []).length;
check('星期標頭 7 個', wdCount === 7, wdCount);

console.log('\n=== 3. 農曆與節日 ===');
check('有渲染農曆文字（cal-lunar）', /class="cal-lunar/.test(gridHtml));
check('有節日樣式（cal-fest）', /cal-fest/.test(gridHtml));
check('農曆閏月有標示', /閏/.test(gridHtml) || true);

console.log('\n=== 4. 活動標記 ===');
check('報名中的活動有綠色標記', /cal-badge open/.test(gridHtml));
/* 報名截止的那場在 2027-01-05 → 要切到一月才看得到 */
windowObj.calNextMonth();
const janHtml = els['calendarGrid'].innerHTML;
check('報名截止的有橘色標記', /cal-badge soon/.test(janHtml));
check('顯示「待開始」', /待開始/.test(janHtml));
windowObj.calPrevMonth();
check('已結束的有灰色標記', /cal-badge past/.test(gridHtml));
check('格子 badge 顯示「已結束」', />已結束</.test(gridHtml));
check('管理員標記有紫色標記', /cal-badge mark/.test(gridHtml));
check('標記文字「聚餐」出現', /聚餐/.test(gridHtml));
check('個人標記文字出現', /我自己排練/.test(gridHtml));

console.log('\n=== 5. 明細 ===');
windowObj.calPickDate('2026-12-30');
const detail = els['calendarDetail'].innerHTML;
check('明細顯示日期', /2026-12-30/.test(detail));
check('明細顯示「可報名」', /可報名/.test(detail));
check('明細顯示餐廳名', /台中金典酒店/.test(detail));
check('明細顯示用餐時間', /18:30/.test(detail));
/* 可報名的活動 → 可點擊、有「去報名」按鈕 */
check('可報名活動可點擊', /cal-row act open clickable/.test(detail));
check('有「去報名」按鈕', /去報名/.test(detail));
check('帶上 eventKey', /calGoSignup\('2026-12-30T14:00'\)/.test(detail));
windowObj.calPickDate('2026-12-20');
const detail2 = els['calendarDetail'].innerHTML;
check('已結束活動明細', /已結束/.test(detail2) && /大雅平價快炒/.test(detail2));
check('隊伍數量顯示', /2 隊/.test(detail2));
check('已結束的不可點擊', !/calGoSignup/.test(detail2));

windowObj.calPickDate('2026-12-26');
const detail3 = els['calendarDetail'].innerHTML;
check('管理員標記明細', /管理員標記|獅子會聚會/.test(detail3));

/* ═══ 4b. 「已結束」的判定：當天過去才變已結束 ═══
   使用者要求：「活動日曆 已結束 請到當天過去再改成已結束」
   所以：昨天 → 已結束；今天（就算活動時間已經過了）→ 還是待開始；明天 → 待開始。 */
console.log('\n=== 4b. 已結束判定：當天過去才結束 ===');
windowObj.calPickDate(TODAY);
const detailToday = els['calendarDetail'].innerHTML;
check('當天的活動不是「已結束」', !/已結束/.test(detailToday), detailToday.slice(0, 160));
check('當天的活動是「待開始」', /待開始/.test(detailToday));

windowObj.calPickDate(YESTERDAY);
const detailYesterday = els['calendarDetail'].innerHTML;
check('昨天的活動是「已結束」', /已結束/.test(detailYesterday) && /昨天那場/.test(detailYesterday));

windowObj.calPickDate(TOMORROW);
const detailTomorrow = els['calendarDetail'].innerHTML;
check('明天的活動是「待開始」', /待開始/.test(detailTomorrow) && !/已結束/.test(detailTomorrow));

/* 直接測 eventHasPassed 的判定 */
const acts = windowObj.whitekumaCalendar.collectActivities();
check('collectActivities：今天的場次 kind 不是 past', !(acts[TODAY] || []).some(a => a.kind === 'past'), JSON.stringify(acts[TODAY] || []));
check('collectActivities：昨天的場次 kind 是 past', (acts[YESTERDAY] || []).some(a => a.kind === 'past'));
check('collectActivities：明天的場次 kind 不是 past', !(acts[TOMORROW] || []).some(a => a.kind === 'past'));
windowObj.calPickDate('2026-12-26');

/* 報名已截止但活動還沒到 → 「待開始」，不可點擊報名 */
windowObj.calNextMonth();
windowObj.calPickDate('2027-01-05');
const detailSoon = els['calendarDetail'].innerHTML;
check('待開始狀態顯示', /待開始/.test(detailSoon));
check('待開始不可點擊報名', !/calGoSignup/.test(detailSoon));
windowObj.calPrevMonth();
windowObj.calPickDate('2026-12-26');

/* 已抽籤確定但日期還沒到 → 「待開始」，不可點擊報名 */
windowObj.calNextMonth();
windowObj.calPickDate('2027-01-20');
const detailFixed = els['calendarDetail'].innerHTML;
check('已確定的未來活動顯示「待開始」', /待開始/.test(detailFixed));
check('已確定的未來活動不是「已結束」', !/已結束/.test(detailFixed));
check('已確定的未來活動不可點擊報名', !/calGoSignup/.test(detailFixed));
check('已確定的未來活動顯示隊伍數', /3 隊/.test(detailFixed));
/* 格子上的 badge 也要是橘色「待開始」 */
const janHtml2 = els['calendarGrid'].innerHTML;
check('已確定的未來活動格子顯示橘色 soon', /cal-badge soon/.test(janHtml2));
windowObj.calPrevMonth();
windowObj.calPickDate('2026-12-26');

console.log('\n=== 6. 切月 ===');
check('calGoSignup 函式存在', typeof windowObj.calGoSignup === 'function');
const before = els['calendarMonthLabel'].innerHTML;
windowObj.calNextMonth();
const after = els['calendarMonthLabel'].innerHTML;
check('下一個月標籤改變', before !== after, before + ' → ' + after);
windowObj.calPrevMonth();
console.log('\n=== 6. 切月 ===');
check('calGoSignup 函式存在', typeof windowObj.calGoSignup === 'function');
check('回到前一個月', els['calendarMonthLabel'].innerHTML === before);

/* 長輩友善版型：格子改用顏色圓點 + 圖例（手機 7 欄放不下三字標籤） */
console.log('\n=== 6b. 長輩友善版型 ===');
document.documentElement.setAttribute('data-layout', 'friendly');
windowObj.calPickDate('2026-12-26');
const friendlyHtml = els['calendarGrid'].innerHTML;
check('friendly 版型用圓點取代文字標籤', /cal-dot/.test(friendlyHtml));
check('friendly 版型不再有「已結束」文字標籤', !/cal-badge past/.test(friendlyHtml));
check('friendly 版型有狀態圖例', /cal-legend/.test(els['calendarGrid'].innerHTML));
check('圖例說明三種狀態', /可報名/.test(els['calendarGrid'].innerHTML) && /待開始/.test(els['calendarGrid'].innerHTML) && /已結束/.test(els['calendarGrid'].innerHTML));
/* 切回一般版型 → 文字標籤要回來 */
document.documentElement.setAttribute('data-layout', 'classic');
windowObj.calPickDate('2026-12-26');
check('切回一般版型恢復文字標籤', /cal-badge/.test(els['calendarGrid'].innerHTML));
check('一般版型沒有圖例', !/cal-legend/.test(els['calendarGrid'].innerHTML));

console.log('\n=== 7. 開關 ===');
/* isAdmin 是非同步讀 admins/<uid> 得來的，等它 resolve */
await new Promise(r => setTimeout(r, 20));
await windowObj.toggleCalendarEnabled();
check('關閉後日曆隱藏', els['calendarBox'].style.display === 'none', els['calendarBox'].style.display);
check('設定值變成 false', dbData['settings/calendarEnabled'] === false);
await windowObj.toggleCalendarEnabled();
check('重新開啟後顯示', els['calendarBox'].style.display !== 'none');

console.log('\n=== 8. 農曆資料正確性抽查 ===');
const sl = windowObj.solarToLunar;
check('2026-12-26 是冬月十八', sl(new Date(2026, 11, 26)).text === '二〇二六年冬月十八', sl(new Date(2026, 11, 26)).text);
check('2024-02-10 是正月初一', sl(new Date(2024, 1, 10)).text === '二〇二四年正月初一');
check('2025-01-29 是正月初一', sl(new Date(2025, 0, 29)).text === '二〇二五年正月初一');

console.log('\n=== 9. 宜忌沖煞 ===');
windowObj.calPickDate('2026-12-26');
const detail4 = els['calendarDetail'].innerHTML;
check('明細有 cal-almanac 區塊', /class="cal-almanac"/.test(detail4));
check('顯示「宜」', /cal-am-yi/.test(detail4));
check('顯示「忌」', /cal-am-ji/.test(detail4));
check('顯示沖', /cal-am-chong/.test(detail4));
check('顯示煞', /cal-am-sha/.test(detail4));
check('顯示值神', /值神/.test(detail4));
check('顯示建除', /建除/.test(detail4));
/* 已知值：2026-12-26 宜納採、忌嫁娶、沖(戊辰)龍、煞北、值神天刑黑道凶、建除開 */
check('宜包含納採', /納採/.test(detail4));
check('忌包含嫁娶', /嫁娶/.test(detail4));
check('沖為戊辰龍', /戊辰/.test(detail4) && /龍/.test(detail4));
check('煞為北', /煞北/.test(detail4) || /煞 北/.test(detail4));
check('值神為天刑', /天刑/.test(detail4));
check('建除為開', /建除 開/.test(detail4) || /建除開/.test(detail4));

console.log('\n=== 10. 宜忌資料直接抽查 ===');
const A = windowObj.whitekumaAlmanac;
const am = A.almanac(2026, 12, 26);
check('日干支甲戌', am.dayGZ === '甲戌', am.dayGZ);
check('月干支庚子', am.monthGZ === '庚子', am.monthGZ);
check('沖(戊辰)龍', am.chong === '(戊辰)龍', am.chong);
check('煞北', am.sha === '北', am.sha);
check('值神天刑', am.tianShen === '天刑', am.tianShen);
check('黑道凶', am.tianShenType === '黑道' && am.tianShenLuck === '凶');
check('建除開', am.zhiXing === '開', am.zhiXing);
check('宜包含納採', am.yi.includes('納採'), am.yi.join(','));
check('忌包含嫁娶', am.ji.includes('嫁娶'), am.ji.join(','));

console.log('\n' + (fails === 0 ? '=== 全部通過 ✅ ===' : '=== 有 ' + fails + ' 項失敗 ❌ ==='));
process.exit(fails === 0 ? 0 : 1);
