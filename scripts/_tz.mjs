/*!
 * _tz.mjs — 統一用「台北時間」算今天
 *
 * 為什麼需要這個：
 *   星座資料來源（星座屋 xzw.com）是中國／台北時區的站點，
 *   它頁面上的「今日」＝台北的今天。
 *   但 GitHub Actions 的 runner 時區是 UTC，
 *   node 裡的 new Date().getFullYear() / getMonth() / getDate() 全部是 UTC。
 *   兩邊在 16:00 UTC 之後就差一天（台北已經是隔天了）。
 *
 *   實際會出錯的時機：
 *     1. 跨年時更明顯 ——
 *        UTC 2026-12-31 23:10 = 台北 2027-01-01，
 *        頁面上寫「1月1日」，但程式用 new Date().getFullYear() 取到 2026，
 *        組出「2026-01-01」→ 日期整整錯了一年。
 *     2. 每天 16:00 UTC 之後（台北隔天），抓到的「今天」比來源站少一天。
 *
 * 解法：不要用 runner 的系統時區，所有「今天」都從 Asia/Taipei 算。
 * 這裡用 Intl.DateTimeFormat 取台北的年月日，格式化成 YYYY-MM-DD。
 */

const TAIPEI_TZ = 'Asia/Taipei';

const YMD_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: TAIPEI_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/* 台北時間的「今天」，格式 YYYY-MM-DD */
export function taipeiToday(date = new Date()) {
  /* en-CA 格式本身就是 YYYY-MM-DD，但保險起見仍正規化 */
  const parts = YMD_FMT.formatToParts(date);
  const get = (t) => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/* 台北時間的年 */
export function taipeiYear(date = new Date()) {
  return Number(taipeiToday(date).slice(0, 4));
}

export function pad2(n) { return (n < 10 ? '0' : '') + n; }

/* YYYY-MM-DD 加減天數（純字串運算，不受時區影響） */
export function addDays(ds, n) {
  const p = ds.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  d.setUTCDate(d.getUTCDate() + n);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}

/* 把「M月D日」這種頁面標籤還原成完整日期。
 *
 * 頁面只寫月日，沒有年份 → 要靠「今天」推算，而且要處理跨年：
 *   今天 2027-01-01，頁面寫「12月31日」 → 那是 2026-12-31（昨天）
 *   今天 2026-12-31，頁面寫「1月1日」  → 那是 2027-01-01（明天，來源站提前跨年）
 * 所以：先用今年組一個候選，再依「離今天多遠」修正年份。
 */
export function resolveMonthDay(monthDay, todayDs) {
  const m = String(monthDay || '').match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (!m) return '';
  const mo = Number(m[1]), day = Number(m[2]);
  if (!(mo >= 1 && mo <= 12) || !(day >= 1 && day <= 31)) return '';
  const y = Number(todayDs.slice(0, 4));
  const base = Date.parse(todayDs + 'T00:00:00Z');
  /* 頁面只有月日 → 年份要靠「離今天最近」推斷。
     試前年／今年／明年，取距離今天最近的那個：
       今天 2027-01-01，頁面「12月31日」→ 2026-12-31（昨天）✅
       今天 2026-12-31，頁面「1月1日」 → 2027-01-01（明天）✅
       今天 2026-06-15，頁面「6月15日」→ 2026-06-15（今天）✅ */
  let best = '';
  let bestDist = Infinity;
  for (const cand of [y - 1, y, y + 1]) {
    const ds = cand + '-' + pad2(mo) + '-' + pad2(day);
    const t = Date.parse(ds + 'T00:00:00Z');
    if (Number.isNaN(t)) continue;
    const dist = Math.abs(t - base);
    if (dist < bestDist) { bestDist = dist; best = ds; }
  }
  return best;
}

export { TAIPEI_TZ };
