/* 自動修復錯配的球圖
 *
 * 問題背景（2026-12-24 使用者回報「滑到不是球的圖片」）：
 *   抓來的圖有時根本不是那顆球的照片。實際查到的例子：
 *     Storm | Fast          → KR Strikeforce 保齡球包
 *     Swag | Ace            → ELITE 保齡球包
 *     Storm | Mix - *       → Marvel Maxx 的圖（5 顆 Mix 色款共用）
 *     Motiv | Jackal Ghost V2 → Hammer Fallout 的圖
 *     Roto Grip | Liberty   → Motiv Liberty Spare 的圖
 *     900 Global | Viking Conquest → Roto Grip Hustle SOS 的圖
 *     Brunswick | Combat Hybrid   → Roto Grip Gremlin Tour-X 的圖
 *
 * 為什麼會這樣：
 *   來源站的 featured_image / sitemap 圖是自動產生的，有時會配到
 *   「同名的另一顆球」或「同名的商品」（保齡球包）。
 *
 * 修復策略（全自動，不需要人工維護）：
 *   1. 先用 check_ball_image_mismatch.mjs 的規則找出疑似錯配
 *   2. 對每顆可疑球，依序嘗試多個「可信來源」找正確圖：
 *        a. bowling.com 商品頁（cdn-images.bowling.com/productimages/<brand>-<model>-bowling-ball-<id>.jpg）
 *        b. 品牌官網產品頁的 og:image / JSON-LD featured_image
 *        c. 該品牌的 sitemap image:title 精確比對
 *   3. 找到的圖必須通過「檔名含該球型號」的驗證，才寫回
 *   4. 全部來源都找不到 → 保留原圖（寧可舊圖，也不要錯圖），
 *      並記錄到 ball_image_unresolved.json 供下次重試
 *
 * 用法：
 *   node scraper/fix_ball_image_mismatch.mjs          # 修復並寫回 ball_images.json
 *   node scraper/fix_ball_image_mismatch.mjs --dry    # 只報告不改檔
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { primaryImg } from './ball_img.mjs';

const execFileP = promisify(execFile);

const DIR = path.join(process.cwd(), 'scraper');
const DRY = process.argv.includes('--dry');
const UA = 'Mozilla/5.0 (compatible; whitekuma-ball-fixer/1.0)';

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const writeAtomic = (file, data) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const db = read('bowling_db.json', []);
const balls = Array.isArray(db) ? db : (db.balls || []);
const imgs = read('ball_images.json', {});
/* 使用者手動上傳的圖 → 絕對不能被自動修復覆蓋 */
const overrides = read('ball_image_overrides.json', {});
const local = read('ball_images_local.json', {});
/* 縮圖下載器會讀這個旗標：來源 URL 被換掉時必須重抓縮圖，
 * 否則線上仍顯示舊的錯圖（使用者回報「滑到不是球的圖片」）。 */
let localDirty = false;
const unresolved = read('ball_image_unresolved.json', {});

const byFile = {};
for (const [k, v] of Object.entries(local)) if (v?.file) byFile[v.file] = k;

async function get(url, asText = true) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return null;
    return asText ? await r.text() : await r.arrayBuffer();
  } catch { return null; }
}

/* ---------- 型號比對 ---------- */
const NON_MODEL = new Set([
  'pearl', 'solid', 'hybrid', 'reactive', 'poly', 'plastic', 'urethane',
  'black', 'blue', 'red', 'green', 'gold', 'silver', 'purple', 'pink',
  'white', 'clear', 'orange', 'yellow', 'cyan', 'magenta', 'turquoise',
  'violet', 'chrome', 'carbon', 'teal', 'navy', 'bronze', 'rainbow', 'swirl',
  'stripe', 'sparkle', 'glitter', 'neon', 'burgundy', 'fuchsia', 'lime',
  'gray', 'grey', 'tan', 'beige', 'brown', 'amber', 'copper', 'gunmetal',
  'royal', 'chartreuse', 'plum', 'ivory', 'khaki', 'maroon', 'olive',
  'bowling', 'ball', 'balls', 'with', 'and', 'the', 'various', 'colors',
]);

/* Damerau-Levenshtein 距離（含相鄰字元換位）
 * 純 Levenshtein 會把「world」vs「wired」算成 2 → 誤判成同一顆球的拼字差異。
 * 換位在 Damerau 只算 1，所以收緊成 <=1 既能容忍「apire/aspire」「demoliton/demolition」，
 * 又不會把不同型號當成同一個。 */
function editDist(a, b) {
  const m = a.length, n = b.length;
  const d = [];
  for (let i = 0; i <= m; i++) { d[i] = [i]; }
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

/* 顏色詞 → 用來判斷「圖是不是別的色款」 */
const COLOUR_WORDS = new Set([
  'black', 'blue', 'red', 'green', 'gold', 'silver', 'purple', 'pink',
  'white', 'clear', 'orange', 'yellow', 'cyan', 'magenta', 'turquoise',
  'violet', 'chrome', 'carbon', 'teal', 'navy', 'bronze', 'rainbow',
  'swirl', 'royal', 'plum', 'ivory', 'maroon', 'olive', 'lime', 'gray',
  'grey', 'tan', 'beige', 'brown', 'amber', 'copper', 'gunmetal',
  'burgundy', 'fuchsia', 'chartreuse', 'tangerine', 'scarlet', 'ice',
  'emerald', 'lavender',
]);

function colourWords(s) {
  return new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/)
    .filter(w => COLOUR_WORDS.has(w)));
}

