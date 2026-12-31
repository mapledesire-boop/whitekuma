/*!
 * pool_reset_src.mjs — 場次池「每日結算 + 半年制重置」規則（唯一真相來源）
 *
 * 為什麼要有這支：
 *   這套規則要同時在兩個地方跑：
 *     1. 網頁前端（有人開網站時 → 立刻反映，並在有權限時寫回 Firebase）
 *     2. 排程腳本（沒人開網站時 → 到期自動歸零）
 *   兩邊各寫一份一定會漂移（尤其「歸零當天就要算當天每日增加」這種細節），
 *   所以規則只寫在這裡，前端用 build_pool_reset.mjs 產生瀏覽器版 ESM。
 *
 * 資料結構（在既有的 matchPoolsData 上加欄位，不破壞舊資料）
 *   {
 *     lastUpdatedDate: "2026-12-31",  // 上次結算日（既有）
 *     dailyIncrement: 3,              // 每池每天自動增加數（既有）
 *     pools: [{ id, name, count }],   // 既有
 *
 *     resetNodes: [                   // 【新增】重置節點清單（可新增多個）
 *       { date: "2026-12-31", repeat: "half-year", enabled: true },
 *       { date: "2027-06-30", repeat: "half-year", enabled: true },
 *     ],
 *     lastResetDate: "2026-12-31",    // 【新增】上次重置日（重置紀錄）
 *     resetHistory: [{ date, at, reason }], // 【新增】重置歷史（最多 20 筆）
 *   }
 *
 * 相容性：舊版的單一 resetDate 欄位會自動被讀成一個節點（見 normalizeResetNodes），
 *         所以改版前存的資料不會失效。
 *
 * 規則
 * ────
 * - 沒有任何啟用的節點 → 完全不做重置（舊資料升級上來不會被意外歸零）。
 * - 節點的 date 到期（今天 >= date）且該節點還沒重置過 → 觸發歸零。
 * - 「歸零」後每個池的 count 不是 0，而是「本季從該節點的 date 到今天（含今天）
 *   累積的每日增加量」——使用者需求是「歸零以後當天就要算了」，
 *   也就是新的一季從重置日當天就開始累積，隔天再 +dailyIncrement。
 * - 觸發後該節點依 repeat 模式自動往下一個日期推進：
 *     half-year：1/1 → 7/1 → 隔年 1/1（半年制，預設）
 *     yearly：同月同日隔年（如 3/15 → 明年 3/15）
 *     once：只觸發一次，之後標記為 done
 * - 同一批有多個節點同時到期時，取「最晚那個」當作本季起點
 *   （概念上就是最後一次歸零發生的那天），並把所有到期節點都推進。
 * - lastUpdatedDate 在歸零時設為今天，避免當天的份被重複計算。
 */

/* 預設重置日（空字串代表「不設定重置日」）；
   只有「恢復預設半年節點」按鈕與舊資料相容邏輯會用到。 */
export const POOL_RESET_DEFAULT_DATE = '';

/* 半年節點：1/1 與 7/1（使用者需求 2026-12-31）
   每個節點都固定是該月的第 1 天。 */
export const POOL_RESET_HALF_YEAR_MONTHS = [1, 7];
/* 節點日：1/1 與 7/1 都是當月的第 1 天 */
export const POOL_RESET_HALF_YEAR_DAYS = [1, 1];

/* 重置歷史最多留幾筆 */
export const POOL_RESET_HISTORY_LIMIT = 20;

/* 重複模式 */
export const POOL_RESET_REPEATS = ['half-year', 'yearly', 'once'];

/* 舊版單一 resetDate 的相容讀取：升級後的舊資料會被當成一個半年制節點 */
export const POOL_RESET_LEGACY_REPEAT = 'half-year';

export function pad2(n) { return (n < 10 ? '0' : '') + n; }

/* YYYY-MM-DD 格式檢查（也擋掉 2026-02-31 這種不存在的日期） */
export function isValidResetDate(ds) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ds || ''))) return false;
  const p = String(ds).split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() + 1 === p[1] && d.getUTCDate() === p[2];
}

