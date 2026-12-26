#!/usr/bin/env node
/*!
 * test_horoscope.mjs — 星座運勢的無瀏覽器測試
 *
 * 兩份資料都要測：
 *   1. scripts/horoscope.json          今日／明日／本週／本月 四種期間
 *   2. scripts/horoscope/daily/*.json   指定日期（點日曆某一天顯示那天的運勢）
 *
 * 面板渲染測試：
 *   - 切換只影響「明細區」，月曆一直可見
 *   - 顯示的運勢跟著「選到的日期」走
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const hzSrc = readFileSync(ROOT + 'scripts/whitekuma_horoscope.js', 'utf8');
const data = JSON.parse(readFileSync(ROOT + 'scripts/horoscope.json', 'utf8'));

let failed = 0;
async function ok(name, fn) {
  try {
    await fn();
    console.log('  ✓', name);
  } catch (e) {
    failed++;
    console.error('  ✗', name, '→', e.message);
    process.exitCode = 1;
  }
}

const SIGN_KEYS = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
  'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];
const PERIOD_KEYS = ['today', 'tomorrow', 'week', 'month'];
const SECTION_KEYS = ['overall', 'love', 'career', 'wealth', 'health'];

const SIMPLIFIED = ['运', '势', '体', '爱', '财', '业', '发', '关', '数', '颜', '银', '戏', '丽', '际', '约'];

function checkTraditional(data, label) {
  const bad = [];
  (function walk(o, p) {
    if (typeof o === 'string') {
      SIMPLIFIED.forEach(ch => { if (o.indexOf(ch) >= 0) bad.push(p + ':' + ch); });
    } else if (Array.isArray(o)) o.forEach((x, i) => walk(x, p + '[' + i + ']'));
    else if (o && typeof o === 'object') Object.keys(o).forEach(k => walk(o[k], p + '.' + k));
  })(data, '');
  assert.strictEqual(bad.length, 0, label + ' 殘留簡體：' + bad.slice(0, 10).join(' '));
}

function checkDay(dayData, label) {
  assert.ok(dayData.signs, label + ' 缺 signs');
  assert.strictEqual(Object.keys(dayData.signs).length, 12, label + ' 星座數量不對');
  SIGN_KEYS.forEach(k => {
    const v = dayData.signs[k];
    assert.ok(v, label + ' 缺 ' + k);
    assert.ok(v.name, label + '.' + k + ' 沒有 name');
    SECTION_KEYS.forEach(s => {
      assert.ok(v[s], label + '.' + k + '.' + s + ' 缺資料');
      assert.ok(v[s].text.length > 10, label + '.' + k + '.' + s + ' 文字太短');
    });
  });
}

/* ── 1. 四種期間的資料 ───────────────────────────────────── */
console.log('\n【四種期間資料結構】');

await ok('有 12 個星座', () => {
  assert.strictEqual(Object.keys(data.signs).length, 12);
  SIGN_KEYS.forEach(k => assert.ok(data.signs[k], '缺少 ' + k));
});

await ok('每個星座都有名稱與四個期間', () => {
  SIGN_KEYS.forEach(k => {
    assert.ok(data.signs[k].name, k + ' 沒有 name');
    PERIOD_KEYS.forEach(p => {
      assert.ok(data.signs[k][p], k + '.' + p + ' 缺資料');
      assert.ok(data.signs[k][p].overall, k + '.' + p + ' 缺綜合運勢');
      assert.ok(data.signs[k][p].overall.text.length > 10, k + '.' + p + ' 綜合運勢太短');
    });
  });
});

await ok('星等分數在 0–5', () => {
  SIGN_KEYS.forEach(k => PERIOD_KEYS.forEach(p => {
    const v = data.signs[k][p];
    SECTION_KEYS.forEach(s => {
      if (!v[s]) return;
      const sc = v[s].score;
      if (sc === null || sc === undefined) return;
      assert.ok(Number.isInteger(sc) && sc >= 0 && sc <= 5,
        k + '.' + p + '.' + s + ' score=' + sc);
    });
  }));
});

await ok('有運勢日期與更新時間', () => {
  assert.ok(data.date, '缺 date');
  assert.ok(data.updatedAt, '缺 updatedAt');
});

await ok('四種期間的文字是繁體', () => checkTraditional(data, 'horoscope.json'));

/* ── 2. 指定日期的資料 ───────────────────────────────────── */
console.log('\n【指定日期資料結構】');

