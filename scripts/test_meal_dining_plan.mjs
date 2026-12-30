/*!
 * test_meal_dining_plan.mjs — 用餐人數的計算
 *
 * 使用者的需求（2026-12-30，gateway-owner）：
 *   「我有測試 吃飯不打球 吃飯名單沒有我 統計的人數也不對
 *     建立活動時直接預選的人 也沒有算在用餐人數裡面」
 *
 * 三個問題的共同根因：用餐人數沒有單一的權威來源。
 *   1. 只吃飯、不打球的人沒有出現在名單裡（名單只來自 teams+bye）
 *   2. 建立活動時直接預選的人沒有 mealStatus 紀錄 → 被漏算
 *   3. 畫面顯示的是「參加活動人數」，不是「用餐人數」
 *
 * 這支測試把 index.html 裡的 diningPlanOf() 抽出來，用假的狀態驗證：
 *   1. 只吃飯不打球的人 → 算進用餐人數，且標記為「非參加者」
 *   2. 預選的人（沒有 mealStatus）→ 預設算進用餐人數
 *   3. 用餐人數 ≠ 參加活動人數，兩個數字分開算
 *   4. 自己明確選「未用餐」→ 不算進用餐人數
 *   5. 管理員編過的名單 → 優先於抽籤結果，被移出的人不算
 *   6. 抽籤前的開放中活動 → 基本隊員 + 報名者都要算
 *   7. 兒童數只算用餐的人帶的
 *   8. 同名的人不會被算兩次
 */
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const html = readFileSync(ROOT + 'index.html', 'utf8');

let fails = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ✅', name);
  else { fails++; console.log('  ❌', name, extra === undefined ? '' : JSON.stringify(extra)); }
}

/* ── 抽出 diningPlanOf 的原始碼 ─────────────────────────── */
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('找不到函式 ' + name);
  /* 從 function 關鍵字開始做括號配對 */
  let i = src.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  throw new Error('函式 ' + name + ' 括號不配對');
}

const diningSrc = extractFn(html, 'diningPlanOf');

/* ── 假的環境 ───────────────────────────────────────────── */
/* 每次測試都重建一份狀態，避免互相污染 */
function makeEnv({ status, rosters, rounds, open, regs, members, familyMembers, autoRegular }) {
  const memberState = { members: members || {} };
  const mealState = {
    status: status || {},
    familyMembers: familyMembers || {},
    familyLinks: {},
    rosters: rosters || {},
    diet: {}
  };
  const state = { historyRounds: rounds || [] };
  const eventState = { open: open || {} };
  const regState = { events: regs || {} };
  const settingsState = { mealAutoRegular: !!autoRegular };

  const baseNamesOf = (ev) => {
    const b = (ev || {}).baseMembers;
    if (!b) return [];
    if (Array.isArray(b)) return b.filter(Boolean).map(String);
    if (typeof b === 'object') return Object.keys(b).filter(k => b[k]).map(String);
    return [];
  };
  const uidOfNickname = (nickname) => {
    const want = String(nickname || '').trim();
    if (!want) return null;
    const members2 = memberState.members || {};
    const hit = Object.keys(members2).find(uid => {
      const m = members2[uid] || {};
      return String(m.nickname || '').trim() === want;
    });
    return hit || null;
  };
  const memberNameOf = (uid) => {
    const key = String(uid || '');
    if (key.indexOf('f:') === 0) {
      const fms = mealState.familyMembers || {};
      const fm = fms[key.slice(2)] || fms[key] || {};
      return String(fm.name || '成員').trim();
    }
    const m = memberState.members[key] || {};
    return m.nickname || m.realName || m.outsideName || m.email || key.slice(0, 10);
  };
  const nameOfPersonKey = (personKey) => {
    const key = String(personKey || '');
    if (!key) return '';
    if (key.indexOf('f:') === 0) {
      const fms = mealState.familyMembers || {};
      const fm = fms[key.slice(2)] || fms[key] || {};
      return String(fm.name || '').trim();
    }
    const m = memberState.members[key] || {};
    const n = String(m.nickname || m.realName || m.outsideName || m.email || '').trim();
    if (n) return n;
    if (key.indexOf('n:') === 0) return key.slice(2);
    return key.slice(0, 10);
  };
  const personKeyOfName = (nickname) => {
    const want = String(nickname || '').trim();
    const uid = uidOfNickname(want);
    if (uid) return uid;
    const fms = mealState.familyMembers || {};
    const fid = Object.keys(fms).find(k => String((fms[k] || {}).name || '').trim() === want);
    if (fid) return fid.indexOf('f:') === 0 ? fid : ('f:' + fid);
    return 'n:' + want;
  };
  const regListOf = (eventKey) => {
    const all = regState.events || {};
    const node = all[eventKey];
    if (!node) return [];
    return Object.keys(node)
      .filter(uid => ((node[uid] || {}).name || '').trim())
      .map(uid => ({ uid, ...(node[uid] || {}) }));
  };
  const regularMemberList = () => Object.keys(mealState.familyMembers || {})
    .map(fid => {
      const fm = mealState.familyMembers[fid] || {};
      const pk = fid.indexOf('f:') === 0 ? fid : ('f:' + fid);
      return { fid, personKey: pk, name: String(fm.name || '').trim(), regular: fm.regular === true };
    })
    .filter(x => x.name && x.regular);

  const ctx = {
    mealState, state, eventState, regState, settingsState,
    baseNamesOf, uidOfNickname, memberNameOf, nameOfPersonKey,
    personKeyOfName, regListOf, regularMemberList
  };
  const names = Object.keys(ctx);
  const fn = new Function(...names, diningSrc + '\nreturn diningPlanOf;');
  return { plan: fn(...names.map(n => ctx[n])), ctx };
}

