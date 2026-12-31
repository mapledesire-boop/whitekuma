/* 測試「求神問卜（AI 神諭）」的額度／輪替邏輯（不依賴瀏覽器、不呼叫網路） */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const s = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

/* 抽出函式 */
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

/* 假的 localStorage */
function makeStore() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    get length() { return m.size; },
    key: i => Array.from(m.keys())[i] ?? null,
  };
}

/* 把 index.html 裡的 oracle 區塊抽出來跑 */
const code = [
  "const ORACLE_SEED_KEY = 'oracleQuota';",
  "const ORACLE_PER_PERSONA_PER_DAY = 3;",
  /* 直接從 HTML 抽出 PERSONAS 陣列 */
  (() => {
    const start = s.indexOf('const ORACLE_PERSONAS = [');
    const end = s.indexOf('];', start) + 2;
    if (start < 0) throw new Error('PERSONAS not found');
    return s.slice(start, end);
  })(),
  grab('oracleToday'),
  grab('oracleUid'),
  grab('oracleStoreKey'),
  grab('oraclePersonaUsed'),
  grab('oraclePersonaBump'),
  grab('oraclePersonaLastUsed'),
  grab('oraclePersonaTouch'),
  grab('oraclePruneOld'),
  grab('oraclePickPersona'),
  grab('oracleTotalUsed'),
  '',
  'export { ORACLE_PERSONAS, ORACLE_PER_PERSONA_PER_DAY, oracleToday, oracleUid, oracleStoreKey,',
  '  oraclePersonaUsed, oraclePersonaBump, oraclePersonaLastUsed, oraclePersonaTouch,',
  '  oraclePruneOld, oraclePickPersona, oracleTotalUsed };',
].join('\n');

/* ---------- 測試框架 ---------- */
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg); }
}
function eq(a, b, msg) { ok(a === b, msg + ' (got: ' + JSON.stringify(a) + ') '); }

/* ---------- 跑測試 ---------- */
let seq = 0;
async function loadModule() {
  /* 寫成暫存檔再 import，避免 data: URL 被快取（每次都拿到新的 module instance） */
  const f = path.join(os.tmpdir(), 'oracle_test_' + (process.pid) + '_' + (seq++) + '.mjs');
  fs.writeFileSync(f, code, 'utf8');
  try { return await import(f); }
  finally { try { fs.unlinkSync(f); } catch (e) { } }
}

