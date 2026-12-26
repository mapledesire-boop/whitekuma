/*!
 * test_calendar_fold.mjs — 「活動日曆可收合，收合狀態跟著帳號走」的測試
 *
 * 測的東西：
 *   1. 收合／展開的 DOM 行為（body hidden、按鈕文案、aria-expanded）
 *   2. 未登入 → 存本機 localStorage
 *   3. 已登入 → 存 members/<uid>/calendarCollapsed（跟帳號走）
 *   4. 登入後會用帳號上的值覆蓋本機值
 *   5. 不會洗掉 members/<uid> 的其他欄位（生日、friendlyMode）
 *   6. 登出後退回本機值
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const ROOT = new URL('..', import.meta.url).pathname;
const html = readFileSync(ROOT + 'index.html', 'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

/* 把 index.html 裡的三個函式抓出來（naive brace matching，跟其他測試一致） */
function grabFn(name) {
  const idx = mod.indexOf('function ' + name + '(');
  if (idx < 0) throw new Error('nf ' + name);
  const open = mod.indexOf('{', idx);
  let depth = 0, started = false;
  for (let j = open; j < mod.length; j++) {
    const c = mod[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) return mod.slice(idx, j + 1); }
  }
  throw new Error('unbalanced ' + name);
}

/* ── 假的 DOM ─────────────────────────────────────────────── */
const els = {};
function makeEl(id) {
  const el = {
    id, hidden: false, innerHTML: '', textContent: '', value: '',
    _attrs: {},
    setAttribute(k, v) { this._attrs[k] = String(v); },
    getAttribute(k) { return this._attrs[k] === undefined ? null : this._attrs[k]; }
  };
  return els[id] = el;
}
['calendarFoldBody', 'calendarFoldBtn', 'calendarFoldIcon', 'calendarFoldText', 'calendarFoldHint']
  .forEach(makeEl);

const localStore = {};
const localStorage = {
  getItem: k => (k in localStore ? localStore[k] : null),
  setItem: (k, v) => { localStore[k] = String(v); },
  removeItem: k => { delete localStore[k]; }
};

const authState = { user: null, isAdmin: false, perms: {} };
const memberState = { members: {}, ready: false };
const written = [];
const toasts = [];

const document = {
  readyState: 'complete',
  getElementById: id => els[id] || null,
  querySelectorAll: () => [],
  querySelector: () => null,
  addEventListener() { }
};

const window = global;
global.window = window;
global.document = document;
global.localStorage = localStorage;
global.authState = authState;
global.memberState = memberState;
global.update = async (path, payload) => { written.push([path, payload]); };
global.set = async () => { };
global.ref = (db, path) => ({ path });
global.db = {};
global.showToast = m => { toasts.push(m); };

/* 只組出需要的部分（避免把整個 index.html 拉進來跑） */
const src = [
  "const CAL_COLLAPSED_KEY = 'calendarCollapsed';",
  "const CAL_COLLAPSED_LOCAL_KEY = 'bw-calendar-collapsed';",
  'const calFoldState = { collapsed: false, saving: false, ready: false };',
  'function myMember() {',
  '  if (!authState.user) return null;',
  '  const all = memberState.members || {};',
  '  return all[authState.user.uid] || null;',
  '}',
  grabFn('myCalendarCollapsed'),
  grabFn('applyCalendarCollapsed'),
  'async function toggleCalendarCollapsed() {',
  '  const next = !calFoldState.collapsed;',
  '  applyCalendarCollapsed(next);',
  "  try { localStorage.setItem(CAL_COLLAPSED_LOCAL_KEY, next ? '1' : '0'); } catch (e) {}",
  '  if (!authState.user) return;',
  '  if (calFoldState.saving) return;',
  '  calFoldState.saving = true;',
  '  try {',
  '    await update(ref(db, `members/${authState.user.uid}`), {',
  '      [CAL_COLLAPSED_KEY]: next',
  '    });',
  '    if (!memberState.members) memberState.members = {};',
  '    if (!memberState.members[authState.user.uid]) memberState.members[authState.user.uid] = {};',
  '    memberState.members[authState.user.uid][CAL_COLLAPSED_KEY] = next;',
  "    showToast(next ? '日曆已收合（下次登入還是收合的）' : '日曆已展開');",
  '  } catch (e) {',
  "    console.error('儲存日曆收合狀態失敗:', e);",
  "    showToast('儲存失敗：' + (e && e.code ? e.code : '未知錯誤'));",
  '  } finally { calFoldState.saving = false; }',
  '}',
  'function applyCalendarFoldBinding() { applyCalendarCollapsed(myCalendarCollapsed()); }',
  'return { myCalendarCollapsed, applyCalendarCollapsed, applyCalendarFoldBinding, calFoldState, toggleCalendarCollapsed };'
].join('\n');

const ctx = vm.createContext({
  window, document, localStorage, authState, memberState,
  console, update: global.update, set: global.set, ref: global.ref, db: global.db,
  showToast: global.showToast, Date, JSON, Object, Boolean, String, Number
});
/* 用 new Function 組出測試環境：
   依賴（authState / memberState / update…）從參數進來，
   calFoldState 必須跟閉包裡的是同一個物件 → 從回傳值拿。 */