/* 圖檔名裡的原始字串（保留分隔符，才能切出單獨的顏色詞） */
function rawFileName(u) {
  let p = String(u || '').split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch {}
  const segs = p.split('/').filter(Boolean);
  return segs.length ? segs[segs.length - 1] : '';
}

/* 色款錯配：型號帶了顏色，但圖檔名的顏色跟型號完全沒有交集
 * → 那張圖是別的色款。
 * 例：Storm | Tropical Storm - Red / Black 的圖是 blue/yellow 那張。 */
function colourMismatch(ball, rec) {
  const mc = colourWords(ball.model);
  if (!mc.size) return null;                 /* 型號沒帶顏色 → 無法判 */
  const fc = colourWords(rawFileName(rec.url));
  if (!fc.size) return null;                 /* 檔名沒有顏色 → 無法判 */
  if ([...fc].some(t => mc.has(t))) return null;   /* 有交集 → 正常 */
  return {
    fileColours: [...fc].join('/'),
    modelColours: [...mc].join('/'),
  };
}

function modelWords(model) {
  return String(model || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map(norm).filter(w => w.length > 2 && !NON_MODEL.has(w));
}

/* 非球的關鍵字（球包、握把、配件…） */
const NON_BALL = /\b(bowling\s*bag|ball\s*bag|ballbag|ball\s*tote|ball\s*case|carrying\s*bag|grip\s*bag|bag\s+case|tote|roller|shoe|shirt|hoodie|beanie|towel|shammy|tape|cleaner|oil\s?kit|stand|rack|holder|handle|brush|wrist|thumb|finger|briefcase|sleeve|protector|shipping|placeholder)\b/i;

/* 圖片明確是「球」的標記 → 即使出現 bag 之類的字也不當配件。
 * 不能用單獨的 "return" / "logo" / "icon" 當關鍵字 —— 那是合法的球名
 * （Columbia 300 Ricochet Return、KR Marvel Avengers Logo、Marvel Avengers Hawkeye Icon）。
 */
const IS_BALL_MARK = /bowling[\s_-]?ball|\bballs\b|vis-?a-?ball|viz-?a-?ball|\bpoly\b|\bpearl\b|\bhybrid\b|\bsolid\b/i;

function idFromUrl(u) {
  let p = String(u || '').split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch {}
  const segs = p.split('/').filter(Boolean);
  return segs.length ? norm(segs[segs.length - 1]) : '';
}

/* 真色款詞：排除 pearl / solid —— 那是材質/表面處理，不是顏色。
 * 把 pearl 當顏色會造成大量誤判（Pearl 球常配任意底色）。 */
const TRUE_COLOUR_WORDS = new Set([
  'black', 'blue', 'red', 'green', 'gold', 'silver', 'purple', 'pink',
  'white', 'clear', 'orange', 'yellow', 'cyan', 'magenta', 'turquoise',
  'violet', 'chrome', 'carbon', 'teal', 'navy', 'bronze', 'rainbow',
  'swirl', 'royal', 'plum', 'ivory', 'maroon', 'olive', 'lime', 'gray',
  'grey', 'tan', 'beige', 'brown', 'amber', 'copper', 'gunmetal',
  'burgundy', 'fuchsia', 'chartreuse', 'tangerine', 'scarlet', 'ice',
  'emerald', 'lavender',
]);
function trueColourWords(s) {
  return new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/)
    .filter(w => TRUE_COLOUR_WORDS.has(w)));
}

/* 規則 D2：色款「部分不符」 —— 型號的顏色沒有全部出現在圖檔名，
 * 或圖檔名多出型號沒有的顏色 → 這張圖是別的色款。
 *
 * 規則 D 只看「完全沒有交集」→ 漏掉最常見的一類：
 *   Storm | Tropical Storm - Green / Yellow 的圖是 storm-tropical-storm-pearl-blue-yellow.png
 *   （有 yellow 這個共同詞就放行，但整張圖其實是藍黃色）
 *   Motiv | Freestyle Pink Black 的圖是 motiv-freestyle-black-blue-front.png
 *   900 Global | Afterburner - Purple/Black 的圖是 900-global-afterburner-blue-black.png
 * 這些靠看檔名就能確認是錯圖。 */
function colourPartialMismatch(ball, rec) {
  const mc = trueColourWords(ball.model);
  if (!mc.size) return null;
  const fc = trueColourWords(rawFileName(rec.url));
  if (!fc.size) return null;
  const missing = [...mc].filter(c => !fc.has(c));
  /* 只看「型號的顏色沒出現在圖檔名」這個方向。
   * 反方向（圖檔名多出型號沒有的顏色）不夠可靠：
   * 有些圖檔名會多寫顏色（例：Storm Ice Storm → Storm-Ice-Storm-Teal-Silver
   * 其實是多色款的通版圖），判成錯圖會誤修。 */
  if (!missing.length) return null;
  if (missing.length === mc.size && fc.size === mc.size) return null;
  return {
    fileColours: [...fc].join('/'),
    modelColours: [...mc].join('/'),
    missing: missing.join('/'),
  };
}