async function main() {
  const store = makeStore();
  globalThis.localStorage = store;
  globalThis.authState = { user: null };

  const mod = await loadModule();

  console.log('\n【1】神明清單');
  ok(Array.isArray(mod.ORACLE_PERSONAS) && mod.ORACLE_PERSONAS.length >= 4,
    '至少 4 位神明（實得 ' + mod.ORACLE_PERSONAS.length + '）');
  ok(mod.ORACLE_PERSONAS.every(p => p.id && p.name && p.emoji && p.system && p.model),
    '每位神明都有 id/name/emoji/system/model');
  ok(new Set(mod.ORACLE_PERSONAS.map(p => p.id)).size === mod.ORACLE_PERSONAS.length,
    '神明 id 不重複');
  ok(mod.ORACLE_PERSONAS.every(p => ['openai-fast', 'openai'].includes(p.model)),
    '神明只用免鑰可用的 model');

  console.log('\n【2】日期與 uid');
  const today = mod.oracleToday();
  ok(/^\d{4}-\d{2}-\d{2}$/.test(today), 'oracleToday 回傳 YYYY-MM-DD（' + today + '）');
  eq(mod.oracleUid(), 'anon', '未登入時 uid 為 anon');

  console.log('\n【3】額度計算');
  eq(mod.oraclePersonaUsed('tudi', today), 0, '一開始用量為 0');
  eq(mod.oraclePersonaBump('tudi'), 1, '第一次 bump → 1');
  eq(mod.oraclePersonaBump('tudi'), 2, '第二次 bump → 2');
  eq(mod.oraclePersonaBump('tudi'), 3, '第三次 bump → 3');
  eq(mod.oraclePersonaUsed('tudi', today), 3, '用量記住為 3');
  eq(mod.oraclePersonaBump('tudi'), 4, '超過上限仍會累加（呼叫端擋）');

  console.log('\n【4】額度用完 → 自動換下一位上線');
  /* 換一個全新的 store，讓計數從零開始 */
  const store4 = makeStore();
  globalThis.localStorage = store4;
  /* 讓所有神明都用到上限 */
  for (const p of mod.ORACLE_PERSONAS) {
    while (mod.oraclePersonaUsed(p.id, today) < mod.ORACLE_PER_PERSONA_PER_DAY) {
      mod.oraclePersonaBump(p.id);
    }
  }
  eq(mod.oraclePickPersona(), null, '全部用完 → pickPersona 回傳 null');
  eq(mod.oracleTotalUsed(today), mod.ORACLE_PERSONAS.length * mod.ORACLE_PER_PERSONA_PER_DAY,
    '總用量等於上限總和');
  /* 回到原本的 store，給後面的測試用 */
  globalThis.localStorage = store;

  console.log('\n【5】換人上線：清掉一位的額度 → 立刻有人可上線');
  store.removeItem(mod.oracleStoreKey('tudi', today));
  const picked = mod.oraclePickPersona();
  ok(picked && picked.id === 'tudi', '清掉土地公額度後 → 輪到土地公（實得 ' + (picked && picked.id) + '）');

  console.log('\n【6】輪替順序：用得少 → 最久沒用到');
  globalThis.localStorage = makeStore();
  const mod2 = await loadModule();
  const p1 = mod2.oraclePickPersona();
  ok(p1, '第一位應該有人可以上線');
  mod2.oraclePersonaTouch(p1.id);
  mod2.oraclePersonaBump(p1.id);
  const p2 = mod2.oraclePickPersona();
  ok(p2 && p2.id !== p1.id, '問過一次後，換另一位上線（' + p1.id + ' → ' + (p2 && p2.id) + '）');

  console.log('\n【7】使用者隔離');
  globalThis.localStorage = makeStore();
  const modA = await loadModule();
  modA.oraclePersonaBump('tudi');
  eq(modA.oraclePersonaUsed('tudi', today), 1, '使用者 A 已用 1 次');
  /* 換成使用者 B */
  globalThis.authState = { user: { uid: 'user-B' } };
  globalThis.localStorage = makeStore();
  const modB = await loadModule();
  eq(modB.oraclePersonaUsed('tudi', today), 0, '使用者 B 的額度是獨立的（0）');
  eq(modB.oracleUid(), 'user-B', '使用者 B 的 uid 正確');

  console.log('\n【8】舊資料清理（不動別人的、不動未來日期）');
  globalThis.localStorage = makeStore();
  globalThis.authState = { user: { uid: 'user-C' } };
  const modC = await loadModule();
  const storeC = globalThis.localStorage;
  const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const future = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  storeC.setItem(modC.oracleStoreKey('tudi', y), '2');
  storeC.setItem(modC.oracleStoreKey('cat', y), '1');
  storeC.setItem(modC.oracleStoreKey('tudi', future), '1');
  storeC.setItem('oracleQuota/other-user/' + y + '/tudi', '5');
  storeC.setItem('oracleQuota/user-C/' + today + '/tudi', '1');
  modC.oraclePruneOld();
  eq(storeC.getItem(modC.oracleStoreKey('tudi', y)), null, '自己昨天的紀錄被清掉');
  eq(storeC.getItem(modC.oracleStoreKey('cat', y)), null, '自己前天的紀錄也被清掉');
  ok(storeC.getItem(modC.oracleStoreKey('tudi', future)) !== null, '未來日期不動');
  ok(storeC.getItem('oracleQuota/other-user/' + y + '/tudi') !== null, '別人的資料不動');
  ok(storeC.getItem(modC.oracleStoreKey('tudi', today)) !== null, '今天的紀錄不動');

  console.log('\n【9】上線前的靜態檢查');
  ok(s.includes('window.openOracleModal = function'), 'openOracleModal 已定義');
  ok(s.includes('window.closeOracleModal = function'), 'closeOracleModal 已定義');
  ok(s.includes('window.askOracle = async function'), 'askOracle 已定義');
  ok(s.includes('id="oracleModal"'), 'oracleModal 元素存在');
  ok(s.includes('id="oracleBox"'), 'oracleBox 入口存在');
  ok(s.includes('text.pollinations.ai'), '呼叫 Pollinations 免鑰端點');
  ok(s.includes("'Content-Type': 'application/json'"), '帶 Content-Type header');
  /* 確認沒把 key 寫進前端（這是免鑰端點，不該有 apiKey） */
  ok(!/text\.pollinations\.ai[\s\S]{0,200}apiKey/i.test(s), 'Pollinations 呼叫沒帶 apiKey（免鑰）');

  console.log('\n【10】前端錯誤處理');
  ok(s.includes('FREE_LIMIT'), '有處理 FREE_LIMIT（額度用盡）');
  ok(s.includes('oracleWait'), '有記錄建議等待秒數');
  ok(s.includes('AbortController'), '有逾時中止');
  ok(s.includes('res.status === 402'), 'HTTP 402 也當作額度用盡');
  ok(s.includes('/Retry after\\s*(\\d+)\\s*s/i'), '會從錯誤訊息裡解析出剩餘秒數');
  ok(s.includes('oracleScheduleRetry'), '有自動重試排程');
  ok(s.includes('oracleRetryTimer'), '有計時器避免重複排程');
  ok(s.includes('clearTimeout(oracleRetryTimer)'), '關閉視窗會取消自動重試');

  console.log('\n────────────────────────');
  console.log('通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
  if (fail > 0) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
