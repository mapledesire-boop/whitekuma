/*!
 * whitekuma_calendar.js — 活動日曆（含農民曆）
 *
 * 獨立的 ES module，自己連 Firebase（與 index.html 主程式同一個專案），
 * 所以不需要主程式把內部變數 expose 出來。
 *
 * 功能
 * ────
 * - 月曆檢視：每格顯示西元日、農曆日、農曆／西元節日、活動標記
 * - 自動彙整「所有活動」：
 *     1. 開放中／報名中的活動（openEvents）→ 綠色「報名中」／橘色「報名截止」
 *     2. 已抽籤的過往活動（historyRounds）→ 灰色「已結束」
 *     3. 管理員自訂標記 → 紫色標記
 * - 點某一天 → 下方列出該日所有活動與標記
 * - 後台開關：settings/calendarEnabled（只有總管理員能寫）
 * - 長輩友善模式沿用既有版型軸（html[data-layout="friendly"]），字級自動放大
 *
 * 資料節點與權限（對應 backup/rtdb-rules.json）
 * ────
 *   settings/calendarEnabled                全站開關（admin 寫、公開讀）
 *   settings/calendarMarks/<YYYY-MM-DD>     共用標記（admin 寫、公開讀）
 *   members/<uid>/calendarMarks/<YYYY-MM-DD> 個人標記（寫自己的 uid 即可）
 *
 * 為什麼共用標記放在 settings 底下？因為現有規則只開放 settings/$key 給管理員寫，
 * 新增一個頂層節點需要改規則（這個環境沒有 Firebase CLI），所以沿用既有可寫路徑。
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, set, remove, onValue, get } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

/* ── Firebase 設定（與 index.html 保持一致） ─────────────────── */
const USE_TEST_DB = false;
const PROD_CONFIG = {
  apiKey: "AIzaSyCKmizSfVR7fJU4DnCkK51hxkxnCNsHg54",
  authDomain: "bowling-team.firebaseapp.com",
  databaseURL: "https://bowling-team-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bowling-team",
  storageBucket: "bowling-team.firebasestorage.app",
  messagingSenderId: "469257467016",
  appId: "1:469257467016:web:dd9f37953cf33ef4bf1b3d"
};
const TEST_CONFIG = {
  apiKey: "AIzaSyCPX4A6pKggQsfM8PBwBq2Fj3lVQizlGfQ",
  authDomain: "bowling-team-test-239a4.firebaseapp.com",
  databaseURL: "https://bowling-team-test-239a4-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bowling-team-test-239a4",
  storageBucket: "bowling-team-test-239a4.firebasestorage.app",
  messagingSenderId: "184753754620",
  appId: "1:184753754620:web:6c8c5e75f00072c7582279"
};
const firebaseConfig = USE_TEST_DB ? TEST_CONFIG : PROD_CONFIG;

const app = initializeApp(firebaseConfig, 'whitekuma-calendar');
const db = getDatabase(app);
const auth = getAuth(app);

/* ── 狀態 ─────────────────────────────────────────────────────── */
const calState = {
  enabled: true,
  ready: false,
  marks: {},       /* 共用標記 */
  myMarks: {},     /* 個人標記 */
  openEvents: {},  /* 報名中的活動 */
  rounds: [],      /* 已抽籤的歷史活動 */
  month: null,
  selected: '',
  isAdmin: false,
  canActivity: false,
  uid: ''
};

const $ = id => document.getElementById(id);
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function pad2(n) { return (n < 10 ? '0' : '') + n; }
function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function fromYmd(s) {
  const p = String(s || '').split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}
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
function toast(msg) {
  if (typeof window.showToast === 'function') { window.showToast(msg); return; }
  console.log('[日曆]', msg);
}