const dailyDir = path.join(ROOT, 'scripts/horoscope/daily');
const dailyFiles = existsSync(dailyDir)
  ? readdirSync(dailyDir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
  : [];

await ok('有指定日期的資料檔', () => {
  assert.ok(dailyFiles.length > 0, 'scripts/horoscope/daily/ 沒有任何日期檔');
});

await ok('每個日期都有 12 星座 × 5 分項', () => {
  dailyFiles.forEach(f => {
    const d = JSON.parse(readFileSync(path.join(dailyDir, f), 'utf8'));
    checkDay(d, f);
  });
});

await ok('指定日期的文字是繁體', () => {
  dailyFiles.forEach(f => {
    const d = JSON.parse(readFileSync(path.join(dailyDir, f), 'utf8'));
    checkTraditional(d, f);
  });
});

await ok('索引 index.json 與實際檔案一致', () => {
  const idxPath = path.join(ROOT, 'scripts/horoscope/index.json');
  assert.ok(existsSync(idxPath), '缺 scripts/horoscope/index.json');
  const idx = JSON.parse(readFileSync(idxPath, 'utf8'));
  assert.strictEqual(idx.count, dailyFiles.length, '索引天數與實際檔案數不符');
  assert.deepStrictEqual(idx.dates, dailyFiles.map(f => f.replace(/\.json$/, '')),
    '索引的日期清單與實際檔案不符');
});

/* ── 3. 面板渲染 ─────────────────────────────────────────── */
console.log('\n【明細區面板渲染】');

const els = {};
function makeEl(id) {
  return {
    id, style: {}, innerHTML: '', textContent: '', value: '',
    setAttribute() { }, getAttribute() { return null; }
  };
}
/* 記錄 document 監聽器，才能測「登入後自動切到星座」 */
const docListeners = {};

const document = {
  readyState: 'complete',
  documentElement: { getAttribute() { return null; }, setAttribute() { } },
  getElementById(id) {
    if (!els[id]) els[id] = makeEl(id);
    return els[id];
  },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); }
};

const localStore = {};
const localStorage = {
  getItem: k => (k in localStore ? localStore[k] : null),
  setItem: (k, v) => { localStore[k] = String(v); },
  removeItem: k => { delete localStore[k]; }
};

/* 模擬 fetch：依 URL 回傳對應的日期資料 */
const dayData = {};
dailyFiles.forEach(f => {
  dayData[f.replace(/\.json$/, '')] = JSON.parse(readFileSync(path.join(dailyDir, f), 'utf8'));
});
const indexData = JSON.parse(readFileSync(path.join(ROOT, 'scripts/horoscope/index.json'), 'utf8'));

const fetchCalls = [];
async function fakeFetch(url) {
  fetchCalls.push(url);
  const m = String(url).match(/scripts\/horoscope\/daily\/(\d{4}-\d{2}-\d{2})\.json/);
  if (m) {
    const d = dayData[m[1]];
    if (!d) return { ok: false, status: 404 };
    return { ok: true, json: async () => d };
  }
  if (String(url).indexOf('scripts/horoscope/index.json') >= 0) {
    return { ok: true, json: async () => indexData };
  }
  return { ok: false, status: 404 };
}

const windowObj = {
  localStorage,
  fetch: fakeFetch,
  /* 日曆模組提供的介面 */
  calCurrentDate: () => windowObj.__selectedDate || '',
  calRenderDetail: () => { windowObj.__detailRendered = (windowObj.__detailRendered || 0) + 1; }
};

const ctx = vm.createContext({
  window: windowObj, document, localStorage,
  console, fetch: fakeFetch,
  setTimeout, clearTimeout, Date, JSON, Math, Number, String, Array, Object, Promise
});
vm.runInContext(hzSrc.replace(/^export .*$/gm, ''), ctx);
const W = ctx.window || windowObj;
const state = () => W.whitekumaHoroscope.state;

await ok('hzSwitchView / hzPickSign / hzRenderForDate 存在', () => {
  assert.strictEqual(typeof W.hzSwitchView, 'function');
  assert.strictEqual(typeof W.hzPickSign, 'function');
  assert.strictEqual(typeof W.hzRenderForDate, 'function');
  assert.strictEqual(typeof W.hzReload, 'function');
});

await ok('預設星座依日期推斷（12/26 → 摩羯座）', () => {
  assert.strictEqual(state().sign, 'capricorn');
});

