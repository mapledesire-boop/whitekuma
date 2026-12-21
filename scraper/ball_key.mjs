/* 保齡球「前端 key」與「顯示名稱」的共用規則
 *
 * 為什麼需要共用模組：
 *   之前每個爬蟲腳本各自實作一份 frontKey()，
 *   Storm IQ 家族因此產生兩套 key（storm_iq_tour_pink / storm_q_tour_pink），
 *   同一顆球在資料庫裡出現兩筆，球照也分裂成兩組檔案。
 *
 * 前端 ballKeyOf()（index.html）規則：
 *   小寫 → '!q' 正規化為 'iq' → 非英數字字元換成 '_' → 去掉頭尾 '_'
 *   所以 'Storm | !Q Tour Pink' 與 'Storm | IQ Tour Pink' 對應到同一個 key
 *   → 使用者已加入的球不會因為改名而走失。
 *
 * 顯示名稱規則：
 *   Storm IQ 家族一律用 'IQ …'（不帶驚嘆號）。
 *   官方舊世代寫法是 '!Q …'，但顯示層用 'IQ …' 較一致，
 *   而且 '!Q …' 與 'IQ …' 的前端 key 相同，不會造成索引斷裂。
 */
import fs from 'node:fs';
import path from 'node:path';

/* 前端 ballKeyOf() 的完全相同實作 */
export function frontKeyOf(brand, model) {
  return String((brand || '') + '|' + (model || ''))
    .toLowerCase()
    .replace(/!q/g, 'iq')
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';
}

/* 顯示名稱正規化 */
export function canonicalModel(model) {
  let m = String(model || '').trim();
  m = m.replace(/^!Q\s+(?=Tour|Spear)/i, 'IQ ');
  m = m.replace(/^Iq\s+(?=Tour|Spear)/i, 'IQ ');
  m = m.replace(/^IQ\s+(?=Tour|Spear)/i, 'IQ ');
  m = m.replace(/\bIq$/i, 'IQ');
  return m;
}

/* 人工校正的官方名稱（slug → 名稱），唯一依據 */
export function loadModelNameOverrides(dir) {
  const p = path.join(dir || path.join(process.cwd(), 'scraper'), 'model_name_overrides.json');
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    /* 去掉 _comment 註解欄位 */
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (k.startsWith('_')) continue;
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