/* ── 農曆（compact_lunar.js 以 UMD 掛到 window） ────────────── */
function lunarOf(date) {
  if (typeof window.solarToLunar !== 'function') return null;
  try { return window.solarToLunar(date); } catch (e) { return null; }
}
function festivalOf(date) {
  const l = lunarOf(date);
  if (l && typeof window.lunarFestival === 'function') {
    try {
      const f = window.lunarFestival(l.month, l.day, l.isLeap);
      if (f) return f;
    } catch (e) { /* ignore */ }
  }
  const m = date.getMonth() + 1, d = date.getDate();
  const solarFest = {
    '1-1': '元旦', '2-14': '情人節', '3-8': '婦女節', '4-4': '兒童節',
    '5-1': '勞動節', '6-1': '兒童節', '9-10': '教師節', '10-10': '國慶日', '12-25': '聖誕節'
  };
  return solarFest[m + '-' + d] || '';
}

/* 我在這一場的報名狀態。
   由主程式（index.html）發布到 window.whitekumaMyRegStatus，
   因為只有主程式有登入身分、暱稱對應、報名資料與管理員預選名單，
   日曆是獨立 ES module，拿不到那些內部狀態。
   格式：{ [eventKey]: { joined: true, byAdmin: true|false } } */
function myRegStatus(eventKey) {
  let m = null;
  try { m = (typeof window !== 'undefined') ? window.whitekumaMyRegStatus : null; } catch (e) { m = null; }
  if (!m || typeof m !== 'object') return null;
  const s = m[eventKey];
  return (s && s.joined) ? s : null;
}

/* ── 活動彙整 ───────────────────────────────────────────────────
   回傳 { 'YYYY-MM-DD': [{ time, title, kind, status, eventKey, mealTime, teams }] } */
function collectActivities() {
  const out = {};
  const push = (date, item) => {
    if (!date) return;
    if (!out[date]) out[date] = [];
    out[date].push(item);
  };

  /* 1. 開放中／報名中的活動 */
  const open = calState.openEvents || {};
  Object.keys(open).forEach(key => {
    const ev = open[key] || {};
    const parts = String(key).split('T');
    const date = parts[0] || '';
    const time = parts[1] || '';
    if (!date) return;
    const deadline = Number(ev.drawDeadline || 0);
    const expired = deadline > 0 && deadline < Date.now();
    /* 活動當天（或當天時間已過）→ 已結束 */
    const isPast = eventHasPassed(date, time);
    /* 我在這一場的報名狀態（自己報名 or 管理員預選） */
    const mine = myRegStatus(key);
    let kind, status;
    if (isPast) { kind = 'past'; status = '已結束'; }
    else if (mine) {
      /* 已報名 → 不再顯示「可報名」。
         （已報名優先於「待開始」：就算報名截止了，我已報名就是已報名。） */
      kind = 'joined';
      status = mine.byAdmin ? '已報名（管理員預選）' : '已報名';
    }
    else if (expired) { kind = 'soon'; status = '待開始'; }
    else { kind = 'open'; status = '可報名'; }
    push(date, {
      time: time,
      title: (ev.restaurant ? stripUrl(ev.restaurant) + ' 聚餐' : '保齡球活動'),
      kind: kind,
      status: status,
      eventKey: key,
      mealTime: ev.mealTime || ''
    });
  });

  /* 2. 已抽籤的過往活動（historyRounds） */
  (calState.rounds || []).forEach(r => {
    if (!r) return;
    const rk = String(r.eventDate || '');
    const parts = rk.split('T');
    const date = parts[0] || '';
    if (!date) return;
    /* 同一場若仍在 openEvents（還沒抽籤）就不重複列 */
    if ((out[date] || []).some(x => x.eventKey === rk)) return;
    /* 活動已確定、但日期還沒到 → 待開始（不是已結束）
       已確定 = 已經抽籤完成並歸檔到 historyRounds（也就是「未來對戰圖鑑」） */
    const rPast = eventHasPassed(date, parts[1] || '');
    push(date, {
      time: parts[1] || '',
      title: (r.restaurantName ? r.restaurantName + ' 聚餐' : '保齡球活動'),
      kind: (rPast ? 'past' : 'soon'),
      status: (rPast ? '已結束' : '待開始'),
      eventKey: rk,
      teams: (r.teams || []).length
    });
  });

  return out;
}
function stripUrl(s) {
  const t = String(s || '').trim();
  if (!/^https?:/.test(t)) return t;
  try {
    const u = new URL(t);
    const seg = u.pathname.split('/').filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : u.hostname;
  } catch (e) { return t; }
}

