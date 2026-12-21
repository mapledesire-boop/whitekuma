/* 抓日本品牌保齡球（ABS 日本站 / 日本國產廠牌）
 *
 * 為什麼用 ABS 日本站：
 *   - ABS（株式会社アメリカンボウリングサービス）是日本保齡球協會（JBC）指定的
 *     官方器材供應商，網站上有日本自製品牌的完整規格表（RG / ▲RG / InterDiff 分磅數）
 *   - 日本國產球品牌（ABS / NANODESU / PRO-am / PRO-ama / Phiten / Turbo / Master）
 *     在美國的 bowwwl / ReRack / BowlRevolution 都查不到 → 只能從日本站抓
 *
 * 規格解析規則（以產品頁的「製品詳細」表格為準）：
 *   カバーストック → coverstock
 *   コア        → core
 *   RG          → 各磅數 RG，15 磅（無標示時的預設）寫入 rg
 *   ▲RG         → 各磅數的 Delta RG（差異值）→ differential（15 磅優先）
 *   InterDiff   → 各磅數 intermediate diff → intDiff（15 磅優先）
 *   表面仕上げ  → finish
 *   硬度        → hardness（追加欄位）
 *   カラー      → color（追加欄位）
 *   ウエイト     → weight（追加欄位）
 *   適性コンディション → condition（追加欄位）
 *   発売日      → released（YYYY-MM-DD）
 *
 * 輸出：scraper/japan_balls.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BASE = 'https://www.absbowling.co.jp';

/* 日本品牌 → ABS 站上的品牌分類頁（用來標品牌） */
const BRAND_PAGES = {
  'ABS': 'https://www.absbowling.co.jp/brand/brand01/',
  'NANODESU': 'https://www.absbowling.co.jp/brand/brand02/',
  'PRO-am': 'https://www.absbowling.co.jp/brand/brand05/',
  'PRO-ama': 'https://www.absbowling.co.jp/brand/brand18/',
  'Phiten': 'https://www.absbowling.co.jp/brand/brand14/',
  'Turbo': 'https://www.absbowling.co.jp/brand/brand08/',
  'Master': 'https://www.absbowling.co.jp/brand/brand09/',
};
/* 「ボール」分類 = 所有球款（不限品牌），每頁 28 筆 */
const BALL_CATEGORY = 'https://www.absbowling.co.jp/product-category/cat01/';

/* 只納入日本自製／日本品牌（排除已在美國資料庫裡的 900GLOBAL / MOTIV 等） */
const JAPAN_BRANDS = new Set(['ABS', 'NANODESU', 'PRO-am', 'PRO-ama', 'Phiten', 'Turbo', 'Master',
  'AMF', 'Brunswick', 'Storm', 'Ebonite', 'Mizuno', 'Hawk', 'Vento', 'Tony', 'Marble']);
/* 明確的美國品牌（出現在「ボール」分類但不是日本品牌） */
const FOREIGN_BRANDS = new Set(['900GLOBAL', 'MOTIV', 'Storm', 'Brunswick', 'Ebonite', 'Hammer',
  'Roto Grip', 'Radical', 'Columbia 300', 'Track', 'DV8', 'Swag', 'Visionary', 'Pyramid']);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30000);
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en' }, signal: ctl.signal });
      clearTimeout(t);
      if (res.ok) return await res.text();
      if (res.status === 404) return null;
    } catch (e) { /* retry */ }
    await sleep(1200);
  }
  return null;
}

const decodeEntities = s => s
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;/g, '-').replace(/&#8217;/g, "'");

const stripTags = s => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/* 以 h3.product-desc__ttl + div.product-desc__txt 配對解析規格 */
function parseSpecs(html) {
  const out = {};
  const LABELS = {
    'カバーストック': 'coverstock', 'カバーストック/外皮': 'coverstock',
    'コア': 'core', 'RG': 'rg', '▲RG': 'deltaRg', 'InterDiff': 'interDiff',
    '表面仕上げ': 'finish', '仕上げ': 'finish',
    '硬度': 'hardness', 'カラー': 'color', 'ウエイト': 'weight', '重量': 'weight',
    '適性コンディション': 'condition', '適正コンディション': 'condition',
  };
  const re = /<h3[^>]*class="[^"]*product-desc__ttl[^"]*"[^>]*>([\s\S]*?)<\/h3>\s*<div[^>]*class="[^"]*product-desc__txt[^"]*"[^>]*>([\s\S]*?)<\/div>/g;
  for (const m of [...html.matchAll(re)]) {
    const label = stripTags(m[1]);
    const key = LABELS[label];
    if (!key || out[key]) continue;
    /* <br /> 分行 → 用 ' / ' 連接 */
    const val = stripTags(m[2].replace(/<br\s*\/?>/gi, ' / '));
    if (val) out[key] = val;
  }
  if (!Object.keys(out).length) {
    /* 後備：逐行掃描 */
    const flat = html.replace(/<\/(td|th|dd|dt|tr|p|div|li|h3)>/gi, '\n');
    const lines = flat.split('\n').map(stripTags).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const key = LABELS[lines[i]];
      if (!key || out[key]) continue;
      const vals = [];
      for (let j = i + 1; j < lines.length && vals.length < 12; j++) {
        if (LABELS[lines[j]]) break;
        if (lines[j].length > 120) break;
        vals.push(lines[j]);
      }
      if (vals.length) out[key] = vals.join(' / ');
    }
  }
  return out;
}

