/* 測試「求神問卜（AI 神諭）」的額度／輪替邏輯（不依賴瀏覽器、不呼叫網路） */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const s = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
/* AI provider 鏈的規則（錯誤分類、額度判斷）在這個模組裡，
   前端與測試共用同一份，避免兩邊漂移。 */
const provSrc = fs.readFileSync(path.join(__dirname, 'scripts', 'ai_provider_src.mjs'), 'utf8');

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
  "const ORACLE_PER_PERSONA_PER_DAY = 1;",
  "const ORACLE_TOTAL_PER_DAY = 3;",
  /* 後台設定狀態（預設值） */
  "const oracleAdminState = { dailyLimit: 3, ratioSheng: 6, ratioXiao: 3, ratioYin: 1, globalEnabled: true, ready: false };",
  "function oracleDailyLimit(){ const n = parseInt(oracleAdminState.dailyLimit,10); return (Number.isFinite(n)&&n>0)?n:3; }",
  "function oraclePerPersonaLimit(){ return Math.max(1, Math.min(oracleDailyLimit(), ORACLE_PERSONAS.length)); }",
  "const ORACLE_XIAO_PERSONA_ID = 'african';",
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
  grab('oracleLastPersonaId'),
  grab('oracleSetLastPersonaId'),
  grab('oracleUsageCached'),
  grab('oracleUsageCacheSet'),
  grab('oracleUsageLocalKey'),
  grab('oracleUsagePath'),
  grab('oracleTotalUsed'),
  grab('oracleRemaining'),
  grab('oracleOutOfQuota'),
  grab('oracleDrawKind'),
  grab('oraclePersonaForKind'),
  '',
  'export { ORACLE_PERSONAS, ORACLE_PER_PERSONA_PER_DAY, ORACLE_TOTAL_PER_DAY, oracleToday, oracleUid, oracleStoreKey,',
  '  oraclePersonaUsed, oraclePersonaBump, oraclePersonaLastUsed, oraclePersonaTouch,',
  '  oraclePruneOld, oraclePickPersona, oracleTotalUsed, oracleRemaining, oracleOutOfQuota,',
  '  oracleDrawKind, oraclePersonaForKind, oracleLastPersonaId, oracleSetLastPersonaId,',
  '  oracleUsageCached, oracleUsageCacheSet, oracleUsagePath };',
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
  ok(mod.ORACLE_PERSONAS.every(p => p.id && p.name && p.system && p.model),
    '每位神明都有 id/name/system/model');
  ok(mod.ORACLE_PERSONAS.every(p => !p.emoji),
    '神明不帶 emoji（使用者需求：只顯示文字）');
  ok(mod.ORACLE_PERSONAS.length === 5,
    '共 5 位神明（實得 ' + mod.ORACLE_PERSONAS.length + '）');
  ok(mod.ORACLE_PERSONAS.map(p => p.name).includes('張半仙'),
    '籤王已改名為「張半仙」');
  ok(mod.ORACLE_PERSONAS.map(p => p.name).includes('非洲仙翁'),
    '新增「非洲仙翁」');
  ok(!mod.ORACLE_PERSONAS.map(p => p.name).includes('籤王'),
    '已沒有「籤王」這個名稱');
  ok(!mod.ORACLE_PERSONAS.map(p => p.name).includes('貓咪算命師'),
    '已移除貓咪算命師');
  ok(!mod.ORACLE_PERSONAS.map(p => p.name).includes('月老'),
    '已移除月老');
  const african = mod.ORACLE_PERSONAS.find(p => p.id === 'african');
  ok(african && /日常白話|閒聊|聊天/.test(african.system),
    '非洲仙翁的定位是一般日常對話（非占卜）');
  ok(african && !/籤詩/.test(african.system.split('不要寫籤詩')[0] || ''),
    '非洲仙翁的 system 沒有要求寫籤詩');
  const zbx = mod.ORACLE_PERSONAS.find(p => p.id === 'qianwang');
  ok(zbx && /張半仙/.test(zbx.system),
    '張半仙的 prompt 裡也用新名字（回答內文會自稱張半仙）');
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

  console.log('\n【4】總額度：每人每天 3 次（使用者需求 2026-12-31）');
  eq(mod.ORACLE_TOTAL_PER_DAY, 3, '每天總上限是 3 次');
  /* 換一個全新的 store，讓計數從零開始 */
  const store4 = makeStore();
  globalThis.localStorage = store4;
  const mod4 = await loadModule();
  eq(mod4.oracleTotalUsed(today), 0, '一開始總用量為 0');
  eq(mod4.oracleRemaining(today), 3, '一開始剩 3 次');
  eq(mod4.oracleOutOfQuota(today), false, '一開始還有額度');

  /* 問 3 次（每次記一次用量） */
  const asked = [];
  for (let i = 0; i < 3; i++) {
    const p = mod4.oraclePickPersona();
    ok(p, '第 ' + (i + 1) + ' 次應該有人能上線');
    asked.push(p.id);
    mod4.oracleUsageCacheSet('anon', today, i + 1);
  }
  eq(mod4.oracleTotalUsed(today), 3, '問 3 次後總用量 = 3');
  eq(mod4.oracleRemaining(today), 0, '問 3 次後剩 0 次');
  eq(mod4.oracleOutOfQuota(today), true, '問 3 次後額度用完');
  eq(mod4.oraclePickPersona(), null, '額度用完 → pickPersona 回傳 null');
  ok(asked.length === 3, '抽了 3 位神明：' + asked.join(','));

  console.log('\n【5】超過 3 次 → 不發請求、也不計次');
  const store5 = makeStore();
  globalThis.localStorage = store5;
  const mod5 = await loadModule();
  /* 把總用量灌到 3 */
  mod5.oracleUsageCacheSet('anon', today, 3);
  eq(mod5.oracleOutOfQuota(today), true, '總用量 3 → 額度用完');
  eq(mod5.oraclePickPersona(), null, '不再挑神明');
  const before5 = mod5.oracleTotalUsed(today);
  ok(mod5.oraclePickPersona() === null, '持續點擊也不會發請求');
  eq(mod5.oracleTotalUsed(today), before5, '額度用完後用量不會再增加');
  /* 回到原本的 store，給後面的測試用 */
  globalThis.localStorage = store;

  console.log('\n【6】輪替順序：用得少 → 最久沒用到');
  globalThis.localStorage = makeStore();
  const mod2 = await loadModule();
  const p1 = mod2.oraclePickPersona();
  ok(p1, '第一位應該有人可以上線');
  mod2.oraclePersonaTouch(p1.id);
  mod2.oraclePersonaBump(p1.id);
  /* ⚠️ 2026-12-31 修正（測試本身是 flaky 的）：
     oraclePickPersona() 不帶 excludeId 時允許抽到上一位（那是隨機抽的設計）。
     正式流程是 askOracle 呼叫 oraclePickPersona(oracleLastPersonaId()) 才會避開上一位。
     這裡要驗的是「會避開上一位」，所以要明確傳 excludeId，
     否則本測試有 1/5 機率會隨機抽到同一位而失敗（改動前就存在的問題）。 */
  const p2 = mod2.oraclePickPersona(p1.id);
  ok(p2 && p2.id !== p1.id, '問過一次後，換另一位上線（' + p1.id + ' → ' + (p2 && p2.id) + '）');
  /* 正式流程：用 lastPick 當 excludeId → 不會連續兩次同一位 */
  mod2.oracleSetLastPersonaId(p1.id);
  const p3 = mod2.oraclePickPersona(mod2.oracleLastPersonaId());
  ok(p3 && p3.id !== p1.id, '正式流程（用 lastPick 當 excludeId）也不會抽到上一位');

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

  console.log('\n【9】「廟公累了，不解籤」的上線流程檢查');
  ok(s.includes("const ORACLE_TIRED_MSG = '廟公累了，不解籤"), '有固定回覆「廟公累了，不解籤」');
  ok(s.includes('if (oracleOutOfQuota())'), 'askOracle 開頭就檢查額度');
  ok(/if \(oracleOutOfQuota\(\)\) \{\s*\n\s*oracleShowError\(ORACLE_TIRED_MSG\);/.test(s),
    '額度用完時用 oracleShowError 顯示廟公累了');
  ok(s.includes('askOracle({ skipBump: true })'), '自動重試不重複計次');
  /* 2027-01-02 修正：抽到陰筊時根本沒問 AI → 不計次。
     條件變成 !skipBump && drawnKind !== 'yin'。 */
  ok(/if \(!skipBump && drawnKind !== 'yin'\) \{[\s\S]{0,1200}oracleUsageWrite/.test(s),
    '送出問題就計 1 次（陰筊不計，因為沒問 AI）');
  ok(s.includes('ORACLE_TOTAL_PER_DAY'), '總額度常數存在');
  ok(s.includes('oracleRemaining'), '有算剩餘次數的函式');
  ok(s.includes('每天最多 '), '計數器顯示每日上限');
  ok(s.includes('廟公累了，今天不籤了'), '額度用完時計數器文案');
  ok(!s.includes('今天的籤都抽完啦'), '舊的「籤都抽完」文案已移除');

  console.log('\n【10】籤種比例抽籤（聖 6 : 笑 3 : 陰 1）');
  {
    globalThis.localStorage = makeStore();
    const modR = await loadModule();
    const counts = { sheng: 0, xiao: 0, yin: 0 };
    const N = 6000;
    for (let i = 0; i < N; i++) counts[modR.oracleDrawKind()]++;
    const pct = k => (counts[k] / N * 100);
    ok(Math.abs(pct('sheng') - 60) < 3, '聖筊約 60%（實得 ' + pct('sheng').toFixed(1) + '%）');
    ok(Math.abs(pct('xiao') - 30) < 3, '笑筊約 30%（實得 ' + pct('xiao').toFixed(1) + '%）');
    ok(Math.abs(pct('yin') - 10) < 3, '陰筊約 10%（實得 ' + pct('yin').toFixed(1) + '%）');
    /* 笑筊固定由非洲仙翁回答 */
    const xiaoP = modR.oraclePersonaForKind('xiao', 'tudi');
    ok(xiaoP && xiaoP.id === 'african', '笑筊 → 非洲仙翁回答');
    /* 聖筊是隨機的 */
    const shengP = modR.oraclePersonaForKind('sheng', 'tudi');
    ok(shengP && shengP.id !== 'tudi', '聖筊 ��� 隨機抽，且不與上一位相同');
    /* 不會連續兩位相同 */
    const ids = [];
    for (let i = 0; i < 200; i++) {
      const p = modR.oraclePickPersona(ids.length ? ids[ids.length - 1] : '');
      if (p) ids.push(p.id);
    }
    let consecutive = 0;
    for (let i = 1; i < ids.length; i++) if (ids[i] === ids[i - 1]) consecutive++;
    eq(consecutive, 0, '連續兩次不會是同一位神明');
    const uniq = new Set(ids);
    ok(uniq.size >= 4, '五位神明都有機會出現（實得 ' + uniq.size + ' 種）');
  }

  console.log('\n【11】後台管理：籤種比例、每日上限、每人開關');
  ok(s.includes('ratioSheng: 6, ratioXiao: 3, ratioYin: 1'), '預設比例 6:3:1');
  ok(s.includes('function oracleDrawKind()'), '有籤種抽籤函式');
  ok(s.includes('const ORACLE_XIAO_PERSONA_ID = \'african\''), '笑筊指定非洲仙翁');
  ok(s.includes('openOracleAdminModal'), '有後台開關函式');
  ok(s.includes('closeOracleAdminModal'), '有後台關閉函式');
  ok(s.includes('saveOracleSettings'), '有後台儲存設定');
  ok(s.includes('renderOracleMemberList'), '有後台成員列表');
  ok(s.includes('toggleMemberOracle'), '有切換成員占卜開關');
  ok(s.includes('resetMemberOracleUsage'), '有重置成員次數');
  ok(s.includes("oracleUsagePath(uid, day)"), '用量存 Firebase（oracleUsagePath）');
  /* 2026-12-31 修正：用量路徑必須在 members/<uid>/oracleUsage/<date>。
     原本寫在獨立的 oracleUsage/<uid>/<date>，但 RTDB rules 沒有開那個節點
     （root 是 .write:false）→ 寫入被拒 → 用量永遠存不進去 → 後台重置次數無效。 */
  ok(s.includes("return 'members/' + uid + '/oracleUsage/'"), '用量路徑在 members/<uid>/oracleUsage/<date>（rules 允許）');
  ok(!s.includes("return 'oracleUsage/' + uid"), '已不使用會被 rules 擋掉的獨立 oracleUsage 路徑');
  ok(s.includes("'members/' + uid + '/oracleEnabled'"), '每人開關存 members/<uid>/oracleEnabled');
  ok(s.includes('oracleEnabledForMe'), '有個人開關判斷函式');
  ok(s.includes('applyOracleVisibility'), '有套用入口可見性');
  ok(s.includes("box.classList.toggle('perm-hidden', !ok)"), '關閉時入口完全隱藏');
  ok(s.includes('id="oracleAdminModal"'), '後台 modal 存在');
  ok(s.includes('id="itemOracle"'), '後台 hub 有專區');
  ok(s.includes("'oracle'"), '權限清單有 oracle');
  ok(s.includes('oracle: \'🔮 聖手插旗管理\''), '權限標籤有 oracle');
  ok(s.includes('settings/oracleDailyLimit') || s.includes('oracleDailyLimit: dl'),
    '每日上限存 settings');
  ok(s.includes('oracleDailyLimit()'), '每日上限可調');
  ok(!s.includes("'籤王'"), '程式裡已無「籤王」字樣');
  ok(s.includes('ORACLE_JB_MIN_MS'), '擲筊動畫有最短時間（避免 AI 秒回時杯半空變色）');
  ok(s.includes('await oracleWaitJiaobei(jbStartedAt)'), '定型前會等動畫跑完');
  /* 使用者需求（2026-12-31 晚間）：開關只有管理者能決定，
     成員端沒有自己的開關 → 不再有未登入者的本機備援開關。 */
  ok(!s.includes('oracleSetLocalEnabled'), '成員端沒有自己的開關（已移除本機備援開關）');
  ok(!s.includes("ORACLE_LOCAL_ENABLED_KEY = 'oracleEnabledLocal'"), '備援開關的 key 已移除');

  console.log('\n【12】上線前的靜態檢查');
  ok(s.includes('window.openOracleModal = function'), 'openOracleModal 已定義');
  ok(s.includes('window.closeOracleModal = function'), 'closeOracleModal 已定義');
  ok(s.includes('window.askOracle = async function'), 'askOracle 已定義');
  ok(s.includes('id="oracleModal"'), 'oracleModal 元素存在');
  ok(s.includes('id="oracleBox"'), 'oracleBox 入口存在');
  ok(s.includes('text.pollinations.ai') || s.includes('POLL_TEXT_BASE'), '呼叫 Pollinations 免鑰端點');
  ok(provSrc.includes("'Content-Type': 'application/json'"), '帶 Content-Type header');
  /* 確認沒把 key 寫進前端（這是免鑰端點，不該有 apiKey） */
  ok(!/text\.pollinations\.ai[\s\S]{0,200}apiKey/i.test(s), 'Pollinations 呼叫沒帶 apiKey（免鑰）');

  console.log('\n【13】前端錯誤處理');
  /* ⚠️ 2026-12-31：錯誤分類邏輯搬到 scripts/ai_provider_src.mjs
     （前端與測試共用一份規則，避免兩邊漂移）。
     這裡改成檢查 provider 模組有沒有那些規則。 */
  ok(provSrc.includes('FREE_LIMIT'), '有處理 FREE_LIMIT（額度用盡）');
  ok(s.includes('oracleWait'), '有記錄建議等待秒數');
  ok(s.includes('AbortController'), '有逾時中止');
  ok(provSrc.includes('status === 402'), 'HTTP 402 也當作額度用盡');
  ok(provSrc.includes('/Retry after\\s*(\\d+)\\s*s/i'), '會從錯誤訊息裡解析出剩餘秒數');
  ok(s.includes('oracleScheduleRetry'), '有自動重試排程');
  ok(s.includes('oracleRetryTimer'), '有計時器避免重複排程');
  ok(s.includes('clearTimeout(oracleRetryTimer)'), '關閉視窗會取消自動重試');

  console.log('\n【14】用量寫入與重置（2026-12-31 修正）');
  {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

    /* 寫 0 要是真的寫 0，不能 remove()（刪掉節點會退回舊快取，看起來像沒重置） */
    ok(!/const target = n <= 0[\s\S]{0,120}remove\(ref\(db, oracleUsagePath/.test(html),
      'oracleUsageWrite 不再用 remove() 刪節點（會退回舊快取）');
    ok(html.includes('await set(ref(db, oracleUsagePath(uid, d)), value);'),
      'oracleUsageWrite 寫入明確數值（0 也會寫進去）');

    /* oracleSyncUsage 必須真的被呼叫（原本只有定義沒呼叫 → 對方瀏覽器永遠不清快取） */
    const callSites = html.match(/oracleSyncUsage\(/g) || [];
    ok(callSites.length >= 4, 'oracleSyncUsage 有多個呼叫點（定義 + 登入 + members 變動 + 問籤前）');
    ok(html.includes('await oracleSyncUsage(true);'), '問籤前會先跟 Firebase 對帳');

    /* resetAt 只寫不讀 → 對方不知道被重置 → 必須有讀取的邏輯 */
    ok(html.includes("get(ref(db, 'members/' + uid + '/oracleUsageResetAt'))"),
      '會讀取 oracleUsageResetAt（知道管理員重置過）');
    ok(html.includes('oracleUsageResetSeen'), '記住上次看到的重置時間戳');

    /* 後台重置要寫明確的 0 */
    ok(html.includes("await set(ref(db, oracleUsagePath(uid, oracleToday())), 0);"),
      '後台「重置次數」寫入明確的 0');

    /* 後台用量列表從已載入的 members 樹讀（不用再對每人發一次請求） */
    ok(html.includes('const map = rec.oracleUsage || {};'), '後台用量從 members 樹讀取');
  }

  console.log('\n【15】服務端額度用盡 ≠ 陰筊（2026-12-31 修正）');
  {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

    /* Pollinations 每日額度用完時，錯誤訊息含「N replies a day per network」
       → 不能顯示成陰筊（那是「神明不應允」，語意完全不同） */
    ok(html.includes('oracleDailyLimitReached'), '每日額度用完有專屬旗標');
    ok(provSrc.includes('repl(?:y|ies)\\s*a\\s*day'), '會辨識「每日 N 則」的額度錯誤');
    ok(html.includes('神明今天下班了'), '每日額度用完有明確提示');

    /* 服務端額度用完 → 不該扣使用者自己的每日次數
       2027-01-02：退費邏輯統一收斂到 oracleRefundOne()。 */
    ok(/oracleDailyLimitReached[\s\S]{0,600}oracleRefundOne\(skipBump\)/.test(html),
      '每日額度用完時會把剛才扣掉的次數還回去');
    ok(/oracleRefundOne[\s\S]{0,600}oracleUsageWrite\(oracleUid\(\),\s*day,\s*used\)/.test(html),
      '退費會把次數寫回 Firebase');

    /* 短時間太密 → 仍然要自動重試 */
    ok(html.includes('err.oracleRetry = cls.retry;'), '短時間太密會自動重試');
    ok(html.includes('oracleScheduleRetry(question, e.oracleWait)'), '重試排程有接上');
  }

  console.log('\n────────────────────────');
  console.log('通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
  if (fail > 0) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