/* ── 測試 1：只吃飯不打球的人要算進來 ───────────────────── */
console.log('\n=== 1. 只吃飯不打球的人 ===');
{
  const KEY = '2027-01-20T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    /* 阿嬤只吃飯，不打球 → mealStatus 裡 meal=true，但不是參加者 */
    status: { [KEY]: { 'f:grandma': { meal: true, note: '' } } },
    familyMembers: { grandma: { name: '阿嬤' } }
  });
  const p = plan(KEY);
  check('阿嬤出現在名單裡', p.entries.some(e => e.name === '阿嬤'), p.entries.map(e => e.name));
  check('阿嬤被標記為「非參加活動」', p.entries.find(e => e.name === '阿嬤').isPlayer === false);
  check('用餐人數 = 3（圓圓 + 花 + 阿嬤）', p.dinerCount === 3, p.dinerCount);
  check('參加活動人數 = 2', p.playerCount === 2, p.playerCount);
  check('只吃飯的人數 = 1', p.mealOnlyCount === 1, p.mealOnlyCount);
  check('用餐人數 ≠ 參加人數', p.dinerCount !== p.playerCount);
}

console.log('\n=== 2. 預選的人（沒有 mealStatus）要算進來 ===');
{
  const KEY = '2027-01-21T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    /* 預選的人從來不會有 mealStatus 紀錄 */
    status: {}
  });
  const p = plan(KEY);
  check('沒有 mealStatus 也不會漏算（2 人都算用餐）', p.dinerCount === 2, p.dinerCount);
}

console.log('\n=== 3. 預選的人（抽籤前，還沒抽）===');
{
  const KEY = '2027-01-22T13:00';
  const { plan } = makeEnv({
    rounds: [],
    open: { [KEY]: { baseMembers: { '圓圓': true, '預選哥': true } } },
    regs: { [KEY]: { u9: { name: '報名姐', createdAt: 1 } } },
    members: { u1: { nickname: '圓圓' }, u9: { nickname: '報名姐' } },
    status: {}
  });
  const p = plan(KEY);
  check('基本隊員（預選）算進來', p.entries.some(e => e.name === '預選哥'), p.entries.map(e => e.name));
  check('自行報名的人也算進來', p.entries.some(e => e.name === '報名姐'), p.entries.map(e => e.name));
  check('用餐人數 = 3', p.dinerCount === 3, p.dinerCount);
  check('參加活動人數 = 3', p.playerCount === 3, p.playerCount);
}

