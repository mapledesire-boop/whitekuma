/* 保齡球圖片欄位（ball.img）的統一讀寫規則
 *
 * 為什麼需要這個共用模組：
 *   bowling_db.json 的 img 欄位歷史上出現過兩種形狀：
 *     字串："/whitekuma/balls/ballimg/xxx.webp"
 *     陣列：["/whitekuma/balls/ballimg/xxx.webp"]
 *   merge_bowling_com.mjs 寫入時用陣列（想保留多個候選來源），
 *   其他 merge 腳本寫入時用字串 → 同一個欄位形狀不一致。
 *
 *   這在多處造成實際錯誤（不是風格問題）：
 *     - (b.img || '').includes('/ballimg/') 對陣列是「陣列有沒有這個元素」，
 *       不是「字串有沒有包含」→ 757 顆球全部被守衛誤判成「沒有本機縮圖」
 *       → 每日爬蟲重複抓圖、甚至可能覆寫既有結果。
 *     - 字串專用處理（.split('/').pop()、indexOf('/ballimg/')）對陣列失效。
 *   目前因為所有陣列長度都剛好是 1，靠 JS 的字串強制轉換僥倖沒爆，
 *   但只要 merge 腳本寫入長度 2 的候選清單就會出錯。
 *
 * 規則：
 *   - 對外（bowling_db.json / 比較頁 payload / 前端）一律寫成「字串」。
 *   - 多個候選來源的完整清單保留在 ball_images.json（那是來源真實球照的
 *     正寫法），本模組只負責把單一顯示路徑挑出來。
 *   - 讀取端全部走這裡，任何形狀都能安全處理。
 */

/* 正規化成候選清單（永遠回傳字串陣列） */
export function imgList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.filter(x => typeof x === 'string' && x);
  return typeof v === 'string' && v ? [v] : [];
}

/* 這顆球有沒有圖 */
export function hasImg(v) {
  return imgList(v).length > 0;
}

/* 挑出主要顯示路徑：優先本機 420px 縮圖，其次第一個候選。
 * （對應需求：RTDB 使用者上傳 → 本機縮圖 → 來源真實球照 → OG 規格卡） */
export function primaryImg(v) {
  const list = imgList(v);
  if (!list.length) return '';
  const local = list.find(u => u.indexOf('/ballimg/') >= 0);
  return local || list[0];
}

/* 是否為本機縮圖路徑 */
export function isLocalThumb(v) {
  const s = primaryImg(v);
  return !!s && s.indexOf('/ballimg/') >= 0;
}