/* 從 RG / ▲RG / InterDiff 的多磅數表取出指定磅數的值 */
function pickPound(text, pound = '15') {
  if (!text) return '';
  const re = new RegExp(pound + 'P\\s*[　\\s]*([0-9]+(?:\\.[0-9]+)?)', 'i');
  const m = text.match(re);
  if (m) return m[1];
  /* 單一數值 */
  const single = text.match(/^([0-9]+\.[0-9]+)$/);
  return single ? single[1] : '';
}

/* 只取一個數值（不管有沒有 "15P" 前綴）
 * 例："対象コア（0.000）" → "0.000" */
function pickSingleValue(text) {
  if (!text) return '';
  const m = String(text).match(/([0-9]+\.[0-9]+)/);
  return m ? m[1] : '';
}

/* 把多磅數表字串解析成 { "16": {rg, diff, mbDiff} }
 *
 * ABS 日本站的規格表寫成
 *   RG       → "11P 2.739 / 12P 2.701 / 13P 2.639 / …"
 *   ▲RG      → "11P 0.015 / 12P 0.030 / …"      （各磅數的 Delta RG = 差異值）
 *   InterDiff → "対象コア（0.000）" 或 "15P 0.000"
 *
 * 「対象コア（0.000）」／「対称コア（0.000）」代表這顆球是對稱核心、
 * 沒有 InterDiff（目標核心 = 0.000），所以整顆球的 intermediate diff 都是 0.000。
 */
function parseWeights(specs) {
  const rgMap = parseMulti(specs.rg || '');
  const diffMap = parseMulti(specs.deltaRg || '');
  const idMap = parseMulti(specs.interDiff || '');
  const keys = new Set([...Object.keys(rgMap), ...Object.keys(diffMap), ...Object.keys(idMap)]);
  if (!keys.size) return {};
  /* InterDiff 只有單一值時（例如 "対象コア（0.000）"）→ 全磅數共用 */
  let singleDiff = '';
  if (!idMap.size) {
    const m = String(specs.interDiff || '').match(/([0-9]+\.[0-9]+)/);
    if (m) singleDiff = m[1];
  }
  const out = {};
  for (const k of [...keys].sort((a, b) => +b - +a)) {
    out[k] = {
      rg: rgMap[k] || '',
      diff: diffMap[k] || '',
      mbDiff: idMap[k] || singleDiff || '',
    };
  }
  return out;
}

/* "11P 2.739 / 12P 2.701" → { "11": "2.739", "12": "2.701" } */
function parseMulti(text) {
  const out = {};
  if (!text) return out;
  for (const m of String(text).matchAll(/(\d{2})\s*P\s*[　\s]*([0-9]+(?:\.[0-9]+)?)/g)) {
    out[m[1]] = m[2];
  }
  return out;
}

