/*!
 * pool_reset_src.mjs — 場次池「每日結算 + 半年制重置」規則（唯一真相來源）
 *
 * 為什麼要有這支：
 *   這套規則要同時在兩個地方跑：
 *     1. 網頁前端（有人開網站時 → 立刻反映，並在有權限時寫回 Firebase）
 *     2. 排程腳本（沒人開網站時 → 到期當天自動歸零）
 *   兩邊各寫一份一定會漂移（尤其「歸零當天就要算當天每日增加」這種細節），
 *   所以規則只寫在這裡，前端用 build_pool_reset.mjs 產生瀏覽器版 ESM。
 *
 * 資料結構（在既有的 matchPoolsData 上加欄位，不破壞舊資料）
 *   {
 *     lastUpdatedDate: "2026-12-31",  // 上次結算日（既有）
 *     dailyIncrement: 3,              // 每池每天自動增加數（既有）
 *     pools: [{ id, name, count }],   // 既有
 *     resetDate: "2027-06-30",        // 【新增】下次重置日期（管理員自己填）
 *     lastResetDate: "2026-12-31",    // 【新增】上次重置日（重置紀錄）
 *     resetHistory: [{ date, at, reason }], // 【新增】重置歷史（最多 20 筆）
 *   }
 *
 * 規則
 * ────
 * - resetDate 是「管理員自己填的日期」。沒填（空字串）→ 完全不做重置，
 *   舊資料升級上來時不會被意外歸零。
 * - 填了以後，到達那天（今天 >= resetDate）且尚未針對這個 resetDate 重置過
 *   → 自動歸零。
 * - 「歸零」後每個池的 count 不是 0，而是「本季從 resetDate 到今天（含今天）
 *   累積的每日增加量」——使用者需求是「歸零以後當天就要算了」，
 *   也就是新的一季從重置日當天就開始累積，隔天再 +dailyIncrement。
 * - 歸零後 resetDate 自動推到下一個半年節點（6/30 或 12/31），
 *   形成半年循環，管理員隨時可以再手動改。
 * - lastUpdatedDate 在歸零時設為今天，避免當天的份被重複計算。
 */

/* 預設重置日（只在管理員按「恢復預設」時才會用到）；
   空字串代表「不設定重置日」，這是資料升級後的預設值。 */
export const POOL_RESET_DEFAULT_DATE = '';

/* 半年節點：6/30 與 12/31 */
export const POOL_RESET_HALF_YEAR_MONTHS = [6, 12];

/* 重置歷史最多留幾筆 */
export const POOL_RESET_HISTORY_LIMIT = 20;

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

/* 從 resetDate 往後推到下一個半年節點（6/30 或 12/31）。
   剛好是節點本身 → 推到該年的另一個節點（不含當天）。 */
export function nextHalfYearDate(resetDate) {
  if (!isValidResetDate(resetDate)) return POOL_RESET_DEFAULT_DATE;
  const y = Number(String(resetDate).slice(0, 4));
  const s = String(resetDate);
  for (let k = 0; k <= 4; k++) {
    const cy = y + k;
    for (const cm of POOL_RESET_HALF_YEAR_MONTHS) {
      const cd = cm === 6 ? 30 : 31;
      const cand = `${cy}-${pad2(cm)}-${pad2(cd)}`;
      if (cand > s) return cand;
    }
  }
  return `${y + 1}-06-30`;
}

/* 從今天往後找「下一個半年節點」（後台「恢復預設」按鈕用） */
export function nextHalfYearFromToday(today) {
  return nextHalfYearDate(today);
}

/* 是否到期需要歸零
   條件：設定了 resetDate（不可為空）、resetDate 是合法日期、
        今天 >= resetDate、而且 lastResetDate !== resetDate（避免重複歸零）。 */
export function needsPoolReset(data, today) {
  if (!data || !Array.isArray(data.pools)) return false;
  const resetDate = data.resetDate;
  if (!isValidResetDate(resetDate)) return false;
  if (String(data.lastResetDate || '') === String(resetDate)) return false;
  return String(today) >= String(resetDate);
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

/* 執行「自動歸零」（到期時觸發）。
 *
 * 回傳 { data, changed }：data 是新的資料物件（不動傳入物件，方便測試），
 * changed 代表這次真的有歸零。
 */
export function applyPoolReset(data, today, nowIso) {
  if (!needsPoolReset(data, today)) return { data, changed: false };
  const src = data;
  const oldResetDate = String(src.resetDate);
  const count = poolCountAfterReset(src, oldResetDate, today);
  const pools = src.pools.map(p => ({ ...p, count }));

  const history = Array.isArray(src.resetHistory) ? src.resetHistory.slice() : [];
  history.push({ date: oldResetDate, at: nowIso || `${today}T00:00:00`, reason: 'auto' });
  while (history.length > POOL_RESET_HISTORY_LIMIT) history.shift();

  return {
    data: {
      ...src,
      pools,
      lastUpdatedDate: today,
      lastResetDate: oldResetDate,
      resetDate: nextHalfYearDate(oldResetDate),
      resetHistory: history,
    },
    changed: true,
  };
}

/* 手動歸零（後台按鈕）：不看日期，直接把所有池歸零並留下紀錄。
   一樣「當天就算當天的每日增加」→ count = dailyIncrement。 */
export function manualPoolReset(data, today, nowIso, reason) {
  if (!data || !Array.isArray(data.pools)) return { data, changed: false };
  const inc = Math.max(0, Number(data.dailyIncrement) || 0);
  const pools = data.pools.map(p => ({ ...p, count: inc }));
  const history = Array.isArray(data.resetHistory) ? data.resetHistory.slice() : [];
  history.push({ date: String(today), at: nowIso || `${today}T00:00:00`, reason: reason || 'manual' });
  while (history.length > POOL_RESET_HISTORY_LIMIT) history.shift();

  const pendingReset = data.resetDate;
  const pendingDue = isValidResetDate(pendingReset) && String(pendingReset) <= String(today);
  /* lastResetDate 的處理很關鍵：
     若目前設定的 resetDate 已經到期（<= today），手動歸零後必須把它標記成
     「已針對這個 resetDate 重置過」，否則 needsPoolReset 會一直回 true，
     下一次載入頁面又會再歸零一次（而且會把 resetDate 往前推，重複觸發）。 */
  const markedReset = pendingDue ? String(pendingReset) : String(today);
  /* 到期的重置日處理完 → 推到下一個半年節點，維持半年循環。 */
  const nextResetDate = pendingDue
    ? nextHalfYearDate(pendingReset)
    : (isValidResetDate(data.resetDate) ? data.resetDate : POOL_RESET_DEFAULT_DATE);

  return {
    data: {
      ...data,
      pools,
      lastUpdatedDate: today,
      lastResetDate: markedReset,
      resetDate: nextResetDate,
      resetHistory: history,
    },
    changed: true,
  };
}

/* 每日結算 + 重置（前端與排程都呼叫這一個入口）。
 *
 * 流程：
 *   1. 先看要不要重置（到期）→ 要重置就重置，並用重置後的結果結束
 *      （重置時已經把「從 resetDate 到今天」的累積算好了，不再疊每日增加）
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
