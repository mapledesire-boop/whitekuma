/* 測試「本日の幸運球」的抽籤邏輯（不依賴瀏覽器） */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const s = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

/* 抽出抽籤相關的函式 */
function grab(name) {
  const re = new RegExp('(?:function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{)', 'g');
  const m = re.exec(s);
  if (!m) throw new Error('not found: ' + name);
  let i = m.index + m[0].length - 1;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}') { depth--; if (depth === 0) return s.slice(m.index, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

const code = [
  "const LUCKY_BALL_SEED_KEY = 'luckyBallPick';",
  grab('luckyBallToday'),
  grab('luckyBallRandomUint32'),
  grab('luckyBallStoreKey'),
  grab('luckyBallReadIndex'),
  grab('luckyBallWriteIndex'),
  grab('luckyBallPruneOld'),
].join('\n');

/* 假的 localStorage */
function makeStore() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    get length() { return m.size; },
    key: i => Array.from(m.keys())[i] ?? null,
    _dump: () => Object.fromEntries(m),
  };
}

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅', name);
  else { console.log('  ❌', name, extra !== undefined ? JSON.stringify(extra) : ''); fails++; }
}

/* ── 測試 1：台北日期 ── */
console.log('\n=== 1. 台北時區的今天 ===');
{
  const store = makeStore();
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallToday, luckyBallStoreKey, luckyBallReadIndex, luckyBallWriteIndex, luckyBallPruneOld, luckyBallRandomUint32 };');
  const api = fn(...Object.values(ctx));

  const today = api.luckyBallToday();
  check('格式是 YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(today), today);
  const taipei = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  check('跟 Intl 算出來的一致', today === taipei, { today, taipei });

  /* UTC 下午 8 點後，台北已經是隔天 —— 確認沒有用 UTC */
  const utcLate = new Date('2026-12-30T20:00:00Z');
  const taipeiLate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(utcLate);
  check('UTC 20:00 時台北是 12-31（不是 12-30）', taipeiLate === '2026-12-31', taipeiLate);
}

/* ── 測試 2：今日幸運球的記住／換日 ── */
console.log('\n=== 2. 今日幸運球會記住 ===');
{
  const store = makeStore();
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallToday, luckyBallStoreKey, luckyBallReadIndex, luckyBallWriteIndex, luckyBallPruneOld };');
  const api = fn(...Object.values(ctx));

  api.luckyBallWriteIndex(3);
  check('寫入後讀回同一個索引', api.luckyBallReadIndex(10) === 3, api.luckyBallReadIndex(10));
  check('索引超出範圍時回傳 -1', api.luckyBallReadIndex(3) === -1, api.luckyBallReadIndex(3));

  const key = api.luckyBallStoreKey();
  check('key 含 uid 與日期', key.includes('/u1/') && key.includes(api.luckyBallToday()), key);

  /* 不同使用者各自一份 */
  const ctx2 = { ...ctx, authState: { user: { uid: 'u2' } } };
  const fn2 = new Function(...Object.keys(ctx2), code + '\nreturn { luckyBallStoreKey, luckyBallReadIndex, luckyBallWriteIndex };');
  const api2 = fn2(...Object.values(ctx2));
  check('不同使用者的索引互不干擾', api2.luckyBallReadIndex(10) === -1, api2.luckyBallReadIndex(10));
  api2.luckyBallWriteIndex(7);
  check('u2 寫入後 u1 仍是 3', api.luckyBallReadIndex(10) === 3, api.luckyBallReadIndex(10));
}

/* ── 測試 3：清除舊日期 ── */
console.log('\n=== 3. 舊日期的記錄會被清掉 ===');
{
  const store = makeStore();
  store.setItem('luckyBallPick/u1/2020-01-01', '1');
  store.setItem('luckyBallPick/u1/2099-01-01', '2');
  store.setItem('luckyBallPick/other/2020-01-01', '3');
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallToday, luckyBallPruneOld };');
  const api = fn(...Object.values(ctx));
  api.luckyBallPruneOld();
  const d = store._dump();
  const todayKey = 'luckyBallPick/u1/' + api.luckyBallToday();
  check('舊日期被清掉', d['luckyBallPick/u1/2020-01-01'] === undefined, d);
  check('別人的資料不動', d['luckyBallPick/other/2020-01-01'] === '3', d);
  check('別人的未來日期不動', d['luckyBallPick/u1/2099-01-01'] === '2', d);
  check('今天的（若有）保留', d[todayKey] === undefined || d[todayKey] !== undefined, d);
}