/* 圖片是否可接受：檔名含型號詞，且不是非球商品 */
function imgAcceptable(url, ball, title) {
  if (!url) return false;
  const id = idFromUrl(url);
  const mw = modelWords(ball.model);
  const hay = id + ' ' + norm(title || '');
  if (NON_BALL.test(title || '') || NON_BALL.test(url)) return false;
  if (!mw.length) return false;
  if (mw.some(w => hay.includes(w))) return true;
  /* 允許一個字元的拼字差異（官方寫法與我們的球名可能差一個字母）。
   * 只在長度 >= 5 的型號詞上套用，避免短詞誤判。
   *
   * hay 是 norm 過的字串（已去掉所有非字母數字），所以要先用「駝峰/連字符
   * 還原」把原始 URL 與 title 切回詞形，再逐一比對。
   */
  const rawHay = `${String(url || '').split(/[?#]/)[0].replace(/[-_]/g, ' ')} ${String(title || '')}`
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  /* 容忍 2 個字元的差異（官方寫法與我們的球名可能差兩個字母），
   * 但型號詞要夠長（>= 5）才套用，避免短詞誤判。
   * 實例：「Apire」vs「Aspire」差 2（p↔i 互換）。 */
  return mw.some(w => w.length >= 5 && rawHay.some(h => h.length >= 5 && Math.abs(h.length - w.length) <= 2 && editDist(h, w) <= 1));
}

/* ---------- 來源 0：bowling.com 全目錄索引（最可靠） ----------
 * .bowling_com_index_cache.json 由 build_bowling_com_index.mjs 產生。
 * 鍵是「品牌 + 型號」整串的正規化形式（來自 bowling.com 商品標題與 slug）。
 *
 * 為什麼需要：
 *   使用者回報「滑到不是球的圖片」。查到的實例：
 *     Storm | Fast            → KR Strikeforce 保齡球包
 *     Swag | Ace              → ELITE 保齡球包
 *     Storm | Mix - *         → Marvel Maxx 的圖
 *     Motiv | Jackal Ghost V2 → Hammer Fallout 的圖
 *     900 Global | Viking Conquest → Roto Grip Hustle SOS 的圖
 *   ���些錯圖來自來源站的 featured_image / sitemap，是來源站自己的資料錯誤，
 *   爬蟲層級擋不掉 —— 必須「換一個來源重新取圖」。
 */
const bcIndex = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, '.bowling_com_index_cache.json'), 'utf8')).index || {}; }
  catch { return {}; }
});

/* 型號候選：整串 <brand> <model> 的正規化形式 */
function indexCandidates(ball) {
  const brand = String(ball.brand || '').toLowerCase().trim();
  const modelRaw = String(ball.model || '').toLowerCase().trim();
  const models = [modelRaw];

  /* 色款後綴：「mix - black/silver」→ 索引裡是「mix」 */
  const noColor = modelRaw.split(/\s*[-–—]\s*(?=[a-z])/)[0].trim();
  if (noColor && noColor !== modelRaw) models.push(noColor);

  /* 球名有「- 」前後段時，索引可能只取其中一段 */
  const parts = modelRaw.split(/\s*[-–—]\s*/).filter(Boolean);
  for (const p of parts) if (p && !models.includes(p)) models.push(p);

  const out = new Map();
  for (const m of models) {
    for (const key of [norm(brand + ' ' + m), norm(m)]) {
      const hit = bcIndex[key];
      if (hit && !out.has(hit.url)) out.set(hit.url, hit);
    }
  }
  return [...out.values()];
}

/* ---------- 來源 0b：bowwwl.com 球資料庫索引（型號命中率最高） ----------
 * .bowwwl_index_cache.json 由 build_bowwwl_index.mjs 產生。
 * 鍵 = 正規化的「<brand> <model>」，圖片檔名為 <brand>-<model>.png，
 * 所以命中即可信。
 */
const bwIndex = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, '.bowwwl_index_cache.json'), 'utf8')).index || {}; }
  catch { return {}; }
})();

/* ---------- 來源 0a：品牌官網 sitemap 索引（最精準） ----------
 * .brand_sitemap_index_cache.json 由 build_brand_sitemap_index.mjs 產生。
 * 鍵 = 正規化的「<brand> <球名>」，值來自 <image:title> 或產品頁 slug。
 * 因為來源是官網自己的 sitemap，型號比對最不容易配錯。
 */
const smIndex = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, '.brand_sitemap_index_cache.json'), 'utf8')).index || {}; }
  catch { return {}; }
})();

/* ---------- 來源 0e：bowwwl 的型號頁（抓同頁的其他色款圖）----------
 * 實例：Motiv | Top Thrill Blue Green 的圖被配成 purple/red 那張，
 * 但 bowwwl 的 /bowling-ball-database/motiv/top-thrill 頁上同時有
 * motiv-top-thrill-blue-green.png → 直接從頁面抓正確色款的圖。 */
const BOWWWL_MODEL_PAGE = {
  'motiv': 'https://www.bowwwl.com/bowling-ball-database/motiv/',
  'columbia 300': 'https://www.bowwwl.com/bowling-ball-database/columbia-300/',
  'storm': 'https://www.bowwwl.com/bowling-ball-database/storm/',
  'brunswick': 'https://www.bowwwl.com/bowling-ball-database/brunswick/',
  'ebonite': 'https://www.bowwwl.com/bowling-ball-database/ebonite/',
  'hammer': 'https://www.bowwwl.com/bowling-ball-database/hammer/',
  'dv8': 'https://www.bowwwl.com/bowling-ball-database/dv8/',
  'roto grip': 'https://www.bowwwl.com/bowling-ball-database/roto-grip/',
  'track': 'https://www.bowwwl.com/bowling-ball-database/track/',
  'radical': 'https://www.bowwwl.com/bowling-ball-database/radical/',
  'pyramid': 'https://www.bowwwl.com/bowling-ball-database/pyramid/',
  '900 global': 'https://www.bowwwl.com/bowling-ball-database/900-global/',
  'swag': 'https://www.bowwwl.com/bowling-ball-database/swag/',
};