/* 兩個 YYYY-MM-DD 之間差幾天（純字串運算，不受時區影響） */
export function diffDays(fromDs, toDs) {
  const a = String(fromDs).split('-').map(Number);
  const b = String(toDs).split('-').map(Number);
  const t1 = Date.UTC(a[0], a[1] - 1, a[2]);
  const t2 = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((t2 - t1) / 86400000);
}

/* 從某個日期往後推到下一個半年節點（1/1 或 7/1）。
   剛好是節點本身 → 推到該年的另一個節點（不含當天）。 */
export function nextHalfYearDate(resetDate) {
  if (!isValidResetDate(resetDate)) return POOL_RESET_DEFAULT_DATE;
  const y = Number(String(resetDate).slice(0, 4));
  const s = String(resetDate);
  for (let k = 0; k <= 4; k++) {
    const cy = y + k;
    for (let i = 0; i < POOL_RESET_HALF_YEAR_MONTHS.length; i++) {
      const cm = POOL_RESET_HALF_YEAR_MONTHS[i];
      const cd = POOL_RESET_HALF_YEAR_DAYS[i];
      const cand = `${cy}-${pad2(cm)}-${pad2(cd)}`;
      if (cand > s) return cand;
    }
  }
  return `${y + 1}-01-01`;
}

/* 從今天往後找「下一個半年節點」（後台「恢復預設」按鈕用） */
export function nextHalfYearFromToday(today) {
  return nextHalfYearDate(today);
}

/* 同月同日隔年（yearly 模式用） */
export function nextYearlyDate(resetDate) {
  if (!isValidResetDate(resetDate)) return POOL_RESET_DEFAULT_DATE;
  const p = String(resetDate).split('-').map(Number);
  let y = p[0] + 1;
  /* 2/29 → 隔年沒有 2/29 → 退回 2/28 */
  const d = new Date(Date.UTC(y, p[1] - 1, p[2]));
  if (d.getUTCDate() !== p[2]) return `${y}-${pad2(p[1])}-${pad2(p[2] - 1)}`;
  return `${y}-${pad2(p[1])}-${pad2(p[2])}`;
}

/* 節點推進到下一個日期（依 repeat 模式） */
export function nextNodeDate(node) {
  const repeat = (node && node.repeat) || POOL_RESET_LEGACY_REPEAT;
  const date = node && node.date;
  if (repeat === 'yearly') return nextYearlyDate(date);
  if (repeat === 'once') return String(date || '');
  return nextHalfYearDate(date);
}

/* 把節點清單正規化：
   - 讀新版 resetNodes（陣列）
   - 沒有就退回舊版單一 resetDate（相容舊資料）
   - 濾掉非法日期、補上 repeat / enabled 預設值、依日期排序、去掉重複日期
   回傳 { date, repeat, enabled, done } 的陣列 */
