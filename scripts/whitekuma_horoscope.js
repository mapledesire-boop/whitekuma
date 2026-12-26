/*!
 * whitekuma_horoscope.js — 星座運勢（與農民曆可切換）
 *
 * 獨立 ES module，跟日曆模組一樣自己讀資料、自己管狀態。
 *
 * 功能
 * ────
 * - 12 星座快速切換（選錯了隨時改）
 * - 今日 / 明日 / 本週 / 本月 四種期間
 * - 各期間的綜合、愛情、事業、財運、健康 五項運勢（含星等）
 * - 幸運色、幸運數字、速配星座、健康／商談指數
 *
 * 資料來源
 * ────
 * scripts/horoscope.json（由 scripts/fetch_horoscope.mjs 每天抓一次後 commit）
 *   來源站是星座屋 xzw.com（沒有 CORS，所以不能在前端直接抓）。
 *
 * 狀態
 * ────
 * 選的星座與期間存在 localStorage（純個人偏好，不需要綁帳號）。
 */

const HZ_STATE_KEY = 'bw-horoscope-sign';
const HZ_PERIOD_KEY = 'bw-horoscope-period';
const HZ_VIEW_KEY = 'bw-horoscope-view';

const HZ_PERIODS = [
  ['today', '今日'],
  ['tomorrow', '明日'],
  ['week', '本週'],
  ['month', '本月']
];

const HZ_SECTIONS = [
  ['overall', '綜合運勢', '🌈'],
  ['love', '愛情運勢', '💕'],
  ['career', '事業學業', '💼'],
  ['wealth', '財富運勢', '💰'],
  ['health', '健康運勢', '🌿']
];

/* 星座順序與圖示（index 用 emoji，不用外部圖片） */
const HZ_SIGNS = [
  ['aries', '牡羊座', '♈'],
  ['taurus', '金牛座', '♉'],
  ['gemini', '雙子座', '♊'],
  ['cancer', '巨蟹座', '♋'],
  ['leo', '獅子座', '♌'],
  ['virgo', '處女座', '♍'],
  ['libra', '天秤座', '♎'],
  ['scorpio', '天蠍座', '♏'],
  ['sagittarius', '射手座', '♐'],
  ['capricorn', '摩羯座', '♑'],
  ['aquarius', '水瓶座', '♒'],
  ['pisces', '雙魚座', '♓']
];

const HZ_STATE = {
  data: null,
  loading: false,
  error: '',
  sign: 'aries',
  period: 'today'
};

const $ = id => document.getElementById(id);

function esc(str) {
  const s = String(str == null ? '' : str);
  const AMP = String.fromCharCode(38), LT = String.fromCharCode(60), GT = String.fromCharCode(62);
  const Q = String.fromCharCode(34), AP = String.fromCharCode(39);
  return s.split(AMP).join(AMP + 'amp;')
    .split(LT).join(LT + 'lt;')
    .split(GT).join(GT + 'gt;')
    .split(Q).join(AMP + 'quot;')
    .split(AP).join(AMP + '#39;');
}

/* 依日期推斷「目前」的星座（給第一次進來的人一個合理的預設） */
function guessSign(date) {
  const m = date.getMonth() + 1, d = date.getDate();
  const table = [
    ['capricorn', 12, 22, 1, 19],
    ['aquarius', 1, 20, 2, 18],
    ['pisces', 2, 19, 3, 20],
    ['aries', 3, 21, 4, 19],
    ['taurus', 4, 20, 5, 20],
    ['gemini', 5, 21, 6, 21],
    ['cancer', 6, 22, 7, 22],
    ['leo', 7, 23, 8, 22],
    ['virgo', 8, 23, 9, 22],
    ['libra', 9, 23, 10, 23],
    ['scorpio', 10, 24, 11, 22],
    ['sagittarius', 11, 23, 12, 21]
  ];
  for (const [slug, sm, sd, em, ed] of table) {
    if (sm === em) { if (d >= sd || d <= ed) return slug; }
    else if (m === sm && d >= sd) return slug;
    else if (m === em && d <= ed) return slug;
  }
  return 'aries';
}