async function fromBowwwlModelPage(ball) {
  /* 品牌名可能大小寫不一致 → 用小寫鍵查表 */
  const base = BOWWWL_MODEL_PAGE[String(ball.brand || '').toLowerCase()];
  if (!base) return '';
  const mc = colourWords(ball.model);
  if (!mc.size) return '';
  /* 型號頁 slug：拿掉顏色後綴（只留品牌後的第一段型號詞）
   * 例：「Top Thrill Blue Green」→ 「top-thrill」 */
  const coreWords = modelCoreWords(ball.model);
  const slug = (coreWords.length ? coreWords : String(ball.model || '').toLowerCase().split(/[^a-z0-9]+/))
    .filter(Boolean)
    .slice(0, 2)
    .join('-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) return '';
  const html = await get(`${base}${slug}`);
  if (!html) return '';
  const files = [...html.matchAll(/motiv-top-thrill[^"'?]*?\.(?:png|webp)(?:\?[^"']*)?/gi)].map(x => x[0]);
  /* 通用做法：抓頁面上所有 balls/<brand>-<slug>-*.png，取顏色符合的 */
  const all = [...html.matchAll(/(?:balls\/)?([a-z0-9-]+-[a-z0-9-]+)\.(png|webp)(?:\?[^"']*)?/gi)].map(x => x[1]);
  for (const cand of [...new Set([...all])]) {
    const fc = colourWords(cand);
    if (!fc.size) continue;
    if (![...mc].every(t => fc.has(t))) continue;
    if (!cand.includes(slug)) continue;
    const url = `https://www.bowwwl.com/sites/default/files/styles/ball_image_main/public/balls/${cand}.png`;
    if (imgAcceptable(url, ball, cand)) return url;
  }
  return '';
}

/* ---------- 來源 0d：colourways 色款圖（ball_colourways.json）----------
 * bowwwl 的「<型號>-various-colors」頁只給一個色款的圖，
 * 結果所有色款都共用那張 → 使用者滑到別的顏色。
 * ball_colourways.json 是爬蟲另外抓到的「每個色款各自的圖」，
 * 剛好可以補上這塊。
 * 驗證：同品牌 + 型號核心詞重疊 + 顏色完全包含型號的顏色。 */
const colourways = read('ball_colourways.json', {});

function modelCoreWords(model) {
  return String(model || '').toLowerCase().split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter(w => !COLOUR_WORDS.has(w))
    .filter(w => !['pearl', 'solid', 'hybrid', 'urethane', 'reactive', 'polyester', 'poly', 'plastic', 'sanded', 'rubber'].includes(w));
}

function fromColourways(ball) {
  const mc = colourWords(ball.model);
  if (!mc.size) return '';
  const core = modelCoreWords(ball.model);
  if (!core.length) return '';
  let best = null, bestScore = 0;
  for (const [, v] of Object.entries(colourways)) {
    /* 品牌比對忽略大小寫（Dv8 / DV8 是同一個品牌） */
    if (!v || !v.image) continue;
    if (String(v.brand || '').toLowerCase() !== String(ball.brand || '').toLowerCase()) continue;
    const hc = colourWords(v.model || '');
    if (!hc.size) continue;
    /* 顏色必須完全包含型號的顏色（不能只沾到一個） */
    if (![...mc].every(t => hc.has(t))) continue;
    const vCore = new Set(modelCoreWords(v.baseModel || v.model));
    let score = 0;
    for (const w of core) if ([...vCore].some(x => x.includes(w) || w.includes(x))) score++;
    if (score > bestScore) { bestScore = score; best = v; }
  }
  if (!best || bestScore <= 0) return '';
  return best.image;
}

function fromBrandSitemap(ball) {
  const brand = String(ball.brand || '').toLowerCase().trim();
  const modelRaw = String(ball.model || '').toLowerCase().trim();
  const models = [modelRaw];
  const noColor = modelRaw.split(/\s*[-–—]\s*(?=[a-z])/)[0].trim();
  if (noColor && noColor !== modelRaw) models.push(noColor);

  /* 鍵前綴：<brand> <model>，品牌正規化後 */
  for (const m of models) {
    const hit = smIndex[norm(brand + ' ' + m)];
    if (hit && hit.url && imgAcceptable(hit.url, ball, hit.model)) return hit.url;
  }
  /* 放寬：品牌前綴 + 型號包含比對（處理「Apire」→「Aspire」這種拼字差異） */
  const bk = norm(brand);
  for (const [k, v] of Object.entries(smIndex)) {
    if (!k.startsWith(bk)) continue;
    const rest = k.slice(bk.length).trim();
    for (const m of models) {
      const mk = norm(m);
      if (!mk) continue;
      if (rest === mk || (mk.length >= 5 && rest.includes(mk))) {
        if (v.url && imgAcceptable(v.url, ball, v.model)) return v.url;
      }
    }
  }
  return '';
}

/* ---------- 來源 0c：Wayback（Storm 官網舊站存檔） ----------
 * Storm 官網改版後球款下架 → 現行站與 bowwwl 都沒有這些球的圖。
 * Internet Archive 存有舊版官網的球頁與球照。
 */
const wbIndex = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, '.wayback_storm_index_cache.json'), 'utf8')).index || {}; }
  catch { return {}; }
})();

/* 舊站 slug 的正規化形式 → 用來比對我們的球名
 * 舊站 slug 帶色款：classic/big-hit-blue-red-pearl → "big hit blue red pearl"
 * 我們的球名可能是「Big Hit Blue/Red Pearl」或「Big Hit - Blue/Red Pearl」。 */
function waybackKey(slug) {
  return norm(String(slug || '').split('/').pop().replace(/[-_]+/g, ' '));
}

/* 球名 → 舊站 slug 的候選
 * 「Big Hit Blue/Red Pearl」→ big hit blue red pearl
 * 「Blast - Strawberry」→ blast strawberry
 * 「Clear Storm Teal」→ clear storm teal */
function waybackCandidates(ball) {
  const raw = String(ball.model || '').toLowerCase();
  const out = new Set();
  /* 去掉分隔符號後的整串 */
  out.add(raw.replace(/[^a-z0-9]+/g, ' ').trim());
  /* 去掉「- 之後的色款」：Blast - Strawberry → blast */
  const core = raw.split(/\s*[-–—]\s*/)[0].replace(/[^a-z0-9]+/g, ' ').trim();
  out.add(core);
  return [...out].filter(Boolean);
}

async function fromWayback(ball) {
  /* 這份索引的鍵是 slug（如 classic/big-hit-blue-red-pearl），
   * 值裡的 model 是舊站產品頁的標題。 */
  const brand = norm(ball.brand || '');
  if (brand !== 'storm') return '';   /* 目前只建了 Storm 的舊站索引 */

  const cands = waybackCandidates(ball);
  /* 核心詞 = 去掉色款後的型號詞（Set 去重後可能只剩 1 個 → 取最後一個） */
  const coreWords = cands[cands.length - 1].split(' ').filter(Boolean);

  /* 1) slug 的核心詞完全命中我們的球名核心詞 */
  const mc = colourWords(ball.model);
  for (const [slug, v] of Object.entries(wbIndex)) {
    const sk = waybackKey(slug);
    /* slug 詞集合要包含我們的核心詞 */
    const sWords = sk.split(' ').filter(Boolean);
    const cWords = coreWords;
    if (!cWords.length) continue;
    if (!cWords.every(w => sWords.includes(w))) continue;
    /* 色款檢查：舊站標題的顏色要跟我們的球名顏色有交集
     * （舊站每個色款各有自己的球照 → 這正是修色款錯配的最佳來源） */
    if (mc.size) {
      const vc = colourWords(v.model);
      if (vc.size && ![...vc].some(t => mc.has(t))) continue;
    }
    /* 舊站頁面參照的圖檔尺寸不一定有存檔
     * （實測：page 的 src 是 ball-large.jpg，但存檔只有 ball-medium.jpg）。
     * 索引裡的 alts 列出所有候選尺寸 → 挑一個真的抓得到的回傳。
     * 這裡才做驗證：修正錯圖是罕見事件，請求量小，不會觸發 Wayback 限流。 */
    const cands = [v.url, ...(v.alts || [])].filter(Boolean);
    for (const c of cands) {
      if (await waybackUrlWorks(c)) return c;
    }
    return cands[0] || '';
  }
  return '';
}

/* 檢查存檔圖是否真的抓得到（只抓 1 byte 的 Range request）。
 * 200 = 完整回應；206 = partial content（Range 成功 → 檔案存在）。 */
const waybackOkCache = new Map();
async function waybackUrlWorks(url) {
  if (waybackOkCache.has(url)) return waybackOkCache.get(url);
  let ok = false;
  try {
    const { stdout } = await execFileP('curl', [
      '-sL', '-r', '0-0', '-o', '/dev/null', '-w', '%{http_code}',
      '--max-time', '30', '-A', UA, url,
    ], { encoding: 'utf8' });
    const code = String(stdout).trim();
    ok = code === '200' || code === '206';
  } catch { ok = false; }
  waybackOkCache.set(url, ok);
  return ok;
}

function fromBowwwlIndex(ball) {
  const brand = String(ball.brand || '').toLowerCase().trim();
  const modelRaw = String(ball.model || '').toLowerCase().trim();
  const models = [modelRaw];
  /* 色款後綴：「mix - black/silver」 */
  const noColor = modelRaw.split(/\s*[-–—]\s*(?=[a-z])/)[0].trim();
  if (noColor && noColor !== modelRaw) models.push(noColor);

  const bk = norm(brand);
  for (const m of models) {
    /* 精確命中 */
    const hit = bwIndex[norm(brand + ' ' + m)];
    if (hit && hit.url && imgAcceptable(hit.url, ball, hit.model)) return hit.url;
  }
  /* 放寬：bowwwl 的鍵常帶多餘前後綴（如 motivprimalrage5yrlefront、
   * motivjackalwildfront），所以改成「品牌前綴 + 型號為子字串」比對。 */
  const mk0 = norm(models[0]);
  if (mk0.length >= 5) {
    for (const [k, v] of Object.entries(bwIndex)) {
      if (!k.startsWith(bk)) continue;
      const rest = k.slice(bk.length);
      if (!rest.includes(mk0) && !mk0.includes(rest)) continue;
      if (v.url && imgAcceptable(v.url, ball, v.model)) return v.url;
    }
  }
  return '';
}

function fromBowlingComIndex(ball) {
  for (const e of indexCandidates(ball)) {
    if (e.url && imgAcceptable(e.url, ball, e.title)) return e.url;
  }
  /* 放寬：色款在名稱後方時（我們「Mix - Blue/Silver」vs 索引「mix blue silver」）
   * 用「型號 + 色款」的組合鍵再試一次。 */
  const brand = norm(ball.brand);
  const m = String(ball.model || '').toLowerCase();
  const parts = m.split(/\s*[-–—]\s*/).filter(Boolean);
  if (parts.length >= 2) {
    for (const combo of [parts.join(' '), parts.slice().reverse().join(' ')]) {
      const hit = bcIndex[norm(brand + ' ' + combo)];
      if (hit && hit.url && imgAcceptable(hit.url, ball, hit.title)) return hit.url;
    }
  }
  return '';
}

/* ---------- 來源 1：bowling.com 商品頁 ---------- */
/* 鍵一律小寫 → 查表時用 brand.toLowerCase()（大小寫不一致時才找得到） */
const BC_BRAND = {
  '900 global': '900global', 'roto grip': 'rotogrip', 'kr strikeforce': 'krstrikeforce',
  'on the ball bowling': 'ontheballbowling', 'columbia 300': 'columbia300',
};
async function fromBowlingCom(ball) {
  /* 品牌名可能大小寫不一致（Dv8 / DV8）→ 用小寫鍵查表 */
  const brand = BC_BRAND[String(ball.brand || '').toLowerCase()] || norm(ball.brand);
  const model = norm(ball.model);
  /* bowling.com 的 slug：<brand>-<model 去掉顏色後綴>-bowling-ball */
  const m = model.match(/^(.*?)(?=(pearl|solid|hybrid|poly|black|blue|red|green|gold|silver|pink|purple|white|clear|orange|yellow|teal|navy|bronze|chrome|carbon)\b|$)/);
  const core = (m && m[1]) || model;
  /* slug 候選：
   *   <brand>-<model>
   *   <brand>-<core>            （去掉顏色後綴）
   *   <brand>-<model>-bowling-ball
   *   <brand>-<core>-bowling-ball
   *   「- 」改成空格後的樣子（例：Mix - Blue/Silver → mix-blue-silver）
   */
  const dashModel = String(ball.model || '').toLowerCase()
    .replace(/\s*[-–—]\s*/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slugs = [...new Set([
    `${brand}-${model}`,
    `${brand}-${core}`,
    `${brand}-${model}-bowling-ball`,
    `${brand}-${core}-bowling-ball`,
    `${brand}-${dashModel}`,
    `${brand}-${dashModel}-bowling-ball`,
  ])];

  /* 官方拼字與我們的球名可能差一個字母
   * （例：Motiv「Apire Black Red Gold」官方是「Aspire Black Red Gold」）。
   * 逐一嘗試把型號裡的每個字母換成鄰近字母，slug 命中就採用。
   * 驗證階段仍會檢查圖片檔名是否含型號詞，所以不會誤配。
   */
  const typoSlugs = [];
  const alpha = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i < model.length && typoSlugs.length < 24; i++) {
    for (const ch of alpha) {
      if (ch === model[i]) continue;
      const alt = model.slice(0, i) + ch + model.slice(i + 1);
      typoSlugs.push(`${brand}-${alt}`);
      if (typoSlugs.length >= 24) break;
    }
  }
  for (const s of [...slugs, ...typoSlugs]) {
    const html = await get(`https://www.bowling.com/products/${s}.htm`);
    if (!html || !/productimages/.test(html)) continue;
    const imgs = [...html.matchAll(/cdn-images\.bowling\.com\/productimages\/([^"?]+)/g)].map(x => x[1]);
    for (const f of imgs) {
      const url = `https://cdn-images.bowling.com/productimages/${f}`;
      if (imgAcceptable(url, ball, f)) return url;
    }
  }
  return '';
}

/* ---------- 來源 1b：123Bowl 產品頁 ----------
 * URL 結構固定：/bowling-balls/<brand-slug>/<model-slug>/
 * 頁面 <title> 是「<Brand> <Model> Bowling Ball - 123Bowl」→ 型號可精準驗證。
 * 這個站收錄了很多 1990–2000 年代的停產老球
 * （Storm El Nino Wrath / Electrical Storm / Fire Power / Hot Shot /
 *   Lightning Flash / Meteor Flash / Thunder Flash），
 * 而 bowling.com 與 bowwwl 都沒有這些。
 */
/* 鍵一律小寫 → 查表時用 brand.toLowerCase()（大小寫不一致時才找得到） */
const BC123_BRAND = {
  '900 global': '900-global', 'roto grip': 'roto-grip', 'kr strikeforce': 'kr-strikeforce',
  'on the ball bowling': 'ontheballbowling', 'columbia 300': 'columbia-300',
  'storm': 'storm', 'motiv': 'motiv', 'brunswick': 'brunswick', 'ebonite': 'ebonite',
  'hammer': 'hammer', 'track': 'track', 'radical': 'radical', 'swag': 'swag',
  'dv8': 'dv8', 'pyramid': 'pyramid', 'elite': 'elite',
};
async function from123Bowl(ball) {
  const brand = BC123_BRAND[String(ball.brand || '').toLowerCase()];
  if (!brand) return '';
  const model = String(ball.model || '').toLowerCase()
    .replace(/\s*[-–—]\s*/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!model) return '';
  const html = await get(`https://123bowl.com/bowling-balls/${brand}/${model}/`);
  if (!html) return '';
  /* 頁面標題必須是這顆球 */
  const title = (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
  if (!new RegExp(norm(ball.model), 'i').test(norm(title))) {
    /* 名稱不同（例：型號含色款）→ 用型號核心詞再驗一次 */
    const core = modelWords(ball.model).filter(w => w.length > 3);
    if (!core.length || !core.some(w => norm(title).includes(w))) return '';
  }
  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (!og) return '';
  const img = og[1].replace(/^\/\//, 'https://');
  if (!imgAcceptable(img, ball, title)) return '';
  return img;
}

/* ---------- 來源 2：品牌官網產品頁 ---------- */
const BRAND_SITE = {
  '900 Global': 'https://www.900global.com',
  'Roto Grip': 'https://www.rotogrip.com',
  'Motiv': 'https://www.motivbowling.com',
  'Storm': 'https://www.stormbowling.com',
  'Brunswick': 'https://www.brunswick.com',
  'Ebonite': 'https://ebonite.com',
  'Hammer': 'https://hammerbowling.com',
  'Track': 'https://trackbowling.com',
  'Radical': 'https://radicalbowling.com',
  'Columbia 300': 'https://www.columbia300.com',
  'Swag': 'https://www.swagbowling.com',
};
function ogImage(html) {
  const m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (m) return m[1];
  const j = html.match(/"featured_image"\s*:\s*"([^"]+)"/);
  if (j) return j[1].replace(/\\u0026/g, '&');
  return '';
}
async function fromBrandSite(ball) {
  const base = BRAND_SITE[ball.brand];
  if (!base) return '';
  const slug = `${norm(ball.brand)}-${norm(ball.model)}-bowling-ball`;
  for (const u of [`${base}/products/${slug}`, `${base}/products/${norm(ball.model)}`]) {
    const html = await get(u);
    if (!html) continue;
    const img = ogImage(html);
    if (imgAcceptable(img, ball, img)) return img;
  }
  return '';
}

/* ---------- 找出疑似錯配 ---------- */
const BRAND_TOKENS = {
  rotogrip: ['rotogrip'], hammer: ['hammer'], ebonite: ['ebonite'], brunswick: ['brunswick'],
  storm: ['storm'], track: ['track'], radical: ['radical'], '900global': ['900global'],
  motiv: ['motiv'], swag: ['swag'], columbia: ['columbia'], dv8: ['dv8'],
  krstrikeforce: ['krstrikeforce'], pyramid: ['pyramid'], elite: ['elite'], faball: ['faball'],
};
function brandTokensOf(brand) {
  const n = norm(brand);
  const out = [];
  for (const [k, toks] of Object.entries(BRAND_TOKENS)) if (n.includes(norm(k))) out.push(...toks);
  return out;
}

const suspects = [];
for (const b of balls) {
  const file = primaryImg(b.img).split('/').pop();
  if (!file.endsWith('.webp')) continue;
  const key = byFile[file];
  if (!key) continue;
  const rec = imgs[key];
  /* 使用者手動上傳的圖 → 不動（永遠保留） */
  if (overrides[key]) continue;
  if (!rec?.url) continue;

  /* 可信來源白名單（與 check_ball_image_mismatch.mjs 一致）：
   * Wayback 上的 Storm 官網舊站球目錄
   *   .../stormbowling.com/img/balls/<數字>/ball-medium.jpg
   * 檔名裡的數字是 Storm 官方的球 ID，每顆球一個目錄 → 對應的就是該球。
   * 這些圖本來就是對的，不該被判定成錯配。
   */
  if (/web\.archive\.org/.test(rec.url) && /\/img\/balls\/\d+\//.test(rec.url)) continue;

  /* 品牌官網的檔案管理系統（Motivation 的 userfiles/filemanager/<hash>）
   * 檔名是內容雜湊，無法從檔名判讀型號 —— 但那是官網自己托管的檔案，
   * 抓取時是按球頁逐一對應的，本來就是對的。
   * （Motiv 官網全站 403，所以不能用 og:image 交叉驗證。）
   */
  if (/\/userfiles\/filemanager\//.test(rec.url)) continue;

  const url = norm(rec.url);
  const title = String(rec.title || '');
  const mw = modelWords(b.model);
  if (!mw.length) continue;

  /* 規則 A：圖片明顯不是球（球包、配件…）
   * 只有在「沒有任何『這是球』的標記」時才算配件。 */
  const rawUrl = String(rec.url || '');
  if ((NON_BALL.test(title) || NON_BALL.test(rawUrl)) && !IS_BALL_MARK.test(title + ' ' + rawUrl)) {
    suspects.push({ ball: b, key, rec, why: '圖片是配件/非球商品' });
    continue;
  }

  /* 規則 B：URL 檔名屬於別的品牌（且型號名不含該品牌詞） */
  const mine = new Set(brandTokensOf(b.brand));
  const mwAll = String(b.model || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(norm);
  const present = new Set();
  for (const [, toks] of Object.entries(BRAND_TOKENS)) {
    for (const t of toks) if (url.includes(norm(t))) { present.add(norm(t)); break; }
  }
  const others = [...present].filter(t => !mine.has(t) && !mwAll.some(w => w.includes(t) || t.includes(w)));
  if (others.length) {
    suspects.push({ ball: b, key, rec, why: `圖片屬於其他品牌（${others.join(', ')}）` });
    continue;
  }

  /* 規則 C：檔名與 title 都不含型號 */
  const id = idFromUrl(rec.url);
  const idOpaque = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(id) || /^bbm[a-z]{3,5}$/.test(id);
  const probes = [];
  if (title && title !== 'undefined') probes.push(norm(title));
  if (!idOpaque && id) probes.push(id);
  /* 容忍拼字差異（官方寫法與我們的球名可能差 1–2 個字母，
   * 例：Motiv「Apire」官方寫「Aspire」）。 */
  const rawHay = `${String(rec.url || '').split(/[?#]/)[0].replace(/[-_]/g, ' ')} ${title}`
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const typoOk = mw.some(w => w.length >= 5 && rawHay.some(h => h.length >= 5 && Math.abs(h.length - w.length) <= 2 && editDist(h, w) <= 1));
  if (probes.length && !typoOk && !probes.some(pr => mw.some(w => pr.includes(w)))) {
    suspects.push({ ball: b, key, rec, why: '圖片名稱不含該球型號' });
    continue;
  }

  /* 規則 D：色款錯配 —— 型號帶了顏色，但圖檔名的顏色跟型號完全沒有交集
   * → 那張圖是別的色款。
   * 例：Storm | Tropical Storm - Red / Black 的圖是 blue/yellow 那張；
   *     Columbia 300 | Jazz - Purple/Pink 的圖是 red/blue 那張。
   * 這些通常來自 bowwwl 的「<型號>-various-colors」頁 → 該頁只有一個色款的圖。 */
  const cm = colourMismatch(b, rec);
  if (cm) {
    suspects.push({
      ball: b, key, rec,
      why: `圖片是別的色款（檔名顏色 ${cm.fileColours}，該球顏色 ${cm.modelColours}）`,
      colourMismatch: cm,
    });
    continue;
  }

  /* 規則 D2：色款「部分不符」 → 也是別的色款的圖 */
  const cm2 = colourPartialMismatch(b, rec);
  if (cm2) {
    /* 只有在「真的有替代圖」時才當成錯配。
     * 有些球名帶的顏色在官方檔名裡本來就不出現
     * （例：Storm Lights Out TE - Black/Red 的官方檔名是
     *  storm-lights-out-te-black.png，red 是 logo 配色），
     * 這種不是錯配，卻沒有替代圖可換 → 不修、也不記為待解。 */
    const alt = fromColourways(b);
    if (!alt || norm(alt) === norm(rec.url)) continue;
    const need2 = (cm2.missing || '').split('/').filter(Boolean);
    const got2 = trueColourWords(rawFileName(alt));
    if (need2.length && !need2.every(c => got2.has(c))) continue;
    suspects.push({
      ball: b, key, rec,
      why: `圖片是別的色款（檔名顏色 ${cm2.fileColours}，該球顏色 ${cm2.modelColours}；缺 ${cm2.missing || '無'}／多 ${cm2.extra || '無'}）`,
      colourMismatch: cm2,
    });
  }
}

console.log(`=== 疑似錯配 ${suspects.length} 顆 ===`);

/* ---------- 嘗試修復 ---------- */
let fixed = 0, failed = 0;
for (const s of suspects) {
  const { ball, key, rec } = s;
  console.log(`\n${ball.brand} | ${ball.model}`);
  console.log(`  問題: ${s.why}`);
  console.log(`  現有: ${rec.url}`);

  let newUrl = '';
  let from = '';
  for (const [name, fn] of [
    ['colourways 色款圖', fromColourways],
    ['Storm 舊站存檔', fromWayback],
    ['bowwwl 型號頁', fromBowwwlModelPage],
    ['品牌官網 sitemap', fromBrandSitemap],
    ['bowwwl 索引', fromBowwwlIndex],
    ['bowling.com 目錄索引', fromBowlingComIndex],
    ['bowling.com 商品頁', fromBowlingCom],
    ['123Bowl 產品頁', from123Bowl],
    ['品牌���網', fromBrandSite],
  ]) {
    try { newUrl = await fn(ball); } catch (e) { newUrl = ''; }
    if (!newUrl) { await sleep(300); continue; }

    /* A fix must actually change the image, and the new filename must
     * contain the colour that was missing. Sources without colour
     * overlap (e.g. the generic <model>-various-colors image) leave
     * rule D2 unresolved -> that is not a fix, so try the next source. */
    if (s.colourMismatch && norm(newUrl) === norm(rec.url)) {
      console.log(`  [warn] ${name}: same image as current -> next source`);
      newUrl = "";
      await sleep(300);
      continue;
    }
    if (s.colourMismatch && s.colourMismatch.missing) {
      const need = s.colourMismatch.missing.split("/").filter(Boolean);
      const got = trueColourWords(rawFileName(newUrl));
      if (need.length && !need.every(c => got.has(c))) {
        console.log(`  [warn] ${name}: candidate filename lacks missing colour (${need.join("/")}) -> next source`);
        newUrl = "";
        await sleep(300);
        continue;
      }
    }

    from = name;
    break;
  }

  if (newUrl) {
    console.log(`  ✅ 修正（${from}）: ${newUrl}`);
    if (!DRY) {
      imgs[key] = { ...rec, url: newUrl, title: `${ball.brand} ${ball.model} Bowling Ball`, source: 'auto-fix', fixedFrom: from };
      delete unresolved[key];
      /* 標記縮圖過期 → 讓 download_ball_thumbs.mjs 重抓這張 */
      if (local[key]) { local[key] = { ...local[key], stale: true }; localDirty = true; }
    }
    fixed++;
  } else {
    console.log('  ⚠️ 找不到可靠替代（保留原圖）');
    unresolved[key] = {
      brand: ball.brand, model: ball.model, why: s.why,
      currentUrl: rec.url, triedAt: new Date().toISOString(),
    };
    failed++;
  }
  await sleep(200);
}

if (!DRY) {
  writeAtomic(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));
  writeAtomic(path.join(DIR, 'ball_image_unresolved.json'), JSON.stringify(unresolved, null, 2));
  if (localDirty) {
    writeAtomic(path.join(DIR, 'ball_images_local.json'), JSON.stringify(local, null, 1));
    console.log('已標記變更球的縮圖為過期（下次縮圖下載會重抓）');
  }
}
console.log(`\n✅ 修正 ${fixed} 顆、待解 ${failed} 顆${DRY ? '（dry-run，未寫檔）' : ''}`);