function parseBall(html, url, brand) {
  const titleM = html.match(/<h1[^>]*class="[^"]*product-main__ttl[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)
    || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = titleM ? stripTags(titleM[1]) : '';

  /* 圖片：先記下 JSON-LD 的版本作為備援 */
  let ldImage = '';
  const ld = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (ld) {
    try {
      const j = JSON.parse(ld[1].trim());
      const arr = Array.isArray(j) ? j : [j];
      for (const o of arr) {
        if (o && o.image) {
          ldImage = Array.isArray(o.image) ? (o.image[0]?.url || o.image[0]) : (typeof o.image === 'object' ? o.image.url : o.image);
          break;
        }
      }
    } catch { /* ignore */ }
  }

  const specs = parseSpecs(html);
  /* 発売日 */
  const relM = html.match(/発売日[^0-9]{0,12}(\d{4})年\s*(\d{1,2})月(?:\s*([上下旬]))?/);
  let released = '';
  if (relM) {
    const m = relM[2].padStart(2, '0');
    const day = relM[3] === '上旬' ? '05' : relM[3] === '中旬' ? '15' : relM[3] === '下旬' ? '25' : '';
    released = `${relM[1]}-${m}${day ? '-' + day : ''}`;
  }

  /* 頁面自帶的品牌名（product-main__brand-name） */
  const brandM = html.match(/product-main__brand-name[^>]*>([^<]+)</i);
  const pageBrand = brandM ? decodeEntities(brandM[1]).trim() : brand;

  /* 型號 = 產品頁 h1 去掉品牌前綴 */
  let model = title;
  for (const b of [pageBrand, brand, '株式会社アメリカンボウリングサービス']) {
    if (b && model.toLowerCase().startsWith(b.toLowerCase() + ' ')) model = model.slice(b.length).trim();
  }
  model = model.replace(/\s+/g, ' ').trim();

  /* 產品主圖：頁面內第一個非 brand 的 uploads 圖（主圖檔名 = 產品 slug） */
  let image = '';
  const imgTags = [...html.matchAll(/<img[^>]+>/g)].map(x => x[0]);
  for (const tag of imgTags) {
    const src = (tag.match(/data-src="([^"]+)"/) || tag.match(/src="([^"]+)"/) || [])[1];
    if (!src || !/wp-content\/uploads/.test(src)) continue;
    if (/brand-|logo|banner|placeholder|icon_|theme/i.test(src)) continue;
    image = decodeEntities(src);
    break;
  }
  if (!image) image = ldImage;
  if (!image) {
    const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    if (og) image = decodeEntities(og[1]);
  }
  /* 去掉 WordPress 縮圖尺寸 → 取原圖 */
  if (image) {
    const big = image.replace(/-\d{2,4}x\d{2,4}(?=\.\w+$)/, '');
    if (/uploads/.test(big)) image = big;
  }

  return {
    brand: pageBrand || brand, model, url, title, image,
    rg: pickPound(specs.rg),
    /* ▲RG = Delta RG = 差異值 → differential */
    differential: pickPound(specs.deltaRg),
    /* InterDiff = intermediate diff → intDiff
     * 「対象コア（0.000）」／「対称コア（0.000）」→ 對稱核心，InterDiff 為 0.000 */
    intDiff: pickPound(specs.interDiff) || pickSingleValue(specs.interDiff),
    /* 核心對稱性：官方 InterDiff 欄的括號說明是關鍵
       「対象コア（0.000）」= 目前對應的核心、InterDiff 為 0 → 對稱核心
       「対称コア（0.000）」= 明確寫對稱核心
       非 0 的 InterDiff 代表核心有質量偏置 → 非對稱 */
    coreType: (() => {
      const raw = String(specs.interDiff || '');
      if (/対称コア/.test(raw)) return 'Symmetric';
      if (/対象コア/.test(raw)) {
        const v = parseFloat(pickSingleValue(raw));
        return isNaN(v) ? 'Symmetric' : (v === 0 ? 'Symmetric' : 'Asymmetric');
      }
      const v = parseFloat(pickSingleValue(raw));
      if (!isNaN(v)) return v === 0 ? 'Symmetric' : 'Asymmetric';
      return '';
    })(),
    coverstock: specs.coverstock || '',
    core: specs.core || '',
    finish: specs.finish || '',
    hardness: specs.hardness || '',
    color: specs.color || '',
    weight: specs.weight || '',
    condition: specs.condition || '',
    released,
    weights: parseWeights(specs),
    specsRaw: specs,
  };
}