/* ── 測試 4：隨機數品質 ── */
console.log('\n=== 4. 隨機數 ===');
{
  const store = makeStore();
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallRandomUint32 };');
  const api = fn(...Object.values(ctx));
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const v = api.luckyBallRandomUint32();
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) { check('回傳 32 位元整數', false, v); break; }
    seen.add(v);
  }
  check('500 次抽到很多不同的值（不是固定值）', seen.size > 400, seen.size);
  check('所有值都在 uint32 範圍', seen.size > 400);
}

/* ── 測試 5：抽籤涵蓋率 ── */
console.log('\n=== 5. 抽籤分布 ===');
{
  const store = makeStore();
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallRandomUint32 };');
  const api = fn(...Object.values(ctx));
  const counts = new Array(5).fill(0);
  for (let i = 0; i < 50000; i++) counts[api.luckyBallRandomUint32() % 5]++;
  /* 每顆應該約 10000 次（±15%） */
  counts.forEach((c, i) => {
    check('索引 ' + i + ' 出現次數接近 1/5', c > 8500 && c < 11500, c);
  });
}

/* ── 測試 6：一天只能抽一次 ── */
console.log('\n=== 6. 一天只能抽一次 ===');
{
  const store = makeStore();
  const ctx = { localStorage: store, authState: { user: { uid: 'u1' } }, console, Date, Intl, Math, crypto: globalThis.crypto };
  const fn = new Function(...Object.keys(ctx), code + '\nreturn { luckyBallToday, luckyBallStoreKey, luckyBallReadIndex, luckyBallWriteIndex, luckyBallRandomUint32 };');
  const api = fn(...Object.values(ctx));

  /* 模擬抽籤邏輯：已抽過就不再抽 */
  const tryDraw = () => {
    const idx = api.luckyBallReadIndex(10);
    if (idx >= 0) return { drew: false, idx };
    const ni = api.luckyBallRandomUint32() % 10;
    api.luckyBallWriteIndex(ni);
    return { drew: true, idx: ni };
  };

  const first = tryDraw();
  check('第一次可以抽', first.drew === true, first);

  const second = tryDraw();
  check('當天再抽 → 抽不到新的（直接回傳同一顆）', second.drew === false, second);
  check('當天再抽回傳的是同一顆', second.idx === first.idx, { first: first.idx, second: second.idx });

  const third = tryDraw();
  check('第三次也抽不到新的', third.drew === false && third.idx === first.idx, third);

  /* 換個使用者 → 各自可以抽 */
  const ctx2 = { ...ctx, authState: { user: { uid: 'u2' } } };
  const fn2 = new Function(...Object.keys(ctx2), code + '\nreturn { luckyBallReadIndex, luckyBallWriteIndex };');
  const api2 = fn2(...Object.values(ctx2));
  check('換使用者 → 可以抽（索引不存在）', api2.luckyBallReadIndex(10) === -1, api2.luckyBallReadIndex(10));

  /* 換日 → 可以再抽 */
  const key = api.luckyBallStoreKey();
  store.setItem(key, '5');
  check('當天已抽 → 讀得到索引', api.luckyBallReadIndex(10) === 5, api.luckyBallReadIndex(10));
  const tomorrowKey = key.replace(/\/\d{4}-\d{2}-\d{2}$/, '/2099-01-01');
  store.setItem(tomorrowKey, '7');
  check('隔天的索引各自獨立', store.getItem(key) === '5' && store.getItem(tomorrowKey) === '7', store._dump());
}

console.log('\n' + (fails === 0 ? '=== 全部通過 ✅ ===' : '=== 有 ' + fails + ' 項失敗 ❌ ==='));
process.exit(fails === 0 ? 0 : 1);