console.log('\n=== 4. 自己選「未用餐」→ 不算進去 ===');
{
  const KEY = '2027-01-23T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    status: { [KEY]: { u1: { meal: false, note: '' } } }
  });
  const p = plan(KEY);
  check('圓圓明確選未用餐 → 不算', !p.diners.some(e => e.name === '圓圓'), p.diners.map(e => e.name));
  check('用餐人數 = 1', p.dinerCount === 1, p.dinerCount);
  check('參加活動人數還是 2（打球 ≠ 用餐）', p.playerCount === 2, p.playerCount);
}

console.log('\n=== 5. 管理員編過的名單優先於抽籤結果 ===');
{
  const KEY = '2027-01-24T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    status: { [KEY]: { 'f:gm': { meal: true } } },
    familyMembers: { gm: { name: '阿嬤' } },
    /* 管理員編的名單：圓圓 + 阿嬤（花被移出） */
    rosters: { [KEY]: [{ key: 'u1', name: '圓圓', meal: true }, { key: 'f:gm', name: '阿嬤', meal: true }] }
  });
  const p = plan(KEY);
  check('花被移出名單 → 不在名單裡', !p.entries.some(e => e.name === '花'), p.entries.map(e => e.name));
  check('阿嬤在名單裡', p.entries.some(e => e.name === '阿嬤'));
  check('用餐人數 = 2', p.dinerCount === 2, p.dinerCount);
  check('hasOverride = true', p.hasOverride === true);
}

console.log('\n=== 6. 名單裡編輯為「未用餐」→ 不算進去 ===');
{
  const KEY = '2027-01-25T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    rosters: { [KEY]: [{ key: 'u1', name: '圓圓', meal: true }, { key: 'u2', name: '花', meal: false }] }
  });
  const p = plan(KEY);
  check('名單編輯的未用餐 → 不算', !p.diners.some(e => e.name === '花'));
  check('用餐人數 = 1', p.dinerCount === 1, p.dinerCount);
}

console.log('\n=== 7. 兒童數只算用餐的人 ===');
{
  const KEY = '2027-01-26T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '', children: { '圓圓': 2, '花': 1 } }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    status: { [KEY]: { u2: { meal: false } } }
  });
  const p = plan(KEY);
  check('兒童只算用餐的人的（2 位，不是 3 位）', p.kidsTotal === 2, p.kidsTotal);
}

console.log('\n=== 8. 常客自動帶入 ===');
{
  const KEY = '2027-01-27T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓']], bye: '' }],
    members: { u1: { nickname: '圓圓' } },
    familyMembers: { gm: { name: '阿嬤', regular: true } },
    autoRegular: true,
    status: {}
  });
  const p = plan(KEY);
  check('常客自動帶入名單', p.entries.some(e => e.name === '阿嬤'), p.entries.map(e => e.name));
  check('常客算進用餐人數', p.dinerCount === 2, p.dinerCount);
}

console.log('\n=== 9. 同名的人不會被算兩次 ===');
{
  const KEY = '2027-01-28T13:00';
  const { plan } = makeEnv({
    rounds: [{ eventDate: KEY, teams: [['圓圓', '花']], bye: '' }],
    members: { u1: { nickname: '圓圓' }, u2: { nickname: '花' } },
    /* 同時用 uid 與 n: 兩種 key 記錄同一個人 */
    status: { [KEY]: { u1: { meal: true }, 'n:圓圓': { meal: true } } }
  });
  const p = plan(KEY);
  const yuan = p.entries.filter(e => e.name === '圓圓');
  check('圓圓只出現一次', yuan.length === 1, yuan.length);
  check('用餐人數 = 2', p.dinerCount === 2, p.dinerCount);
}

console.log('\n=== 10. 空場次不爆掉 ===');
{
  const { plan } = makeEnv({});
  const p = plan('nonexistent');
  check('空場次 → 人數 0', p.dinerCount === 0 && p.playerCount === 0);
  check('空場次 → 不會拋錯', Array.isArray(p.entries));
}

console.log('\n' + (fails === 0 ? '=== 全部通過 ✅ ===' : '=== 有 ' + fails + ' 項失敗 ❌ ==='));
process.exit(fails === 0 ? 0 : 1);