/* 活動結束的界線：當天中午 12:00。
   （使用者的要求：「已結束請到活動當日12點 跨日再結束」）
   意即：活動當天上午（含 12:00 之前）都還是未結束；
   過了當天 12:00 才算「已結束」，並一直維持到隔天。
   所以：
     - 活動日期 < 今天            → 已結束（隔天也還是已結束）
     - 活動日期 == 今天 且 12:00 前 → 未結束（上午的場還能報）
     - 活動日期 == 今天 且 12:00 後 → 已結束
     - 活動日期 > 今天            → 未結束
   為什麼是 12:00：活動時間多數是 13:00 / 14:00，
   12:00 前一律視為還沒開始，12:00 後當天就結束。 */
const EVENT_END_HOUR = 12;

function eventHasPassed(date, time) {
  const now = new Date();
  const today = ymd(now);
  if (date < today) return true;      /* 已經是昨天（或更早）→ 已結束 */
  if (date > today) return false;     /* 還沒到 → 未結束 */
  /* 當天：過了中午才算結束 */
  return now.getHours() >= EVENT_END_HOUR;
}

function collectMarks() {
  const out = {};
  const add = (src, mine) => {
    Object.keys(src || {}).forEach(d => {
      const m = src[d] || {};
      if (!m || !m.text) return;
      if (!out[d]) out[d] = [];
      out[d].push({ text: m.text, kind: m.kind || 'custom', note: m.note || '', mine: !!mine });
    });
  };
  add(calState.marks, false);
  add(calState.myMarks, true);
  return out;
}

/* ── 渲染 ─────────────────────────────────────────────────────── */
function renderCalendar() {
  const box = $('calendarGrid');
  if (!box) return;
  const cur = calState.month || new Date();
  const y = cur.getFullYear(), m = cur.getMonth();
  const first = new Date(y, m, 1);
  const startWeek = first.getDay();
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const today = ymd(new Date());

  const acts = collectActivities();
  const marks = collectMarks();

  const cells = [];
  for (let i = 0; i < startWeek; i++) {
    cells.push({ d: new Date(y, m, -(startWeek - 1 - i)), out: true });
  }
  for (let i = 1; i <= daysInMonth; i++) {
    cells.push({ d: new Date(y, m, i), out: false });
  }
  while (cells.length % 7 !== 0) {
    const last = cells[cells.length - 1].d;
    cells.push({ d: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1), out: true });
  }

  const head = WEEK.map(w => '<div class="cal-wd">' + w + '</div>').join('');

  const body = cells.map(c => {
    const ds = ymd(c.d);
    const l = lunarOf(c.d);
    const fest = festivalOf(c.d);
    const dayActs = acts[ds] || [];
    const dayMarks = marks[ds] || [];
    const isToday = ds === today;
    const isSel = ds === calState.selected;

    const badges = [];
    const friendly = isFriendlyLayout();
    dayActs.slice(0, 2).forEach(a => {
      /* 長輩友善版型：手機 7 欄每欄只有 50px 出頭，
         「可報名」三字一定爆掉 → 改成顏色圓點，
         完整文字放在標題（title）與下方明細面板。 */
      if (friendly) {
        const tip = a.kind === 'open' ? '可報名'
          : (a.kind === 'joined' ? '已報名'
            : (a.kind === 'soon' ? '待開始' : '已結束'));
        const dotCls = a.kind === 'open' ? 'open'
          : (a.kind === 'joined' ? 'joined'
            : (a.kind === 'soon' ? 'soon' : 'past'));
        badges.push('<span class="cal-dot ' + dotCls + '" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></span>');
        return;
      }
      const cls = a.kind === 'open' ? 'cal-badge open'
        : (a.kind === 'joined' ? 'cal-badge joined'
          : (a.kind === 'soon' ? 'cal-badge soon'
            : 'cal-badge past'));
      const label = a.kind === 'open' ? '可報名'
        : (a.kind === 'joined' ? '已報名'
          : (a.kind === 'soon' ? '待開始' : '已結束'));
      badges.push('<span class="' + cls + '">' + esc(label) + '</span>');
    });
    dayMarks.slice(0, 2).forEach(mk => {
      badges.push('<span class="cal-badge mark">' + esc(mk.text) + '</span>');
    });
    const extra = (dayActs.length + dayMarks.length) - badges.length;
    if (extra > 0) badges.push('<span class="cal-badge more">+' + extra + '</span>');

    const lunarText = l ? ((l.isLeap ? '閏' : '') + l.dayShort) : '';
    const lunarCls = 'cal-lunar' + (fest ? ' cal-fest' : '');

    return '<button type="button" class="cal-cell' + (c.out ? ' out' : '') +
      (isToday ? ' today' : '') + (isSel ? ' sel' : '') +
      (dayActs.length ? ' has-act' : '') + '" data-date="' + ds +
      '" onclick="calPickDate(\'' + ds + '\')">' +
      '<span class="cal-solar">' + c.d.getDate() + '</span>' +
      '<span class="' + lunarCls + '">' + esc(fest || lunarText) + '</span>' +
      '<span class="cal-badges">' + badges.join('') + '</span>' +
      '</button>';
  }).join('');

  const l = lunarOf(first);
  const labelEl = $('calendarMonthLabel');
  if (labelEl) {
    labelEl.innerHTML = esc(y + ' 年 ' + (m + 1) + ' 月') +
      (l ? '<small>' + esc('農曆 ' + l.yearName + '年 ' + l.monthName + '（' + l.zodiac + '年）') + '</small>' : '');
  }
  /* 圖例要擺在星期標頭「之前」：格子列是 7 欄的 grid，
     圖例插在中間會被排成第 1 欄的內容。 */
  box.innerHTML = legendHtml() + head + body;
  renderCalendarDetail();
}

