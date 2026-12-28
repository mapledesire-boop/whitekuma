/*!
 * whitekuma_horoscope.js — 星座運勢（切到日曆明細區，顯示「所選那一天」的運勢）
 *
 * 使用者要的：
 *   在日曆的「備註 / 明細」區切換成星座模式，
 *   而且是**選擇日**的星座運勢，不是固定顯示最近日期。
 *
 * 所以行為是：
 *   月曆永遠可見（要能點日期）
 *   切到「✨ 星座」→ 明細區改成顯示 calState.selected 那一天的星座運勢
 *   點別的日期 → 立刻換成那天的運勢
 *
 * 資料
 * ────
 * scripts/horoscope/daily/<YYYY-MM-DD>.json
 *   每個日期一個檔案（由 scripts/fetch_horoscope_daily.mjs 每天增量抓、commit 上來）。
 *   來源是星座屋 xzw.com 的日期頁 /fortune/<星座>/YYYYMMDD.html
 *   （沒有 CORS，所以只能 server-side 抓成靜態 JSON）。
 * scripts/horoscope/index.json
 *   列出目前有哪些日期的資料（前端用來判斷「這天有沒有資料」）。
 *
 * 狀態
 * ────
 * 選的星座與檢視模式存在 localStorage（純個人偏好，不需要綁帳號）。
 */

const HZ_STATE_KEY = 'bw-horoscope-sign';
const HZ_VIEW_KEY = 'bw-horoscope-view';
/* 使用者手動切過檢視模式 → 登入時不再強制切回星座（尊重使用者的選擇） */
const HZ_VIEW_SET_KEY = 'bw-horoscope-view-manual';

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
  sign: 'aries',
  view: 'almanac',
  /* date → { data | error } */
  cache: {},
  loading: {},
  index: null
};

const $ = id => document.getElementById(id);

function esc(str) {
  const s = String(str == null ? '' : str);
  // entity 的開頭 & 用 String.fromCharCode(38) 組，避免原始碼裡的 &lt; 之類
  // 字串在某些處理流程中被改寫；重點是「被替換掉的字元」跟「替換成的字串」
  // 都要用 AMP 開頭，不能用 LT/GT 開頭（否則會變成 <lt; 而沒有真的轉義）。
  const AMP = String.fromCharCode(38), LT = String.fromCharCode(60), GT = String.fromCharCode(62);
  const Q = String.fromCharCode(34), AP = String.fromCharCode(39);
  return s.split(AMP).join(AMP + 'amp;')
    .split(LT).join(AMP + 'lt;')
    .split(GT).join(AMP + 'gt;')
    .split(Q).join(AMP + 'quot;')
    .split(AP).join(AMP + '#39;');
}

/* 依「那一天」推斷星座（給第一次進來的人一個合理的預設） */
function guessSign(date) {
  const m = date.getMonth() + 1, d = date.getDate();
  return signFromMd(m, d);
}

