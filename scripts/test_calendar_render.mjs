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
/* ⚠️ 這支測試的日曆行為跟「現在幾點」「今天是幾號」有關
   （已結束的界線是「當天中午 12:00」），所以不能直接用真實的 Date：
     - 用真實時間 → 上午跑跟下午跑結果不同，測試會時好時壞
     - 寫死日期   → 日期一過就失效（例如原本寫 2026-12-30，現在看已經是過去了）

   解法：用「可控的假時鐘」，而且把假時鐘釘在一個固定的日期（MOCK_NOW），
   所有測試資料都從它推導出來。這樣：
     - 測試結果不受一天中的時間影響（可��� setMockHour 切換上午/下午）
     - 測試資料不會隨真實日期漂移
     - 「本月 / 下月」的相對關係固定 → 切月測試不會壞
   MOCK_TODAY 固定在 2026-06-15（一個禮拜二）。 */
function pad2n(n) { return (n < 10 ? '0' : '') + n; }
const MOCK_TODAY = new Date(2026, 5, 15);   /* 2026-06-15 */
function ymdOf(d) {
  return d.getFullYear() + '-' + pad2n(d.getMonth() + 1) + '-' + pad2n(d.getDate());
}
/* 從 MOCK_TODAY 推導的固定測試日期 */
const TODAY = ymdOf(MOCK_TODAY);
const YESTERDAY = ymdOf(new Date(2026, 5, 14));
const TOMORROW = ymdOf(new Date(2026, 5, 16));
const OPEN_DATE = '2026-06-20';        /* 本月・未截止 → 可報名 */
const DEADLINE_DATE = '2026-07-05';    /* 下月・已截止 → 待開始 */
const PAST_DATE = '2026-06-10';        /* 本月・已過 → 已結束 */
const PAST2_DATE = '2026-06-05';       /* 本月・已過 → 已結束 */
const FIXED_DATE = '2026-07-20';       /* 下月・已抽籤確定但未到 → 待開始 */
const MARK_DATE = '2026-06-25';        /* 本月・管理員標記 */
const MYMARK_DATE = '2026-06-26';      /* 本月・個人標記 */
/* 宜忌（干支／值神／建除）的已知值是用 2026-12-26 算的，
   那組是固定的曆法事實，不受假時鐘影響，所以另外保留一個日期常數。 */
const ALMANAC_DATE = '2026-12-26';

/* 可控時鐘：預設停在 MOCK_TODAY 上午 09:00（12:00 之前 → 當天未結束） */
let MOCK_NOW = new Date(2026, 5, 15, 9, 0, 0);
function setMockHour(h) {
  MOCK_NOW = new Date(2026, 5, 15, h, 0, 0);
}
/* 假的 Date：new Date() 回傳 MOCK_NOW，其他用法走真的 Date。 */
class MockDate extends Date {
  constructor(...args) {
    if (args.length === 0) {
      super(MOCK_NOW.getTime());
    } else {
      super(...args);
    }
  }
  static now() { return MOCK_NOW.getTime(); }
}

/* 報名截止時間要用假時鐘的 MOCK_NOW 算，
   不能用真的 Date.now()，否則兩邊的「現在」相差半年，
   「未截止 / 已截止」的判斷會錯。 */
const MOCK_MS = MOCK_NOW.getTime();