/* 長輩友善版型的狀態圖例（圓點看起來要有人教） */
function legendHtml() {
  if (!isFriendlyLayout()) return '';
  return '<div class="cal-legend">' +
    '<span class="cal-legend-item"><i class="cal-dot open"></i>可報名</span>' +
    '<span class="cal-legend-item"><i class="cal-dot joined"></i>已報名</span>' +
    '<span class="cal-legend-item"><i class="cal-dot soon"></i>待開始</span>' +
    '<span class="cal-legend-item"><i class="cal-dot past"></i>已結束</span>' +
    '</div>';
}

/* ── 宜忌 / 沖煞 / 值神 / 建除（compact_almanac.js 以 UMD 掛到 window） ── */
function almanacOf(date) {
  if (typeof window.whitekumaAlmanac === 'undefined') return null;
  try {
    return window.whitekumaAlmanac.almanac(date.getFullYear(), date.getMonth() + 1, date.getDate());
  } catch (e) { return null; }
}

/* 目前是不是長輩友善版型。
   主程式有同名函式，但日曆是獨立 ES module，拿不到那邊的宣告，
   所以這裡自己讀根元素的 data-layout（兩邊結果一致）。 */
function isFriendlyLayout() {
  try {
    return document.documentElement.getAttribute('data-layout') === 'friendly';
  } catch (e) { return false; }
}