await ok('切換只影響明細區，月曆一直可見', () => {
  W.hzSwitchView('horoscope');
  assert.strictEqual(state().view, 'horoscope');
  /* 月曆不應該被隱藏（要能點日期） */
  const grid = document.getElementById('calendarGrid');
  const detail = document.getElementById('calendarDetail');
  assert.notStrictEqual(grid.style.display, 'none', '月曆被隱藏了（應該一直可見，要能點日期）');
  assert.notStrictEqual(detail.style.display, 'none', '明細區被隱藏了');
  assert.ok(windowObj.__detailRendered > 0, '沒有呼叫 calRenderDetail');
});

await ok('能渲染指定日期的運勢（12 星座 + 5 分項）', async () => {
  const target = dailyFiles.find(f => f.startsWith('2026-12-28')) || dailyFiles[0];
  const ds = target.replace(/\.json$/, '');
  windowObj.__selectedDate = ds;
  W.hzRenderForDate(ds);
  /* 等載入 */
  for (let i = 0; i < 100; i++) {
    if (state().cache[ds]) break;
    await new Promise(r => setTimeout(r, 10));
  }
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('hz-signs') >= 0, '沒有渲染星座選擇器');
  assert.strictEqual((html.match(/class="hz-sign(?: on)?"/g) || []).length, 12);
  assert.strictEqual((html.match(/class="hz-sec"/g) || []).length, 5);
  assert.ok(html.indexOf(ds) >= 0, '沒有顯示選取的日期');
  assert.ok(html.indexOf('摩羯座') >= 0, '沒有渲染預設星座');
});

await ok('運勢跟著選到的日期走', async () => {
  const dates = dailyFiles.map(f => f.replace(/\.json$/, ''));
  if (dates.length < 2) return;
  const [d1, d2] = dates;
  windowObj.__selectedDate = d1;
  W.hzRenderForDate(d1);
  for (let i = 0; i < 100 && !state().cache[d1]; i++) await new Promise(r => setTimeout(r, 10));
  const h1 = els.calendarDetail.innerHTML;

  windowObj.__selectedDate = d2;
  W.hzRenderForDate(d2);
  for (let i = 0; i < 100 && !state().cache[d2]; i++) await new Promise(r => setTimeout(r, 10));
  const h2 = els.calendarDetail.innerHTML;

  assert.ok(h1.indexOf(d1) >= 0, '第一次沒顯示 ' + d1);
  assert.ok(h2.indexOf(d2) >= 0, '第二次沒顯示 ' + d2);
  assert.ok(h1 !== h2, '換日期後內容沒變');
});

await ok('選星座會更新內容', async () => {
  const ds = dailyFiles[0].replace(/\.json$/, '');
  windowObj.__selectedDate = ds;
  W.hzPickSign('libra');
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('天秤座') >= 0, '沒渲染天秤座');
  assert.ok(html.indexOf('hz-sign on') >= 0, '選取的星座沒有標示');
});

await ok('幸運色／數字／速配有渲染', () => {
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('幸運色') >= 0);
  assert.ok(html.indexOf('幸運數字') >= 0);
  assert.ok(html.indexOf('速配星座') >= 0);
});

await ok('星等有渲染（★／☆）', () => {
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('hz-stars') >= 0);
  assert.ok(html.indexOf('★') >= 0 || html.indexOf('☆') >= 0);
});

await ok('沒有資料的日期顯示提示而不是空白', async () => {
  W.hzRenderForDate('2099-01-01');
  /* 等載入結果回來（索引判定 → 沒有資料） */
  for (let i = 0; i < 100 && !state().cache['2099-01-01']; i++) {
    await new Promise(r => setTimeout(r, 10));
  }
  W.hzRenderForDate('2099-01-01');
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('還沒有星座運勢資料') >= 0, '缺少「沒有資料」的提示');
  assert.ok(html.length > 50, '提示區是空白的');
});

await ok('切回農民曆會還原明細區', () => {
  W.hzSwitchView('almanac');
  assert.strictEqual(state().view, 'almanac');
  assert.ok(windowObj.__detailRendered > 1, '切回時沒有重畫明細區');
});

await ok('選擇會存進 localStorage', () => {
  W.hzPickSign('scorpio');
  assert.strictEqual(localStore['bw-horoscope-sign'], 'scorpio');
  assert.strictEqual(localStore['bw-horoscope-view'], 'almanac');
});

/* ── 生日 → 星座自動對應 ──────────────────────────────────────── */
const profile = {
  loggedIn: false,
  bday: '',
  saved: null
};
windowObj.wkProfile = {
  isLoggedIn: () => profile.loggedIn,
  birthday: () => profile.bday,
  saveBirthday: async (v) => { profile.saved = v; profile.bday = String(v || ''); }
};

