/* 保齡球品牌名的「唯一正寫法」
 *
 * 為什麼需要這個模組：
 *   同一個品牌在不同來源有不同大小寫，結果資料庫裡分裂成兩組：
 *     DV8         （ReRack / bowling.com / Bowl Revolution 官方寫法）
 *     Dv8         （bowwwl 來源把 URL slug 標題化 → dv8 → Dv8）
 *     KR Strikeforce / Kr Strikeforce （同樣原因）
 *
 *   影響：
 *     - 比較頁的品牌下拉選單會出現兩個「DV8」，篩選時只能看到一半的球
 *     - 官網的「我的球庫」品牌篩選晶片同樣分裂
 *     - 使用者手動上傳的球圖 key 用小寫化，前端 key 相同（不會壞），
 *       但顯示出來的廠牌名大小寫不一致，看起來像兩個品牌
 *
 * 解法：所有「品牌」欄位在寫入／讀出時都過一次 canonicalBrand()，
 *       只認這份表裡的寫法。表以外的品牌原樣保留（不動其他品牌）。
 *
 * 正寫法依據：
 *   DV8            → 品牌官方註冊寫法（dv8bowling.com / bowling.com）
 *   KR Strikeforce → 品牌官方註冊寫法（krstrikeforce.com / bowling.com）
 *
 * 比對一律忽略大小寫與空白，所以 'dv8' / 'DV8 ' / 'Dv8' 都會命中。
 */
const CANONICAL = {
  'dv8': 'DV8',
  'kr strikeforce': 'KR Strikeforce',
};

/* 正規化比對鍵：去空白 + 轉小寫 */
const matchKey = (s) => String(s ?? '')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase();

/* 品牌名正規化：命中表 → 回正寫法；沒命中 → 原樣（但去掉頭尾空白） */
export function canonicalBrand(brand) {
  const raw = String(brand ?? '');
  const hit = CANONICAL[matchKey(raw)];
  return hit !== undefined ? hit : raw.trim();
}

/* 品牌名比較（忽略大小寫與空白）→ 用於比對是否為同一品牌 */
export function sameBrand(a, b) {
  return matchKey(a) === matchKey(b);
}

/* 正寫法表（給需要列出全部的場景用） */
export const CANONICAL_BRANDS = Object.values(CANONICAL);