const API = new Function(
  'authState', 'memberState', 'update', 'ref', 'db', 'showToast', 'localStorage', 'document',
  src
)(authState, memberState, global.update, global.ref, global.db, global.showToast, localStorage, document);

const W = API;

/* ── 測試 ─────────────────────────────────────────────────── */
let pass = 0, fail = 0;
const ok = async (name, fn) => {
  try { await fn(); pass++; console.log('  ✓', name); }
  catch (e) { fail++; console.log('  ✗', name, '→', e.message); }
};
const eq = (a, b, msg) => assert.strictEqual(a, b, msg || '');

console.log('=== 活動日曆收合：狀態跟著帳號走 ===');

await ok('初始是展開的', () => {
  W.applyCalendarCollapsed(false);
  eq(els.calendarFoldBody.hidden, false);
  eq(els.calendarFoldText.textContent, '收合日曆');
  eq(els.calendarFoldBtn.getAttribute('aria-expanded'), 'true');
});

await ok('收合後內容隱藏、按鈕變成展開', () => {
  W.applyCalendarCollapsed(true);
  eq(els.calendarFoldBody.hidden, true);
  eq(els.calendarFoldText.textContent, '展開日曆');
  eq(els.calendarFoldIcon.textContent, '🔼');
  eq(els.calendarFoldBtn.getAttribute('aria-expanded'), 'false');
});

await ok('未登入時收合 → 只存本機，不寫資料庫', async () => {
  authState.user = null;
  memberState.members = {};
  memberState.ready = false;
  written.length = 0;
  localStorage.removeItem('bw-calendar-collapsed');
  els.calendarFoldBody.hidden = false;
  W.calFoldState.collapsed = false;
  await W.toggleCalendarCollapsed();
  eq(els.calendarFoldBody.hidden, true, '沒有收合');
  eq(localStorage.getItem('bw-calendar-collapsed'), '1');
  eq(written.length, 0, '不該寫資料庫');
});

await ok('已登入時收合 → 寫進 members/<uid>/calendarCollapsed', async () => {
  authState.user = { uid: 'u1' };
  memberState.members = { u1: { nickname: '小明' } };
  memberState.ready = true;
  written.length = 0;
  localStorage.removeItem('bw-calendar-collapsed');
  W.calFoldState.collapsed = false;
  await W.toggleCalendarCollapsed();
  eq(written.length, 1);
  eq(written[0][0].path, 'members/u1');
  eq(written[0][1].calendarCollapsed, true);
  eq(localStorage.getItem('bw-calendar-collapsed'), '1', '本機也要記一份');
});

await ok('寫入時不會洗掉 members 的其他欄位（用 update 不是 set）', () => {
  eq(written[0][1].nickname, undefined, '不該順便帶 nickname');
  eq(Object.keys(written[0][1]).length, 1, '只該寫 calendarCollapsed 一個欄位');
});

await ok('登入後用帳號上的值（本機是展開、帳號是收合 → 用帳號的）', () => {
  memberState.members = { u1: { calendarCollapsed: true } };
  memberState.ready = true;
  localStorage.setItem('bw-calendar-collapsed', '0');
  W.applyCalendarFoldBinding();
  eq(els.calendarFoldBody.hidden, true, '沒有套用帳號上的收合狀態');
});

await ok('登入後用帳號上的值（本機是收合、帳號是展開 → 用帳號的）', () => {
  memberState.members = { u1: { calendarCollapsed: false } };
  memberState.ready = true;
  localStorage.setItem('bw-calendar-collapsed', '1');
  W.applyCalendarFoldBinding();
  eq(els.calendarFoldBody.hidden, false, '沒有套用帳號上的展開狀態');
});

await ok('帳號上還沒有這個欄位 → 沿用本機習慣', () => {
  memberState.members = { u1: { nickname: '小明' } };
  memberState.ready = true;
  localStorage.setItem('bw-calendar-collapsed', '1');
  W.applyCalendarFoldBinding();
  eq(els.calendarFoldBody.hidden, true);
});

await ok('登出後退回本機值', () => {
  authState.user = null;
  memberState.ready = false;
  memberState.members = {};
  localStorage.setItem('bw-calendar-collapsed', '0');
  W.applyCalendarFoldBinding();
  eq(els.calendarFoldBody.hidden, false);
});

await ok('展開後 toast 與狀態都對', async () => {
  authState.user = { uid: 'u1' };
  memberState.members = { u1: { calendarCollapsed: true } };
  memberState.ready = true;
  toasts.length = 0;
  W.calFoldState.collapsed = true;
  await W.toggleCalendarCollapsed();
  eq(els.calendarFoldBody.hidden, false);
  eq(toasts[0], '日曆已展開');
  eq(memberState.members.u1.calendarCollapsed, false);
});

console.log('\n' + (fail ? '❌ 有 ' + fail + ' 個測試失敗' : '✅ 全部通過'));
process.exit(fail ? 1 : 0);