export function normalizeResetNodes(data) {
  if (!data) return [];
  let raw = [];
  if (Array.isArray(data.resetNodes)) {
    raw = data.resetNodes;
  } else if (isValidResetDate(data.resetDate)) {
    /* 舊資料：單一 resetDate → 一個半年制節點 */
    raw = [{ date: data.resetDate, repeat: POOL_RESET_LEGACY_REPEAT, enabled: true }];
  }

  const seen = new Set();
  const out = [];
  for (const n of raw) {
    if (!n) continue;
    const date = String(n.date || '');
    if (!isValidResetDate(date)) continue;
    if (seen.has(date)) continue;   // 同一天只留一個節點
    seen.add(date);
    const repeat = POOL_RESET_REPEATS.includes(n.repeat) ? n.repeat : POOL_RESET_LEGACY_REPEAT;
    out.push({
      date,
      repeat,
      enabled: n.enabled !== false,
      done: n.done === true,
    });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

/* 節點是否到期（今天 >= date，且還沒重置過、沒被標記 done） */
export function nodeIsDue(node, today) {
  if (!node || node.enabled === false || node.done === true) return false;
  if (!isValidResetDate(node.date)) return false;
  return String(today) >= String(node.date);
}

/* 找出所有到期節點 */
export function dueResetNodes(data, today) {
  return normalizeResetNodes(data).filter(n => nodeIsDue(n, today));
}

/* 是否到期需要歸零 */
export function needsPoolReset(data, today) {
  if (!data || !Array.isArray(data.pools)) return false;
  return dueResetNodes(data, today).length > 0;
}

/* 下一次重置日（所有啟用節點中最早的那個未來日期；沒有就空字串） */
export function nextResetDate(data, today) {
  const nodes = normalizeResetNodes(data).filter(n => n.enabled !== false && !n.done);
  const future = nodes.filter(n => String(n.date) > String(today))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  return future.length ? future[0].date : '';
}

/* 歸零後每個池應該是多少？
   本季從 resetDate 開始累積，到今天（含今天）共幾天 → 幾天 × dailyIncrement。
   例：resetDate = 2026-12-31、today = 2026-12-31 → 1 天 → count = dailyIncrement
       （＝「歸零當天就已經算了一份」）
       today = 2027-01-02 → 3 天 → count = 3 × dailyIncrement */
export function poolCountAfterReset(data, resetDate, today) {
  const inc = Math.max(0, Number(data.dailyIncrement) || 0);
  const days = Math.max(1, diffDays(resetDate, today) + 1);
  return days * inc;
}

/* 把到期節點往前推進（回傳新的節點清單）
 *
 * 推進後可能與既有的節點撞到同一天（例如 7/1 推進到隔年 1/1，
 * 而清單裡本來就有 6/30）。這時只保留一個：
 *   - 日期相同 → 保留 repeat / enabled 比較「完整」的那個
 *     （已推進的那個帶有最新的 repeat 設定，跟既有一樣時以先到者為準）
 *   - 合併後依日期排序 */
function advanceDueNodes(nodes, dueDates) {
  const advanced = nodes.map(n => {
    if (!dueDates.has(n.date)) return n;
    if (n.repeat === 'once') return { ...n, done: true };
    return { ...n, date: nextNodeDate(n) };
  });

  /* 合併同日重複的節點 */
  const byDate = new Map();
  for (const n of advanced) {
    const key = n.date;
    if (!byDate.has(key)) {
      byDate.set(key, { ...n });
      continue;
    }
    const old = byDate.get(key);
    /* 已完成的節點優先保留（不要被另一個未完成節點蓋掉） */
    if (old.done && !n.done) { byDate.set(key, old); continue; }
    if (!old.done && n.done) { byDate.set(key, n); continue; }
    /* 都是未完成 → 保留 repeat 明確指定的那個 */
    if (old.repeat !== POOL_RESET_LEGACY_REPEAT && n.repeat === POOL_RESET_LEGACY_REPEAT) {
      byDate.set(key, old);
    } else {
      byDate.set(key, { ...old, repeat: n.repeat });
    }
  }

  return Array.from(byDate.values())
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/* 執行「自動歸零」（到期時觸發）。
 *
 * 回傳 { data, changed }：data 是新的資料物件（不動傳入物件，方便測試），
 * changed 代表這次真的有歸零。
 */
export function applyPoolReset(data, today, nowIso) {
  if (!needsPoolReset(data, today)) return { data, changed: false };
  const src = data;
  const nodes = normalizeResetNodes(src);
  const due = dueResetNodes(src, today);
  /* 多個節點同時到期 → 取最晚的那個當本季起點（= 最後一次歸零發生的那天） */
  const baseDate = due.map(n => n.date).sort().slice(-1)[0];
  const count = poolCountAfterReset(src, baseDate, today);
  const pools = src.pools.map(p => ({ ...p, count }));

  const history = Array.isArray(src.resetHistory) ? src.resetHistory.slice() : [];
  history.push({ date: baseDate, at: nowIso || `${today}T00:00:00`, reason: 'auto' });
  while (history.length > POOL_RESET_HISTORY_LIMIT) history.shift();

  const dueDates = new Set(due.map(n => n.date));
  const nextNodes = advanceDueNodes(nodes, dueDates);

  return {
    data: {
      ...src,
      pools,
      lastUpdatedDate: today,
      lastResetDate: baseDate,
      resetNodes: nextNodes,
      /* 舊欄位同步：只有「下一個半年節點」跟舊版相容時才寫，
         避免讓舊版讀到不該有的值。 */
      resetDate: nextNodes.length ? nextNodes[0].date : POOL_RESET_DEFAULT_DATE,
      resetHistory: history,
    },
    changed: true,
  };
}

/* 手動歸零（後台按鈕）：不看日期，直接把所有池歸零並留下紀錄。
   一樣「當天就算當天的每日增加」→ count = dailyIncrement。
 *
 * 到期節點的處理：
 *   手動歸零後，已到期的節點必須一併推進（或標記 done），
 *   否則 needsPoolReset 會一直回 true，下一次載入頁面又會再歸零一次。 */
export function manualPoolReset(data, today, nowIso, reason) {
  if (!data || !Array.isArray(data.pools)) return { data, changed: false };
  const inc = Math.max(0, Number(data.dailyIncrement) || 0);
  const pools = data.pools.map(p => ({ ...p, count: inc }));
  const history = Array.isArray(data.resetHistory) ? data.resetHistory.slice() : [];
  history.push({ date: String(today), at: nowIso || `${today}T00:00:00`, reason: reason || 'manual' });
  while (history.length > POOL_RESET_HISTORY_LIMIT) history.shift();

  const nodes = normalizeResetNodes(data);
  const due = dueResetNodes(data, today);
  const dueDates = new Set(due.map(n => n.date));
  const nextNodes = advanceDueNodes(nodes, dueDates);

  /* 本季起點：若有到期節點 → 那個節點；否則 → 今天 */
  const baseDate = due.length
    ? due.map(n => n.date).sort().slice(-1)[0]
    : String(today);

  return {
    data: {
      ...data,
      pools,
      lastUpdatedDate: today,
      lastResetDate: String(today),
      resetNodes: nextNodes,
      resetDate: nextNodes.length ? nextNodes[0].date : POOL_RESET_DEFAULT_DATE,
      resetHistory: history,
    },
    changed: true,
  };
}

/* 每日結算 + 重置（前端與排程都呼叫這一個入口）。
 *
 * 流程：
 *   1. 先看要不要重置（到期）→ 要重置就重置，並用重置後的結果結束
 *      （重置時已經把「從節點日期累積到今天」的份算好了，不再疊每日增加）
 *   2. 沒要重置 → 一般的每日跨日增加（每池 + 跨了幾天 × dailyIncrement）
 *
 * 回傳 { data, changed, reset }：changed = 這次有沒有需要寫回 Firebase。
 */
export function applyPoolDailyUpdate(data, today, nowIso) {
  if (!data || !Array.isArray(data.pools)) return { data, changed: false, reset: false };

  /* 1. 先處理重置 */
  const resetRes = applyPoolReset(data, today, nowIso);
  if (resetRes.changed) {
    return { data: resetRes.data, changed: true, reset: true };
  }

  /* 2. 一般的每日跨日增加 */
  const src = data;
  if (src.dailyIncrement === undefined) src.dailyIncrement = 3;
  if (!src.lastUpdatedDate) {
    return { data: { ...src, lastUpdatedDate: today }, changed: true, reset: false };
  }
  if (String(src.lastUpdatedDate) >= String(today)) {
    return { data: src, changed: false, reset: false };
  }

  const days = Math.max(1, diffDays(src.lastUpdatedDate, today));
  const inc = Number(src.dailyIncrement);
  const validInc = isNaN(inc) ? 3 : inc;
  const pools = src.pools.map(p => ({
    ...p,
    count: (Number(p.count) || 0) + (days * validInc),
  }));

  return {
    data: { ...src, pools, lastUpdatedDate: today },
    changed: true,
    reset: false,
  };
}
