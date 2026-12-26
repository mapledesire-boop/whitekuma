#!/usr/bin/env node
/*!
 * test_horoscope.mjs — 星座運勢面板的無瀏覽器測試
 *
 * 檢查：
 *   1. scripts/horoscope.json 的結構完整（12 星座 × 4 期間）
 *   2. 每個分項都有文字，綜合運勢一定有內容
 *   3. 星等分數在 0–5 之間
 *   4. 文字是繁體（不殘留常見簡體字）
 *   5. 面板渲染出正確的星座列、期間籤、五個分項
 *   6. 切換星座／期間／農民曆↔星座 都正常
 */

import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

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

/* ── 1. 資料結構 ──────────────────────────────────────────── */
console.log('\n【星座資料結構】');
const SIGN_KEYS = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo',
  'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];
const PERIOD_KEYS = ['today', 'tomorrow', 'week', 'month'];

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
    ['overall', 'love', 'career', 'wealth', 'health'].forEach(s => {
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

await ok('文字是繁體（不殘留常見簡體字）', () => {
  const SIMPLIFIED = ['运', '势', '体', '爱', '财', '业', '发', '关', '数', '颜', '银', '戏', '丽', '际', '约'];
  const bad = [];
  (function walk(o, path) {
    if (typeof o === 'string') {
      SIMPLIFIED.forEach(ch => { if (o.indexOf(ch) >= 0) bad.push(path + ':' + ch); });
    } else if (Array.isArray(o)) o.forEach((x, i) => walk(x, path + '[' + i + ']'));
    else if (o && typeof o === 'object') Object.keys(o).forEach(k => walk(o[k], path + '.' + k));
  })(data, '');
  assert.strictEqual(bad.length, 0, '殘留簡體：' + bad.slice(0, 10).join(' '));
});

/* ── 2. 面板渲染 ─────────────────────────────────────────── */
console.log('\n【面板渲染】');

const els = {};
function makeEl(id) {
  return {
    id, style: {}, innerHTML: '', textContent: '', value: '',
    setAttribute() { }, getAttribute() { return null; }
  };
}
const document = {
  readyState: 'complete',
  documentElement: { getAttribute() { return null; }, setAttribute() { } },
  getElementById(id) {
    if (!els[id]) els[id] = makeEl(id);
    return els[id];
  },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  addEventListener() { }
};

const localStore = {};
const localStorage = {
  getItem: k => (k in localStore ? localStore[k] : null),
  setItem: (k, v) => { localStore[k] = String(v); },
  removeItem: k => { delete localStore[k]; }
};

const windowObj = {
  localStorage,
  fetch: async () => ({ ok: true, json: async () => data })
};

const ctx = vm.createContext({
  window: windowObj, document, localStorage,
  console, fetch: windowObj.fetch,
  setTimeout, clearTimeout, Date, JSON, Math, Number, String, Array, Object, Promise
});
vm.runInContext(hzSrc.replace(/^export .*$/gm, ''), ctx);
const W = ctx.window || windowObj;
const state = () => W.whitekumaHoroscope.state;

/* 等非同步的資料載入完成 */
async function waitData() {
  for (let i = 0; i < 100; i++) {
    if (state().data) return true;
    if (state().error) return false;
    await new Promise(r => setTimeout(r, 10));
  }
  return false;
}

await ok('hzSwitchView / hzPickSign / hzPickPeriod 存在', () => {
  assert.strictEqual(typeof W.hzSwitchView, 'function');
  assert.strictEqual(typeof W.hzPickSign, 'function');
  assert.strictEqual(typeof W.hzPickPeriod, 'function');
  assert.strictEqual(typeof W.hzReload, 'function');
});

await ok('預設星座依日期推斷（12/26 → 摩羯座）', () => {
  assert.strictEqual(state().sign, 'capricorn');
});

await ok('切到星座版會隱藏月曆、顯示面板', () => {
  W.hzSwitchView('horoscope');
  assert.strictEqual(els.calendarGrid.style.display, 'none');
  assert.strictEqual(els.calendarDetail.style.display, 'none');
  assert.strictEqual(els.horoscopePanel.style.display, '');
});

await ok('資料能載入', async () => {
  const got = await waitData();
  assert.ok(got, '資料沒有載入完成');
  assert.ok(state().data, 'state.data 是空的');
});

await ok('面板內容包含 12 星座、4 期間、5 個分項', () => {
  const html = els.horoscopePanel.innerHTML;
  assert.strictEqual((html.match(/class="hz-sign(?: on)?"/g) || []).length, 12);
  assert.strictEqual((html.match(/class="hz-period(?: on)?"/g) || []).length, 4);
  assert.strictEqual((html.match(/class="hz-sec"/g) || []).length, 5);
  assert.ok(html.indexOf('摩羯座') >= 0, '沒有渲染星座名稱');
});

await ok('選星座會更新內容', () => {
  W.hzPickSign('libra');
  const html = els.horoscopePanel.innerHTML;
  assert.ok(html.indexOf('天秤座') >= 0, '沒渲染天秤座');
  assert.ok(html.indexOf('hz-sign on') >= 0, '選取的星座沒有標示');
});

await ok('選期間會更新內容', () => {
  W.hzPickPeriod('week');
  const html = els.horoscopePanel.innerHTML;
  assert.ok(html.indexOf('hz-period on') >= 0);
  assert.ok(html.indexOf('週整體運勢') >= 0, '本週的運勢文字沒出來');
});

await ok('幸運色／數字／速配有渲染', () => {
  W.hzPickSign('libra');
  W.hzPickPeriod('today');
  const html = els.horoscopePanel.innerHTML;
  assert.ok(html.indexOf('幸運色') >= 0);
  assert.ok(html.indexOf('幸運數字') >= 0);
  assert.ok(html.indexOf('速配星座') >= 0);
});

await ok('星等有渲染（★／☆）', () => {
  const html = els.horoscopePanel.innerHTML;
  assert.ok(html.indexOf('hz-stars') >= 0);
  assert.ok(html.indexOf('★') >= 0 || html.indexOf('☆') >= 0);
});

await ok('切回農民曆會還原月曆、隱藏星座面板', () => {
  W.hzSwitchView('almanac');
  assert.strictEqual(els.calendarGrid.style.display, '');
  assert.strictEqual(els.calendarDetail.style.display, '');
  assert.strictEqual(els.horoscopePanel.style.display, 'none');
});

await ok('再切回星座版仍顯示內容（資料已載入時不空白）', () => {
  W.hzSwitchView('horoscope');
  const html = els.horoscopePanel.innerHTML;
  assert.ok(html.length > 500, '切回來面板是空白的');
  assert.ok(html.indexOf('hz-signs') >= 0);
});

await ok('選擇會存進 localStorage', () => {
  W.hzPickSign('scorpio');
  W.hzPickPeriod('month');
  assert.strictEqual(localStore['bw-horoscope-sign'], 'scorpio');
  assert.strictEqual(localStore['bw-horoscope-period'], 'month');
  assert.strictEqual(localStore['bw-horoscope-view'], 'horoscope');
});

console.log('\n' + (failed ? '❌ 有 ' + failed + ' 個測試失敗' : '✅ 全部通過'));