/* 列出某分類頁（含分頁）下的產品連結 */
async function listProducts(brandUrl) {
  const found = new Map();
  const seen = new Set();
  const queue = [brandUrl];
  let page = 1;
  while (queue.length && page < 60) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const html = await get(url);
    if (!html) break;
    for (const m of [...html.matchAll(/<a[^>]+href="(https:\/\/www\.absbowling\.co\.jp\/product\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/g)]) {
      const pu = m[1];
      const txt = stripTags(m[2]);
      if (!found.has(pu)) found.set(pu, txt);
    }
    /* 下一頁 */
    const nextRe = new RegExp('href="([^"]*' + (brandUrl.includes('/brand/') ? 'brand/' : 'product-category/cat01/') + '[^"]*page/' + (page + 1) + '/[^"]*)"');
    const nm = html.match(nextRe);
    if (nm) queue.push(new URL(nm[1], BASE).href);
    page++;
    await sleep(350);
  }
  return found;
}

/* 頁面快取改存磁碟（單頁一個檔），避免整包 HTML 進記憶體造成 OOM */
const CACHE_DIR = path.join(DIR, '.japan_cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });
const cacheFile = url => path.join(CACHE_DIR, encodeURIComponent(url).replace(/[^a-zA-Z0-9._-]/g, '_') + '.html');
function readCache(url) { try { return fs.readFileSync(cacheFile(url), 'utf8'); } catch { return null; } }
function writeCache(url, html) { try { fs.writeFileSync(cacheFile(url), html); } catch { } }

async function main() {
  const out = {};
  let saved = 0, fetched = 0;

  /* 1) 先從品牌分類頁拿到「哪些網址屬於哪個日本品牌」 */
  const brandOf = new Map();
  for (const [brand, burl] of Object.entries(BRAND_PAGES)) {
    const products = await listProducts(burl);
    for (const pu of products.keys()) if (!brandOf.has(pu)) brandOf.set(pu, brand);
    console.log(`[品牌頁 ${brand}] ${products.size} 筆`);
  }

  /* 2) 再從「ボール」分類頁拿到所有球款（含未掛在品牌頁的新品） */
  const ballProducts = await listProducts(BALL_CATEGORY);
  console.log(`[ボール分類] ${ballProducts.size} 筆`);
  for (const pu of ballProducts.keys()) if (!brandOf.has(pu)) brandOf.set(pu, '');

  /* 3) 逐頁解析 */
  for (const [pu, listTxt] of brandOf) {
    let html = readCache(pu);
    if (!html) {
      html = await get(pu);
      fetched++;
      if (html) writeCache(pu, html);
      await sleep(200);
    }
    if (!html) continue;
    const b = parseBall(html, pu, brandOf.get(pu) || 'ABS');
    /* 判定是球款：必須有 core（配件頁沒有 core 欄位） */
    if (!b.core) continue;
    /* 球款必須有 RG 或 coverstock */
    if (!b.rg && !b.coverstock) continue;
    /* 只保留日本品牌 */
    if (FOREIGN_BRANDS.has(b.brand) && !JAPAN_BRANDS.has(b.brand)) continue;
    b.model = b.model.replace(/（.*?）/g, '').trim();
    if (!b.model || b.model.length > 60) continue;
    /* 排除明顯非球（名稱含配件字） */
    if (/(tape|grip|gloves?|shoes?|bag|towel|wear|polo|shirt|jacket|pants?|skirt|rosin|sander|care|machine|cleaner|lane|pin|cover|rack|plug|compound|dial|heel|spare|house ball|ball clean|clinic|spinner)/i.test(b.model)) continue;
    b.page = pu;
    b.source = 'absbowling.co.jp';
    b.listText = listTxt.slice(0, 120);
    out[`${b.brand}|${b.model}`] = b;
    saved++;
  }
  const outFile = path.join(DIR, 'japan_balls.json');
  const list = Object.values(out);
  /* ⚠️ 安全閘：抓不到東西時絕不覆寫既有檔案。
   * 舊版會把空結果寫進 japan_balls.json，導致 merge_japan_balls
   * 讀到 0 顆後把資料庫裡的日本球全部刪掉（當時日本球就這樣消失的）。
   * 現在：抓不到 → 保留舊檔、保留舊資料，只報警。 */
  if (!list.length) {
    const prev = (() => { try { return JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { return []; } })();
    console.error(`⚠️ 本次抓不到任何日本球款（${fetched} 頁），保留既有 japan_balls.json（${prev.length} 顆）不覆寫`);
    console.error('⚠️ 資料庫裡的日本球不會被刪除');
    process.exitCode = 1;
    return;
  }
  /* 抓到的比既有的少很多 → 可能是來源站改版或限流，同樣不覆寫 */
  const prevCount = (() => { try { return JSON.parse(fs.readFileSync(outFile, 'utf8')).length; } catch { return 0; } })();
  if (prevCount > 0 && list.length < prevCount * 0.5) {
    console.error(`⚠️ 本次只抓到 ${list.length} 顆（既有 ${prevCount} 顆，少於一半）→ 可能是來源站異常，保留既有檔案不覆寫`);
    console.error('⚠️ 資料庫裡的日本球不會被刪除');
    process.exitCode = 1;
    return;
  }
  /* 原子寫入 */
  const tmp = outFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1), 'utf8');
  fs.renameSync(tmp, outFile);
  console.log(`完成：${list.length} 顆日本品牌球款（本次新抓 ${fetched} 頁）`);
  console.log('→ scraper/japan_balls.json');
}

main();