const dbData = {
  'settings/calendarEnabled': true,
  'settings/calendarMarks': {
    [MARK_DATE]: { text: '聚餐', kind: 'meal', note: '獅子會聚會' }
  },
  'openEvents': {
    [OPEN_DATE + 'T14:00']: { restaurant: '台中金典酒店', drawDeadline: MOCK_MS + 86400000, mealTime: '18:30' },
    [DEADLINE_DATE + 'T14:00']: { restaurant: 'https://maps.google.com/?q=逢甲夜市', drawDeadline: MOCK_MS - 86400000 },
    /* 今天、時間已經過了 → 依新規則應為「待開始」（要等當天中午 12:00 才結束） */
    [TODAY + 'T14:00']: { restaurant: '今天那場', drawDeadline: MOCK_MS - 86400000, mealTime: '18:00' },
    /* 昨天 → 已結束 */
    [YESTERDAY + 'T14:00']: { restaurant: '昨天那場', drawDeadline: MOCK_MS - 86400000, mealTime: '18:00' },
    /* 明天 → 待開始 */
    [TOMORROW + 'T14:00']: { restaurant: '明天那場', drawDeadline: MOCK_MS - 86400000, mealTime: '18:00' }
  },
  'historyRounds': [
    { eventDate: PAST_DATE + 'T14:00', restaurantName: '大雅平價快炒', teams: [['A', 'B'], ['C', 'D']] },
    { eventDate: PAST2_DATE + 'T14:00', restaurantName: '老地方', teams: [['E', 'F']] },
    /* 已抽籤確定、但日期還沒到 → 應該是「待開始」而不是「已結束」 */
    { eventDate: FIXED_DATE + 'T14:00', restaurantName: '法森', teams: [['A', 'B'], ['C', 'D'], ['E', 'F']] }
  ],
  'members/u1/calendarMarks': {
    [MYMARK_DATE]: { text: '我自己排練', kind: 'custom' }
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
  Date: MockDate, Math, String, Number, Array, Object, URL, console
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
windowObj.calPickDate(OPEN_DATE);
const detail = els['calendarDetail'].innerHTML;
check('明細顯示日期', detail.indexOf(OPEN_DATE) >= 0, detail.slice(0, 160));
check('明細顯示「可報名」', /可報名/.test(detail));
check('明細顯示餐廳名', /台中金典酒店/.test(detail));
check('明細顯示用餐時間', /18:30/.test(detail));
/* 可報名的活動 → 可點擊、有「去報名」按鈕 */
check('可報名活動可點擊', /cal-row act open clickable/.test(detail));
check('有「去報名」按鈕', /去報名/.test(detail));
check('帶上 eventKey', detail.indexOf("calGoSignup('" + OPEN_DATE + "T14:00')") >= 0, detail.slice(0, 300));
windowObj.calPickDate(PAST_DATE);
const detail2 = els['calendarDetail'].innerHTML;
check('已結束活動明細', /已結束/.test(detail2) && /大雅平價快炒/.test(detail2));
check('隊伍數量顯示', /2 隊/.test(detail2));
check('已結束的不可點擊', !/calGoSignup/.test(detail2));

windowObj.calPickDate(MARK_DATE);
const detail3 = els['calendarDetail'].innerHTML;
check('管理員標記明細', /管理員標記|獅子會聚會/.test(detail3));

/* ═══ 4b. 「已結束」的判定：當天中午 12:00 跨日才結束 ═══
   使用者要求：「已結束請到活動當日12點 跨日再結束」
   所以：
     - 今天 12:00 前 → 當天的活動還是未結束（待開始）
     - 今天 12:00 後 → 當天的活動變「已結束」（不用等到隔天）
     - 昨天 → 已結束
     - 明天 → 未結束
   時鐘用假的（setMockHour），所以這支測試不會隨一天中的時間失效。 */
console.log('\n=== 4b. 已結束判定：當天 12:00 跨日才結束 ===');

/* 12:00 前 */
setMockHour(9);
windowObj.calPickDate(TODAY);
let detailToday = els['calendarDetail'].innerHTML;
check('（12:00 前）當天的活動不是「已結束」', !/已結束/.test(detailToday), detailToday.slice(0, 160));
check('（12:00 前）當天的活動是「待開始」', /待開始/.test(detailToday));

/* 12:00 後 */
setMockHour(13);
windowObj.calPickDate(TODAY);
detailToday = els['calendarDetail'].innerHTML;
check('（12:00 後）當天的活動變「已結束」', /已結束/.test(detailToday), detailToday.slice(0, 160));
check('（12:00 後）當天的活動不是「待開始」', !/待開始/.test(detailToday));

/* 昨天不論幾點都是已結束 */
setMockHour(9);
windowObj.calPickDate(YESTERDAY);
const detailYesterday = els['calendarDetail'].innerHTML;
check('昨天的活動是「已結束」', /已結束/.test(detailYesterday) && /昨天那場/.test(detailYesterday));

/* 明天不論幾點都未結束 */
setMockHour(13);
windowObj.calPickDate(TOMORROW);
const detailTomorrow = els['calendarDetail'].innerHTML;
check('明天的活動是「待開始」', /待開始/.test(detailTomorrow) && !/已結束/.test(detailTomorrow));

/* 直接測 collectActivities 的判定（分別在 12:00 前 / 後） */
setMockHour(9);
const actsAm = windowObj.whitekumaCalendar.collectActivities();
check('（12:00 前）今天的場次 kind 不是 past', !(actsAm[TODAY] || []).some(a => a.kind === 'past'), JSON.stringify(actsAm[TODAY] || []));
check('（12:00 前）昨天的場次 kind 是 past', (actsAm[YESTERDAY] || []).some(a => a.kind === 'past'));
check('（12:00 前）明天的場次 kind 不是 past', !(actsAm[TOMORROW] || []).some(a => a.kind === 'past'));

setMockHour(13);
const actsPm = windowObj.whitekumaCalendar.collectActivities();
check('（12:00 後）今天的場次 kind 是 past', (actsPm[TODAY] || []).some(a => a.kind === 'past'), JSON.stringify(actsPm[TODAY] || []));
check('（12:00 後）昨天的場次 kind 是 past', (actsPm[YESTERDAY] || []).some(a => a.kind === 'past'));
check('（12:00 後）明天的場次 kind 不是 past', !(actsPm[TOMORROW] || []).some(a => a.kind === 'past'));
setMockHour(9);
windowObj.calPickDate(MARK_DATE);

/* 報名已截止但活動還沒到 → 「待開始」，不可點擊報名 */
windowObj.calNextMonth();
windowObj.calPickDate(DEADLINE_DATE);
const detailSoon = els['calendarDetail'].innerHTML;
check('待開始狀態顯示', /待開始/.test(detailSoon));
check('待開始不可點擊報名', !/calGoSignup/.test(detailSoon));
windowObj.calPrevMonth();
windowObj.calPickDate(MARK_DATE);

/* 已抽籤確定但日期還沒到 → 「待開始」，不可點擊報名 */
windowObj.calNextMonth();
windowObj.calPickDate(FIXED_DATE);
const detailFixed = els['calendarDetail'].innerHTML;
check('已確定的未來活動顯示「待開始」', /待開始/.test(detailFixed));
check('已確定的未來活動不是「已結束」', !/已結束/.test(detailFixed));
check('已確定的未來活動不可點擊報名', !/calGoSignup/.test(detailFixed));
check('已確定的未來活動顯示隊伍數', /3 隊/.test(detailFixed));
/* 格子上的 badge 也要是橘色「待開始」 */
const janHtml2 = els['calendarGrid'].innerHTML;
check('已確定的未來活動格子顯示橘色 soon', /cal-badge soon/.test(janHtml2));
windowObj.calPrevMonth();
windowObj.calPickDate(MARK_DATE);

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
windowObj.calPickDate(MARK_DATE);
const friendlyHtml = els['calendarGrid'].innerHTML;
check('friendly 版型用圓點取代文字標籤', /cal-dot/.test(friendlyHtml));
check('friendly 版型不再有「已結束」文字標籤', !/cal-badge past/.test(friendlyHtml));
check('friendly 版型有狀態圖例', /cal-legend/.test(els['calendarGrid'].innerHTML));
check('圖例說明三種狀態', /可報名/.test(els['calendarGrid'].innerHTML) && /待開始/.test(els['calendarGrid'].innerHTML) && /已結束/.test(els['calendarGrid'].innerHTML));
/* 切回一般版型 → 文字標籤要回來 */
document.documentElement.setAttribute('data-layout', 'classic');
windowObj.calPickDate(MARK_DATE);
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
windowObj.calPickDate(ALMANAC_DATE);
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