await ok('未登入時不顯示生日輸入列', () => {
  profile.loggedIn = false;
  profile.bday = '';
  W.hzSwitchView('horoscope');
  const ds = dailyFiles[0].replace(/\.json$/, '');
  windowObj.__selectedDate = ds;
  W.hzRenderForDate(ds);
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('hz-bday') < 0, '未登入卻顯示生日列');
});

await ok('已登入但未填生日 → 顯示輸入框', () => {
  profile.loggedIn = true;
  profile.bday = '';
  const ds = dailyFiles[0].replace(/\.json$/, '');
  windowObj.__selectedDate = ds;
  W.hzRenderForDate(ds);
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('hz-bday-input') >= 0, '沒有生日輸入框');
  assert.ok(html.indexOf('填生日') >= 0, '沒有提示填生日');
});

await ok('填生日後會自動選到對應星座', async () => {
  /* 1990-05-20 → 金牛座 */
  await W.hzSaveBirthday('1990-05-20');
  assert.strictEqual(profile.saved, '1990-05-20', '生日沒有存起來');
  assert.strictEqual(state().sign, 'taurus', '星座沒有自動切到金牛座');
  const html = els.calendarDetail.innerHTML;
  assert.ok(html.indexOf('金牛座') >= 0, '沒渲染金牛座');
  assert.ok(html.indexOf('hz-sign on') >= 0, '選取的星座沒有標示');
  assert.ok(html.indexOf('1990-05-20') >= 0, '沒有顯示生日');
});

await ok('切到星座模式時會用生日的星座', () => {
  W.hzPickSign('libra');
  assert.strictEqual(state().sign, 'libra');
  W.hzSwitchView('almanac');
  W.hzSwitchView('horoscope');
  assert.strictEqual(state().sign, 'taurus', '切回星座沒有套用生日星座');
});

await ok('生日對應表與日期推斷一致（邊界日）', () => {
  /* 邊界：3/21 牡羊、4/19 牡羊；4/20 金牛 */
  const cases = [
    ['1990-03-21', 'aries'], ['1990-04-19', 'aries'],
    ['1990-04-20', 'taurus'], ['1990-12-22', 'capricorn'],
    ['1990-01-19', 'capricorn'], ['1990-01-20', 'aquarius']
  ];
  for (const [b, want] of cases) {
    profile.bday = b;
    W.hzSwitchView('almanac');
    W.hzSwitchView('horoscope');
    assert.strictEqual(state().sign, want, b + ' 應該是 ' + want);
  }
});

await ok('生日格式不正確不會覆蓋', async () => {
  profile.bday = '1990-05-20';
  const before = profile.saved;
  await W.hzSaveBirthday('abc');
  assert.strictEqual(profile.saved, before, '不正確的生日被存進去了');
});

/* ── 登入後自動切到星座 ──────────────────────────────────────── */
function fireDoc(type, detail) {
  (docListeners[type] || []).forEach(fn => {
    try { fn({ detail }); } catch (e) { /* 測試中忽略單一監聽器例外 */ }
  });
}

await ok('登入後自動切到星座運勢', () => {
  /* 清除「手動選過」旗標，模擬首次登入 */
  delete localStore['bw-horoscope-view-manual'];
  W.hzSwitchView('almanac');
  delete localStore['bw-horoscope-view-manual'];
  assert.strictEqual(state().view, 'almanac');

  profile.loggedIn = true;
  profile.bday = '1990-05-20';
  fireDoc('authready', { user: { uid: 'u1' } });
  assert.strictEqual(state().view, 'horoscope', '登入後沒有自動切到星座');
});

await ok('登入後同時套用生日對應的星座', () => {
  assert.strictEqual(state().sign, 'taurus', '登入後沒有套用生日星座');
});

await ok('手動切過模式後，之後登入不會被強制蓋掉', () => {
  /* 已登入狀態下點農民曆 → 記住手動選擇 */
  W.hzSwitchView('almanac');
  assert.strictEqual(state().view, 'almanac');
  assert.strictEqual(localStore['bw-horoscope-view-manual'], '1', '手動選擇沒有記下來');

  fireDoc('authready', { user: { uid: 'u1' } });
  assert.strictEqual(state().view, 'almanac', '手動選的農民曆被強制蓋掉了');
});

await ok('登出不會動目前的檢視模式', () => {
  W.hzSwitchView('horoscope');
  delete localStore['bw-horoscope-view-manual'];
  fireDoc('authready', { user: null });
  assert.strictEqual(state().view, 'horoscope', '登出後模式被改了');
});

console.log('\n' + (failed ? '❌ 有 ' + failed + ' 個測試失敗' : '✅ 全部通過'));