function loadState() {
  try {
    const s = localStorage.getItem(HZ_STATE_KEY);
    if (s && HZ_SIGNS.some(x => x[0] === s)) HZ_STATE.sign = s;
    else HZ_STATE.sign = guessSign(new Date());
  } catch (e) { HZ_STATE.sign = guessSign(new Date()); }
  try {
    const p = localStorage.getItem(HZ_PERIOD_KEY);
    if (p && HZ_PERIODS.some(x => x[0] === p)) HZ_STATE.period = p;
  } catch (e) { /* 維持預設 */ }
}

function saveState() {
  try { localStorage.setItem(HZ_STATE_KEY, HZ_STATE.sign); } catch (e) { }
  try { localStorage.setItem(HZ_PERIOD_KEY, HZ_STATE.period); } catch (e) { }
}

/* ── 資料載入 ─────────────────────────────────────────────────── */
async function loadData() {
  if (HZ_STATE.data || HZ_STATE.loading) return;
  HZ_STATE.loading = true;
  HZ_STATE.error = '';
  render();
  try {
    const res = await fetch('scripts/horoscope.json?t=' + Date.now(), { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || !json.signs) throw new Error('資料格式不正確');
    HZ_STATE.data = json;
  } catch (e) {
    HZ_STATE.error = '目前讀不到星座資料，稍後再試一次。';
    console.error('[星座]', e);
  }
  HZ_STATE.loading = false;
  render();
}

/* ── 渲染 ─────────────────────────────────────────────────────── */
function starHtml(score) {
  const n = (typeof score === 'number') ? score : 0;
  if (!score) return '<span class="hz-stars hz-stars-none">—</span>';
  let out = '';
  for (let i = 0; i < 5; i++) out += (i < n ? '★' : '☆');
  return '<span class="hz-stars" aria-label="' + n + ' 星">' + out + '</span>';
}

function sectionHtml(key, label, icon, data) {
  if (!data || !data.text) return '';
  return '<div class="hz-sec">' +
    '<div class="hz-sec-head"><span class="hz-sec-label"><i>' + icon + '</i>' + esc(label) + '</span>' +
    starHtml(data.score) + '</div>' +
    '<p class="hz-sec-text">' + esc(data.text) + '</p>' +
    '</div>';
}

function luckyHtml(v) {
  const items = [];
  if (v.luckyColor) items.push(['幸運色', v.luckyColor]);
  if (v.luckyNumber) items.push(['幸運數字', v.luckyNumber]);
  if (v.matchSign) items.push(['速配星座', v.matchSign]);
  if (v.luckySign) items.push(['幸運星座', v.luckySign]);
  if (v.avoidSign) items.push(['提防星座', v.avoidSign]);
  if (v.healthIndex) items.push(['健康指數', v.healthIndex]);
  if (v.talkIndex) items.push(['商談指數', v.talkIndex]);
  if (!items.length) return '';
  return '<div class="hz-lucky">' + items.map(it =>
    '<span class="hz-lucky-chip"><b>' + esc(it[0]) + '</b>' + esc(it[1]) + '</span>'
  ).join('') + '</div>';
}

function signPickerHtml(current) {
  return '<div class="hz-signs" role="tablist">' + HZ_SIGNS.map(s =>
    '<button type="button" class="hz-sign' + (s[0] === current ? ' on' : '') + '"' +
    ' role="tab" aria-selected="' + (s[0] === current ? 'true' : 'false') + '"' +
    ' data-sign="' + s[0] + '" onclick="hzPickSign(\'' + s[0] + '\')">' +
    '<i>' + s[2] + '</i><span>' + esc(s[1]) + '</span></button>'
  ).join('') + '</div>';
}

function periodTabsHtml(current) {
  return '<div class="hz-periods">' + HZ_PERIODS.map(p =>
    '<button type="button" class="hz-period' + (p[0] === current ? ' on' : '') + '"' +
    ' data-period="' + p[0] + '" onclick="hzPickPeriod(\'' + p[0] + '\')">' + esc(p[1]) + '</button>'
  ).join('') + '</div>';
}

function render() {
  const box = $('horoscopePanel');
  if (!box) return;

  if (HZ_STATE.error) {
    box.innerHTML = '<div class="hz-empty">⚠️ ' + esc(HZ_STATE.error) +
      ' <button type="button" class="hz-retry" onclick="hzReload()">重新載入</button></div>';
    return;
  }
  if (!HZ_STATE.data) {
    box.innerHTML = '<div class="hz-empty">載入星座資料中…</div>';
    return;
  }

  const json = HZ_STATE.data;
  const sign = json.signs[HZ_STATE.sign] || json.signs[HZ_SIGNS[0][0]] || {};
  const v = sign[HZ_STATE.period] || sign.today || {};
  const name = sign.name || HZ_SIGNS.find(s => s[0] === HZ_STATE.sign)[1];
  const glyph = (HZ_SIGNS.find(s => s[0] === HZ_STATE.sign) || [])[2] || '✨';

  const head = '<div class="hz-head">' +
    '<div class="hz-title"><span class="hz-glyph">' + glyph + '</span>' +
    '<b>' + esc(name) + '</b>' +
    (v.summary ? '<span class="hz-summary">' + esc(v.summary) + '</span>' : '') +
    '</div>' +
    (json.date ? '<div class="hz-date">運勢日期：' + esc(json.date) + '</div>' : '') +
    '</div>';

  const secs = HZ_SECTIONS.map(s => sectionHtml(s[0], s[1], s[2], v[s[0]])).join('');

  box.innerHTML =
    signPickerHtml(HZ_STATE.sign) +
    periodTabsHtml(HZ_STATE.period) +
    head +
    (secs || '<div class="hz-empty">這個期間暫時沒有資料</div>') +
    luckyHtml(v) +
    '<div class="hz-foot">資料來源：星座屋 xzw.com｜每日自動更新</div>';
}

/* ── 對外函式 ─────────────────────────────────────────────────── */
window.hzPickSign = function (slug) {
  HZ_STATE.sign = slug;
  saveState();
  render();
};
window.hzPickPeriod = function (period) {
  HZ_STATE.period = period;
  saveState();
  render();
};
window.hzReload = function () {
  HZ_STATE.data = null;
  loadData();
};

/* ── 切換：農民曆 ↔ 星座 ──────────────────────────────────────
 * 兩種內容都在同一個日曆框裡，切換只是顯示／隱藏，
 * 不重新載入頁面，也不會動到 Firebase 的資料。 */
const HZ_VIEWS = ['almanac', 'horoscope'];

function currentView() {
  try {
    const v = localStorage.getItem(HZ_VIEW_KEY);
    if (HZ_VIEWS.indexOf(v) >= 0) return v;
  } catch (e) { }
  return 'almanac';
}

function applyView(view) {
  const v = HZ_VIEWS.indexOf(view) >= 0 ? view : 'almanac';
  try { localStorage.setItem(HZ_VIEW_KEY, v); } catch (e) { }
  const isHz = (v === 'horoscope');
  /* 農民曆版：月曆格 + 日期明細（含宜忌沖煞）
     星座版：星座面板
     兩者都是同一個框裡切換，不重新載入頁面。 */
  const grid = $('calendarGrid');
  const detail = $('calendarDetail');
  const hzBox = $('horoscopePanel');
  if (grid) grid.style.display = isHz ? 'none' : '';
  if (detail) detail.style.display = isHz ? 'none' : '';
  if (hzBox) hzBox.style.display = isHz ? '' : 'none';
  /* 星座模式下，月曆的月份標題與切月工具列沒有意義 → 收起來 */
  const monthLabel = $('calendarMonthLabel');
  if (monthLabel) monthLabel.style.display = isHz ? 'none' : '';
  const toolbar = document.querySelector('#calendarBox .cal-toolbar');
  if (toolbar) toolbar.style.display = isHz ? 'none' : '';
  document.querySelectorAll('[data-cal-view]').forEach(b => {
    const on = b.getAttribute('data-cal-view') === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  /* 切到星座版：資料還沒載入就去載入，已載入就直接重畫
     （loadData 遇到已有資料會直接 return，不會呼叫 render，
       所以這裡要自己補一次 render，否則切回來會是空白。） */
  if (isHz) {
    if (HZ_STATE.data) render();
    else loadData();
  }
}

window.hzSwitchView = function (view) {
  applyView(view);
};
window.hzCurrentView = currentView;

/* ── 啟動 ─────────────────────────────────────────────────────── */
(function init() {
  loadState();
  const boot = () => {
    applyView(currentView());
    /* 面板元素在 DOM 裡就緒後才綁事件（避免競態） */
    const retry = () => { applyView(currentView()); };
    if (document.readyState === 'complete') retry();
    else document.addEventListener('DOMContentLoaded', retry);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

window.whitekumaHoroscope = {
  render,
  reload: window.hzReload,
  switchView: window.hzSwitchView,
  state: HZ_STATE
};