function renderCalendarDetail() {
  const box = $('calendarDetail');
  if (!box) return;
  const ds = calState.selected;
  if (!ds) {
    box.innerHTML = '<div class="cal-detail-empty">點月曆上的任一天，看這天的活動與標記</div>';
    return;
  }
  /* 星座模式：明細區改成顯示「這一天」的星座運勢。
     使用者要的：切換的是備註／明細區，而且要跟著選到的日期走。 */
  if (typeof window.hzCurrentView === 'function' && window.hzCurrentView() === 'horoscope') {
    if (typeof window.hzRenderForDate === 'function') {
      window.hzRenderForDate(ds);
      return;
    }
  }
  const d = fromYmd(ds);
  const l = lunarOf(d);
  const fest = festivalOf(d);
  const acts = collectActivities()[ds] || [];
  const marks = collectMarks()[ds] || [];

  const rows = [];
  acts.forEach(a => {
    /* 可報名 / 已報名的活動 → 整列可點，直接開報名流程
       （已報名點下去是走取消報名的確認流程） */
    const clickable = (a.kind === 'open' || a.kind === 'joined') && a.eventKey;
    const cls = 'cal-row act ' + a.kind + (clickable ? ' clickable' : '');
    const onclick = clickable
      ? ' onclick="calGoSignup(\'' + a.eventKey.replace(/'/g, "\\'") + '\')"'
      : '';
    const goBtn = clickable
      ? '<span class="cal-row-go">' + (a.kind === 'joined' ? '取消報名 ▸' : '去報名 ▸') + '</span>'
      : '';
    rows.push('<div class="' + cls + '"' + onclick + ' role="button" tabindex="0"' +
      (clickable ? ' onkeydown="if(event.key===\'Enter\'||event.key===\' \'){calGoSignup(\'' + a.eventKey.replace(/'/g, "\\'") + '\')}"' : '') + '>' +
      '<span class="cal-row-time">' + esc(a.time ? a.time.slice(0, 5) : '—') + '</span>' +
      '<span class="cal-row-body"><b>' + esc(a.title) + '</b>' +
      '<small>' + esc(a.status || '') +
      (a.mealTime ? ' · 用餐 ' + esc(a.mealTime) : '') +
      (a.teams ? ' · ' + a.teams + ' 隊' : '') + '</small></span>' + goBtn + '</div>');
  });
  marks.forEach(mk => {
    rows.push('<div class="cal-row mark">' +
      '<span class="cal-row-time">標記</span>' +
      '<span class="cal-row-body"><b>' + esc(mk.text) + '</b>' +
      '<small>' + esc(mk.note || (mk.mine ? '我新增的標記' : '管理員標記')) + '</small></span></div>');
  });

  const head = '<div class="cal-detail-head"><b>' + ds + '（週' + WEEK[d.getDay()] + '）</b>' +
    '<small>' + (l ? esc(l.text) : '') + (fest ? ' · ' + esc(fest) : '') + '</small></div>';

  box.innerHTML = head +
    almanacHtml(d) +
    (rows.length ? rows.join('') : '<div class="cal-detail-empty">這天沒有活動或標記</div>') +
    (canMark() ? '<button type="button" class="cal-add-btn" onclick="calOpenMarkDialog()">＋ 在這天加標記</button>' : '');
}

/* 宜忌沖煞區塊 */
function almanacHtml(date) {
  const a = almanacOf(date);
  if (!a) return '';
  const chips = [];
  chips.push('<span class="cal-am-chip">日 ' + esc(a.dayGZ) + '</span>');
  chips.push('<span class="cal-am-chip">月 ' + esc(a.monthGZ) + '</span>');
  chips.push('<span class="cal-am-chip">值神 ' + esc(a.tianShen) + '（' + esc(a.tianShenType) + '·' + esc(a.tianShenLuck) + '）</span>');
  chips.push('<span class="cal-am-chip">建除 ' + esc(a.zhiXing) + '</span>');
  chips.push('<span class="cal-am-chip cal-am-chong">沖 ' + esc(a.chong) + '</span>');
  chips.push('<span class="cal-am-chip cal-am-sha">煞 ' + esc(a.sha) + '</span>');

  const yi = a.yi.length ? a.yi.join('、') : '诸事不宜';
  const ji = a.ji.length ? a.ji.join('、') : '无';
  return '<div class="cal-almanac">' +
    '<div class="cal-am-chips">' + chips.join('') + '</div>' +
    '<div class="cal-am-row cal-am-yi"><b>宜</b><span>' + esc(yi) + '</span></div>' +
    '<div class="cal-am-row cal-am-ji"><b>忌</b><span>' + esc(ji) + '</span></div>' +
    '</div>';
}

/* 誰可以加標記：總管理員或有「活動建立」權限者寫共用標記；
   其他登入者寫自己的個人標記。未登入者不能加。 */
function canMark() {
  return !!calState.uid;
}
function markIsShared() {
  return calState.isAdmin || calState.canActivity;
}
function markPath(ds) {
  if (markIsShared()) return 'settings/calendarMarks/' + ds;
  return 'members/' + calState.uid + '/calendarMarks/' + ds;
}

/* ── 標記編輯 ─────────────────────────────────────────────────── */
window.calOpenMarkDialog = function () {
  const ds = calState.selected;
  if (!ds) { toast('先選一天'); return; }
  const dlg = $('calendarMarkModal');
  if (!dlg) return;
  const cur = calState.myMarks[ds] || calState.marks[ds] || {};
  $('calMarkDate').value = ds;
  $('calMarkText').value = cur.text || '';
  $('calMarkNote').value = cur.note || '';
  $('calMarkKind').value = cur.kind || 'custom';
  dlg.style.display = 'flex';
};
window.closeCalMarkDialog = function () {
  const dlg = $('calendarMarkModal');
  if (dlg) dlg.style.display = 'none';
};
window.closeCalMarkModal = window.closeCalMarkDialog;

window.calSaveMark = async function () {
  const ds = $('calMarkDate').value;
  const text = ($('calMarkText').value || '').trim();
  const note = ($('calMarkNote').value || '').trim();
  const kind = $('calMarkKind').value || 'custom';
  if (!ds || !text) { toast('請輸入標記內容'); return; }
  if (!calState.uid) { toast('請先登入'); return; }
  const shared = markIsShared();
  try {
    await set(ref(db, markPath(ds)), { text: text, kind: kind, note: note, updatedAt: Date.now() });
    if (shared) {
      /* 寫共用標記後，刪掉自己的那份個人標記（否則會重複顯示） */
      try { await remove(ref(db, 'members/' + calState.uid + '/calendarMarks/' + ds)); } catch (_) { }
    }
    window.closeCalMarkDialog();
    toast('✅ 已儲存標記');
    renderCalendar();
  } catch (e) {
    console.error(e);
    const code = (e && e.code) ? e.code : ((e && e.message) ? e.message : '未知錯誤');
    toast('❌ 儲存失敗：' + code);
  }
};

window.calDeleteMark = async function () {
  const ds = $('calMarkDate').value;
  if (!ds || !calState.uid) return;
  try {
    if (markIsShared()) await remove(ref(db, 'settings/calendarMarks/' + ds));
    else await remove(ref(db, 'members/' + calState.uid + '/calendarMarks/' + ds));
    window.closeCalMarkDialog();
    toast('已刪除標記');
    renderCalendar();
  } catch (e) {
    console.error(e);
    toast('❌ 刪除失敗');
  }
};

/* ── 選取 / 切月 ──────────────────────────────────────────────── */
window.calPickDate = function (ds) {
  calState.selected = ds;
  renderCalendar();
};

/* 供星座模組查詢「目前選到的日期」 */
window.calCurrentDate = function () {
  return calState.selected || '';
};

/* 供星座模組要求重畫明細區（切換模式時用） */
window.calRenderDetail = function () {
  renderCalendarDetail();
};

/* 從日曆跳到報名流程。
   優先走主程式的報名卡點擊（signupCardAction），它會處理：
     - 未登入 → 導向 Google 登入
     - 已報名 → 彈取消確認
     - 未報名 → 開「報名與用餐」視窗
   若主程式還沒掛上 function（載入順序），就退回到捲動到報名區。 */
window.calGoSignup = function (eventKey) {
  const box = $('signupBox');
  if (box) {
    try { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { }
  }
  if (typeof window.signupCardAction === 'function') {
    try {
      window.signupCardAction(eventKey);
      return;
    } catch (e) { console.error(e); }
  }
  /* 退路：主程式有 renderSignup 時先重畫，再定位到對應的卡片 */
  if (typeof window.whitekumaRenderSignup === 'function') {
    try { window.whitekumaRenderSignup(); } catch (e) { }
  }
  const key = String(eventKey || '');
  if (key) {
    setTimeout(() => {
      const card = document.querySelector('.sg-ev-card[data-evkey="' + key.replace(/"/g, '\\"') + '"]');
      if (card) {
        try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { }
        card.classList.add('cal-flash');
        setTimeout(() => card.classList.remove('cal-flash'), 1600);
      }
    }, 260);
  }
  toast('請在下方「活動報名處」完成報名');
};
window.calPrevMonth = function () {
  const cur = calState.month || new Date();
  calState.month = new Date(cur.getFullYear(), cur.getMonth() - 1, 1);
  renderCalendar();
};
window.calNextMonth = function () {
  const cur = calState.month || new Date();
  calState.month = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
  renderCalendar();
};
window.calToday = function () {
  const now = new Date();
  calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
  calState.selected = ymd(now);
  renderCalendar();
};

/* ── 後台開關 ─────────────────────────────────────────────────── */
const adminState = { enabled: true, ready: false };

window.openCalendarAdminModal = function () {
  if (!calState.isAdmin) { toast('只有總管理員能設定日曆'); return; }
  const dlg = $('calendarAdminModal');
  if (dlg) dlg.style.display = 'flex';
  renderCalendarAdminBtn();
};
window.closeCalendarAdminModal = function () {
  const dlg = $('calendarAdminModal');
  if (dlg) dlg.style.display = 'none';
};
function renderCalendarAdminBtn() {
  const btn = $('calendarAdminToggleBtn');
  if (!btn) return;
  if (!adminState.ready) { btn.textContent = '讀取中…'; btn.disabled = true; return; }
  btn.disabled = false;
  btn.textContent = adminState.enabled ? '✅ 已顯示（點擊關閉）' : '🚫 目前隱藏（點擊開啟）';
  btn.setAttribute('aria-pressed', adminState.enabled ? 'true' : 'false');
}
window.toggleCalendarEnabled = async function () {
  if (!calState.isAdmin) { toast('只有總管理員能設定日曆'); return; }
  const next = !adminState.enabled;
  try {
    await set(ref(db, 'settings/calendarEnabled'), next);
    adminState.enabled = next;
    calState.enabled = next;
    renderCalendarAdminBtn();
    applyCalendarVisibility();
    toast(next ? '✅ 已開啟日曆' : '已關閉日曆');
  } catch (e) {
    console.error(e);
    toast('❌ 設定失敗：' + ((e && e.code) ? e.code : '未知錯誤'));
  }
};

function applyCalendarVisibility() {
  const box = $('calendarBox');
  if (!box) return;
  box.style.display = calState.enabled ? '' : 'none';
}

/* ── 資料訂閱 ─────────────────────────────────────────────────── */
function bindData() {
  /* 開關：settings 公開讀；沒有值時預設顯示 */
  try {
    onValue(ref(db, 'settings/calendarEnabled'), snap => {
      const v = snap.val();
      adminState.enabled = (v === undefined || v === null) ? true : v === true;
      adminState.ready = true;
      calState.enabled = adminState.enabled;
      applyCalendarVisibility();
      renderCalendarAdminBtn();
    }, err => console.warn('日曆開關讀取失敗', err && err.code));
  } catch (e) { console.warn('日曆開關訂閱失敗', e); }

  /* 報名中的活動（openEvents 公開讀） */
  try {
    onValue(ref(db, 'openEvents'), snap => {
      calState.openEvents = snap.val() || {};
      renderCalendar();
    }, err => console.warn('開放活動讀取失敗', err && err.code));
  } catch (e) { console.warn('開放活動訂閱失敗', e); }

  /* 已抽籤的歷史活動（historyRounds 公開讀） */
  try {
    onValue(ref(db, 'historyRounds'), snap => {
      const v = snap.val();
      calState.rounds = Array.isArray(v) ? v : Object.keys(v || {}).map(k => v[k]);
      renderCalendar();
    }, err => console.warn('歷史活動讀取失敗', err && err.code));
  } catch (e) { console.warn('歷史活動訂閱失敗', e); }

  /* 共用標記（settings/calendarMarks，公開讀） */
  try {
    onValue(ref(db, 'settings/calendarMarks'), snap => {
      const v = snap.val();
      calState.marks = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
      renderCalendar();
    }, err => console.warn('共用標記讀取失敗', err && err.code));
  } catch (e) { console.warn('共用標記訂閱失敗', e); }
}

/* 個人標記：members/<uid>/calendarMarks（寫自己的 uid 即可，讀 members 需登入） */
function bindMyMarks(uid) {
  try {
    onValue(ref(db, 'members/' + uid + '/calendarMarks'), snap => {
      calState.myMarks = snap.val() || {};
      renderCalendar();
    }, err => console.warn('個人標記讀取失敗', err && err.code));
  } catch (e) { console.warn('個人標記訂閱失敗', e); }
}

/* ── 啟動 ─────────────────────────────────────────────────────── */
function init() {
  if (calState.ready) return;
  calState.ready = true;
  const now = new Date();
  calState.month = new Date(now.getFullYear(), now.getMonth(), 1);
  calState.selected = ymd(now);
  applyCalendarVisibility();
  bindData();
  renderCalendar();
  renderCalendarAdminBtn();

  onAuthStateChanged(auth, user => {
    if (!user) {
      calState.uid = '';
      calState.myMarks = {};
      calState.isAdmin = false;
      calState.canActivity = false;
      renderCalendar();
      return;
    }
    calState.uid = user.uid;
    bindMyMarks(user.uid);
    /* 是否為總管理員（admins/<uid> = true） */
    get(ref(db, 'admins/' + user.uid)).then(s => {
      calState.isAdmin = s.val() === true;
      renderCalendarDetail();
      renderCalendarAdminBtn();
    }).catch(() => { calState.isAdmin = false; });
    /* 是否有「活動建立」權限（決定標記寫共用還是寫個人） */
    get(ref(db, 'permissions/' + user.uid)).then(s => {
      const p = s.val() || {};
      calState.canActivity = p.activity === true;
      renderCalendarDetail();
    }).catch(() => { calState.canActivity = false; });
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => setTimeout(init, 0));
} else {
  setTimeout(init, 0);
}

/* 自動重畫：日曆的「已結束 / 待開始」是依「現在的時間」算的，
   所以在兩個時間點會變：
     1. 當天中午 12:00 → 當天的活動變「已結束」
     2. 午夜 00:00 → 日期換了，昨天那場維持「已結束」、今天那場變未結束
   使用者把頁面開著不放，就會看到舊狀態卡住不變，所以兩個時間點都要自動重畫。 */
function scheduleMidnightRefresh() {
  const now = new Date();
  /* 下一次重畫：中午 12:00:05 或午夜 00:00:05，取較早的那個 */
  const noonToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), EVENT_END_HOUR, 0, 5);
  const midnightToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  const isNoon = now.getTime() < noonToday.getTime();
  const next = isNoon ? noonToday : midnightToday;
  const delay = next.getTime() - now.getTime();
  setTimeout(() => {
    const n = new Date();
    /* 跨日才把月份拉回本月（使用者若在看別的月份就不打擾）；
       中午重畫只是更新狀態，不動他正在看的月份。 */
    if (!isNoon) {
      calState.month = new Date(n.getFullYear(), n.getMonth(), 1);
    }
    renderCalendar();
    renderCalendarDetail();
    scheduleMidnightRefresh();
  }, delay);
}
/* 只在真的瀏覽器裡掛這個計時器。
   測試環境的 setTimeout 是同步執行的，掛上去會無限遞迴。 */
if (typeof window !== 'undefined' && window.setTimeout && window.document) {
  setTimeout(scheduleMidnightRefresh, 0);
}

window.whitekumaCalendar = {
  render: renderCalendar,
  collectActivities,
  isEnabled: () => calState.enabled,
  adminState
};