/* 依月份＋日推星座（生日與日期推斷共用，避免兩份規則不一致） */
function signFromMd(m, d) {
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

/* 依生日字串（YYYY-MM-DD）推星座 */
function signFromBirthday(bday) {
  const s = String(bday || '').trim();
  const p = s.split('-');
  if (p.length !== 3) return null;
  const mo = Number(p[1]), d = Number(p[2]);
  if (!mo || !d || mo > 12 || d > 31) return null;
  const slug = signFromMd(mo, d);
  return HZ_SIGNS.some(x => x[0] === slug) ? slug : null;
}

function parseYmd(s) {
  const p = String(s || '').split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function loadState() {
  try {
    const s = localStorage.getItem(HZ_STATE_KEY);
    if (s && HZ_SIGNS.some(x => x[0] === s)) HZ_STATE.sign = s;
    else HZ_STATE.sign = guessSign(new Date());
  } catch (e) {
    HZ_STATE.sign = guessSign(new Date());
  }
  try {
    const v = localStorage.getItem(HZ_VIEW_KEY);
    if (v === 'almanac' || v === 'horoscope') HZ_STATE.view = v;
  } catch (e) { /* 維持預設 */ }
}

function saveState() {
  try { localStorage.setItem(HZ_STATE_KEY, HZ_STATE.sign); } catch (e) { }
  try { localStorage.setItem(HZ_VIEW_KEY, HZ_STATE.view); } catch (e) { }
}

/* 使用者主動點了 tab → 記住，不要在下次登入時被覆蓋
   （只有已登入時才算數：還沒登入就隨手點一下，不代表登入後不要看星座） */
function markViewManual() {
  if (!hzIsLoggedIn()) return;
  try { localStorage.setItem(HZ_VIEW_SET_KEY, '1'); } catch (e) { }
}

function viewIsManual() {
  try { return localStorage.getItem(HZ_VIEW_SET_KEY) === '1'; } catch (e) { return false; }
}

/* ── 資料載入 ─────────────────────────────────────────────────── */
async function loadIndex() {
  if (HZ_STATE.index) return HZ_STATE.index;
  try {
    const res = await fetch('scripts/horoscope/index.json?t=' + Date.now(), { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    HZ_STATE.index = await res.json();
  } catch (e) {
    HZ_STATE.index = { dates: [], count: 0, first: '', last: '' };
    console.error('[星座] 索引讀不到', e);
  }
  return HZ_STATE.index;
}

async function loadDay(ds) {
  if (!ds) return null;
  if (HZ_STATE.cache[ds]) return HZ_STATE.cache[ds];
  if (HZ_STATE.loading[ds]) return null;

  /* 先看索引：沒有這個日期就不用浪費一個 request */
  const idx = await loadIndex();
  if (idx && Array.isArray(idx.dates) && idx.dates.indexOf(ds) < 0) {
    HZ_STATE.cache[ds] = { error: 'nodata' };
    return HZ_STATE.cache[ds];
  }

  HZ_STATE.loading[ds] = true;
  try {
    /* 今天（或未來）的檔案內容可能被排程更新 → 不吃瀏覽器快取；
       過去日期是定值 → 可以長快取。
       ⚠️ 「今天」要用台北時間算，不要用瀏覽器的系統時區。
       使用者在台北（或台灣其他縣市）時兩者相同，但資料來源與排程
       都是以台北時間為準 → 若使用者裝置時區不同，判斷會差一天，
       導致未來日期吃到長快取（拿到舊的預測）。 */
    const todayStr = (() => {
      try {
        const p = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(new Date());
        const get = t => p.find(x => x.type === t).value;
        return get('year') + '-' + get('month') + '-' + get('day');
      } catch (e) {
        const n = new Date();
        const mm = n.getMonth() + 1, dd = n.getDate();
        return n.getFullYear() + '-' + (mm < 10 ? '0' : '') + mm + '-' + (dd < 10 ? '0' : '') + dd;
      }
    })();
    const isRecent = ds >= todayStr;
    const url = 'scripts/horoscope/daily/' + ds + '.json' + (isRecent ? '?t=' + Date.now() : '');
    const res = await fetch(url, { cache: isRecent ? 'no-cache' : 'default' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || !json.signs) throw new Error('資料格式不正確');
    HZ_STATE.cache[ds] = { data: json };
  } catch (e) {
    HZ_STATE.cache[ds] = { error: String(e && e.message || e) };
    console.error('[星座]', ds, e);
  }
  delete HZ_STATE.loading[ds];
  return HZ_STATE.cache[ds];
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

/* ── 生日（星座自動對應）─────────────────────────────────────────
 * Google 帳號的生日拿不到（People API 未啟用，403），
 * 所以由會員自己填一次，存到 members/<uid>/birthday。
 * 填完之後，切到星座模式會自動選到對應的星座。 */
function hzBirthday() {
  const p = window.wkProfile;
  if (!p || typeof p.birthday !== 'function') return '';
  try { return p.birthday() || ''; } catch (e) { return ''; }
}

function hzIsLoggedIn() {
  const p = window.wkProfile;
  if (!p || typeof p.isLoggedIn !== 'function') return false;
  try { return !!p.isLoggedIn(); } catch (e) { return false; }
}

/* 生日列：已填 → 顯示日期＋對應星座；未填且已登入 → 給輸入框 */
function birthdayHtml() {
  if (!hzIsLoggedIn()) return '';
  const b = hzBirthday();
  if (b) {
    const slug = signFromBirthday(b);
    const meta = slug ? HZ_SIGNS.find(s => s[0] === slug) : null;
    return '<div class="hz-bday">' +
      '<span class="hz-bday-label">🎂 生日 ' + esc(b) + '</span>' +
      (meta ? '<span class="hz-bday-sign">' + meta[2] + ' ' + esc(meta[1]) + '</span>' : '') +
      '<button type="button" class="hz-bday-edit" onclick="hzEditBirthday()">更改</button>' +
      '</div>';
  }
  return '<div class="hz-bday">' +
    '<label class="hz-bday-label" for="hzBdayInput">🎂 填生日</label>' +
    '<input type="date" id="hzBdayInput" class="hz-bday-input" max="' + todayStr() + '"' +
    ' onchange="hzSaveBirthday(this.value)">' +
    '<span class="hz-bday-hint">填了就會自動選對星座</span>' +
    '</div>';
}

function todayStr() {
  const n = new Date();
  const p = n.getMonth() + 1, d = n.getDate();
  return n.getFullYear() + '-' + (p < 10 ? '0' : '') + p + '-' + (d < 10 ? '0' : '') + d;
}

/* 儲存生日 → 立刻把星座切到對應的那一個 */
window.hzSaveBirthday = async function (val) {
  const p = window.wkProfile;
  if (!p || typeof p.saveBirthday !== 'function') return;
  const s = String(val == null ? '' : val).trim();
  /* 格式先驗一次：不合規的生日不進資料庫（避免把壞值寫成權威值） */
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    if (typeof window.alert === 'function') window.alert('格式不正確，請用 1990-05-20');
    return;
  }
  await p.saveBirthday(s);
  const b = hzBirthday();
  const slug = signFromBirthday(b);
  if (slug) {
    HZ_STATE.sign = slug;
    saveState();
  }
  const ds = window.calCurrentDate && window.calCurrentDate();
  if (ds) window.hzRenderForDate(ds);
};

window.hzEditBirthday = function () {
  const p = window.wkProfile;
  if (!p || typeof p.saveBirthday !== 'function') return;
  const cur = hzBirthday();
  const v = window.prompt('請輸入生日（格式 1990-05-20），留空則清除：', cur);
  if (v === null) return;
  const s = String(v).trim();
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) { window.alert('格式不正確，請用 1990-05-20'); return; }
  window.hzSaveBirthday(s);
};

/* 切到星座模式時：有生日就用生日的星座 */
function applyBirthdaySign() {
  const b = hzBirthday();
  if (!b) return false;
  const slug = signFromBirthday(b);
  if (!slug) return false;
  HZ_STATE.sign = slug;
  saveState();
  return true;
}

function noDataHtml(ds, idx) {
  const range = (idx && idx.first && idx.last)
    ? '目前有 ' + idx.count + ' 天資料（' + idx.first + ' ～ ' + idx.last + '）'
    : '目前還沒有可用的日期資料';
  return '<div class="hz-empty">🔮 ' + esc(ds) + ' 還沒有星座運勢資料<br>' +
    '<small>' + esc(range) + '</small></div>';
}

/* 產生「某一天的星座運勢」HTML（不含外框） */
function dayHtml(ds, rec) {
  if (!rec) return '<div class="hz-empty">載入中…</div>';
  if (rec.error === 'nodata') return noDataHtml(ds, HZ_STATE.index);
  if (rec.error) {
    return '<div class="hz-empty">⚠️ 讀不到這天的運勢資料' +
      ' <button type="button" class="hz-retry" onclick="hzReload()">重新載入</button></div>';
  }
  const json = rec.data;
  const sign = json.signs[HZ_STATE.sign] || json.signs[HZ_SIGNS[0][0]] || {};
  if (!sign.overall) return noDataHtml(ds, HZ_STATE.index);
  const meta = HZ_SIGNS.find(s => s[0] === HZ_STATE.sign) || HZ_SIGNS[0];
  const name = sign.name || meta[1];

  const head = '<div class="hz-head">' +
    '<div class="hz-title"><span class="hz-glyph">' + meta[2] + '</span>' +
    '<b>' + esc(name) + '</b>' +
    (sign.summary ? '<span class="hz-summary">' + esc(sign.summary) + '</span>' : '') +
    '</div></div>';

  const secs = HZ_SECTIONS.map(s => sectionHtml(s[0], s[1], s[2], sign[s[0]])).join('');
  return signPickerHtml(HZ_STATE.sign) + birthdayHtml() + head + secs + luckyHtml(sign);
}

/* 給日曆模組呼叫：把「某一天」的星座運勢畫進明細區 */
window.hzRenderForDate = function (ds) {
  const box = $('calendarDetail');
  if (!box) return;
  const rec = HZ_STATE.cache[ds];
  box.innerHTML = '<div class="hz-detail-head">🔮 <b>' + esc(ds) + '</b> 的星座運勢</div>' +
    dayHtml(ds, rec);
  if (!rec && !HZ_STATE.loading[ds]) {
    loadDay(ds).then(() => {
      /* 載入完成 → 重畫（期間使用者可能已換日期，所以要再確認一次） */
      const cur = window.calCurrentDate && window.calCurrentDate();
      if (cur === ds) window.hzRenderForDate(ds);
    });
  }
};

/* ── 對外函式 ─────────────────────────────────────────────────── */
window.hzPickSign = function (slug) {
  HZ_STATE.sign = slug;
  saveState();
  const ds = window.calCurrentDate && window.calCurrentDate();
  if (ds) window.hzRenderForDate(ds);
};
window.hzReload = function () {
  HZ_STATE.cache = {};
  const ds = window.calCurrentDate && window.calCurrentDate();
  if (ds) window.hzRenderForDate(ds);
};

/* ── 切換：農民曆 ↔ 星座（只切「明細區」，月曆一直可見）─────────
 * 使用者的原話：「備註切換成星座模式，而且是選擇日的星座運勢」→
 *   月曆不消失（要能點日期），切換的是下面那塊明細區的內容。 */
function applyView(view) {
  const v = (view === 'horoscope') ? 'horoscope' : 'almanac';
  HZ_STATE.view = v;
  saveState();
  /* 切到星座模式 → 有生日就自動選到生日對應的星座 */
  if (v === 'horoscope') applyBirthdaySign();
  document.querySelectorAll('[data-cal-view]').forEach(b => {
    const on = b.getAttribute('data-cal-view') === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  /* 重畫明細區（農民曆模組提供 calRenderDetail） */
  if (typeof window.calRenderDetail === 'function') window.calRenderDetail();
}

window.hzSwitchView = function (view) {
  /* 由按鈕點進來的才視為「手動選擇」；
     程式內部呼叫（例如登入時自動切換）不要打這個旗標。 */
  markViewManual();
  applyView(view);
};
window.hzCurrentView = function () { return HZ_STATE.view; };

/* ── 啟動 ─────────────────────────────────────────────────────── */
(function init() {
  loadState();
  const boot = () => {
    applyView(HZ_STATE.view);
    loadIndex();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  /* 登入／會員資料載入完成 → 自動切到星座運勢，並套用生日對應的星座
     （使用者的需求：「一登入就看到這個專案」）
     init 時通常還沒登入，會員資料也還沒到，所以要再補一次。 */
  const syncBirthday = (ev) => {
    /* 登入事件：直接切到星座模式（使用者一登入就看得到） */
    if (ev && ev.detail && 'user' in ev.detail) {
      if (!ev.detail.user) return;      /* 登出 → 不動，讓他保留最後看的模式 */
      /* 使用者自己手動切過 → 尊重他的選擇，不要強制切回來 */
      if (viewIsManual()) return;
      if (HZ_STATE.view !== 'horoscope') {
        HZ_STATE.view = 'horoscope';
        saveState();
        applyView('horoscope');
      }
    }
    if (HZ_STATE.view !== 'horoscope') return;
    applyBirthdaySign();
    const ds = window.calCurrentDate && window.calCurrentDate();
    if (ds) window.hzRenderForDate(ds);
  };
  document.addEventListener('authready', syncBirthday);
  document.addEventListener('wk:members', syncBirthday);
  document.addEventListener('wk:birthday', syncBirthday);
})();

window.whitekumaHoroscope = {
  renderForDate: window.hzRenderForDate,
  reload: window.hzReload,
  switchView: window.hzSwitchView,
  state: HZ_STATE
};
