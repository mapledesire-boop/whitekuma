/* 球圖錯配檢查
 *
 * 問題背景（2026-12-24 使用者回報「滑到不是球的圖片」）：
 *   某些來源站（尤其 bowlersparadise / Shopify）自己的 featured_image 就配錯了
 *   —— 產品的 featured_image 指向另一顆球的照片。
 *   實例：
 *     900 Global | Viking Conquest → 拿到 Roto Grip Hustle SOS 的圖
 *     Brunswick | Combat Hybrid   → 拿到 Roto Grip Gremlin Tour-X 的圖
 *   兩者的 sitemap image:title 寫的是正確的球名，但 image:loc 是別的球的檔名，
 *   所以「用 title 比對型號」完全看不出來 → 必須比對 URL 本身。
 *
 * 檢查方法：
 *   從圖片 URL 抽出「產品識別字串」（檔名），要求它包含該球的型號關鍵詞。
 *   顏色/材質詞（pearl、solid、hybrid、poly…）不算型號詞 → 排除。
 *
 * 用法：
 *   node scraper/check_ball_image_mismatch.mjs            # 報告 + 有問題時 exit 1
 *   node scraper/check_ball_image_mismatch.mjs --quiet    # 只在有問題時輸出
 */
import fs from 'node:fs';
import path from 'node:path';
import { primaryImg } from './ball_img.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const QUIET = process.argv.includes('--quiet');
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };

const db = read('bowling_db.json', []);
const balls = Array.isArray(db) ? db : (db.balls || []);
const imgs = read('ball_images.json', {});
const local = read('ball_images_local.json', {});
/* 使用者手動上傳的圖 → 不檢查（使用者自己放的，一定是對的） */
const overrides = read('ball_image_overrides.json', {});
const colourways = read('ball_colourways.json', {});

/* 色款圖候選：ball_colourways.json 裡每個色款各自的圖。
 * 這是「色款錯配」唯一可信的修正來源 → 檢查器只報那些
 * 真的有替代圖的球，否則每日流程會永遠卡在幾顆無法修的球上。 */
function colourwayImageFor(ball) {
  const mc = trueColourWords(ball.model);
  if (!mc.size) return '';
  const core = modelCoreWords(ball.model);
  if (!core.length) return '';
  let best = '', bestScore = 0;
  for (const [, v] of Object.entries(colourways)) {
    /* 品牌比對忽略大小寫（Dv8 / DV8 是同一個品牌） */
    if (!v || !v.image) continue;
    if (String(v.brand || '').toLowerCase() !== String(ball.brand || '').toLowerCase()) continue;
    const hc = colourWords(v.model || '');
    if (!hc.size) continue;
    if (![...mc].every(t => hc.has(t))) continue;
    const vCore = new Set(modelCoreWords(v.baseModel || v.model));
    let score = 0;
    for (const w of core) if ([...vCore].some(x => x.includes(w) || w.includes(x))) score++;
    if (score > bestScore) { bestScore = score; best = v.image; }
  }
  return bestScore > 0 ? best : '';
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 型號核心詞：去掉顏色詞與材質/表面處理詞（pearl、solid、hybrid…）
 * 這些不是「型號」的一部分。 */
function modelCoreWords(model) {
  return String(model || '').toLowerCase().split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter(w => !COLOUR_WORDS.has(w))
    .filter(w => !['pearl', 'solid', 'hybrid', 'urethane', 'reactive', 'polyester',
      'poly', 'plastic', 'sanded', 'rubber'].includes(w));
}

/* 從 URL 抽出產品識別字串（就是圖檔名）
 *
 * 所有來源的圖檔名都在路徑最後一段：
 *   Shopify CDN  /files/Brunswick-Danger-Zone-Bowling-Ball.png
 *   bowwwl       /public/balls/brunswick-demoliton-zone.png
 *   bowwwl       /node%3Afield_brand/hammer-arson.png   ← 要先 URL decode
 *   bowling.com  /productimages/900global-viking-conquest-bowling-ball-30304.jpg
 *   品牌官網     /cdn/shop/products/Wired_1600x1707_website.png
 */
function idFromUrl(u) {
  let p = String(u || '').split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch {}
  const segs = p.split('/').filter(Boolean);
  if (!segs.length) return null;
  return norm(segs[segs.length - 1]);
}

/* 顏色 / 材質 / 規格詞 → 出現這些不代表是另一顆球 */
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

/* 型號詞（去掉品牌前綴與非型號詞） */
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

/* 色款「部分不符」：型號的顏色沒有全部出現在圖檔名，或圖檔名多出型號沒有的顏色
 * → 也是別的色款的圖。
 * 規則 D 只看「完全沒有交集」→ 漏掉最常見的一類：
 *   Storm | Tropical Storm - Green / Yellow 的圖是 storm-tropical-storm-pearl-blue-yellow.png
 *   Motiv | Freestyle Pink Black 的圖是 motiv-freestyle-black-blue-front.png
 * 靠檔名就能確認是錯圖。 */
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

function modelWords(model) {
  /* 注意：要先用原始字串分詞，再各自正規化。
   * 若先 norm 再 split，會得到一整串（例如 "afterdarkpearlbluesilver"），
   * 型號詞就永遠比對不到。 */
  /* 長度門檻 2：像 "SOS"、"VP"、"UC3" 這種短型號碼也是有效型號詞 */
  return String(model || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map(w => norm(w))
    .filter(w => w.length > 2 && !NON_MODEL.has(w));
}

/* 品牌 token → 圖片 URL 裡若出現「別的品牌」就是錯配 */
const BRAND_TOKENS = {
  rotogrip: ['rotogrip', 'roto-grip', 'rotogriphustle'],
  hammer: ['hammer'],
  ebonite: ['ebonite'],
  brunswick: ['brunswick'],
  storm: ['storm'],
  track: ['track'],
  radical: ['radical'],
  '900global': ['900global'],
  motiv: ['motiv'],
  swag: ['swag'],
  columbia: ['columbia'],
  dv8: ['dv8'],
  krstrikeforce: ['krstrikeforce', 'kr-strikeforce'],
  pyramid: ['pyramid'],
  elite: ['elite'],
  faball: ['faball'],
};
function brandTokensOf(brand) {
  const n = norm(brand);
  const out = [];
  for (const [key, toks] of Object.entries(BRAND_TOKENS)) {
    /* 正規化後的品牌名比對：'900 Global' → '900global'、'Roto Grip' → 'rotogrip' */
    const nk = norm(key);
    if (nk && n.includes(nk)) out.push(...toks.map(norm));
  }
  return out;
}

/* 反查：球的本地縮圖 → 對應的 ball_images 記錄 */
const byFile = {};
for (const [k, v] of Object.entries(local)) if (v?.file) byFile[v.file] = k;

const mismatches = [];
for (const b of balls) {
  const file = primaryImg(b.img).split('/').pop();
  if (!file.endsWith('.webp')) continue;
  const key = byFile[file];
  if (!key) continue;
  if (overrides[key]) continue;
  const rec = imgs[key];
  if (!rec?.url) continue;

  const url = norm(rec.url);
  const id = idFromUrl(rec.url);
  if (!id) continue;

  /* 可信來源白名單：這些來源的圖檔名本來就不含型號，但不是錯配。
   *
   * 1. Wayback 上的 Storm 官網舊球目錄：
   *    .../stormbowling.com/img/balls/<數字>/ball-medium.jpg
   *    檔名裡的數字是 Storm 官方的球 ID，每顆球一個目錄 → 對應的就是該球。
   *    （抓取時是按球的頁面網址逐顆對應的，2026-12-24 人工確認過。）
   * 2. bowwwl 的 /node%3Afield_brand/ 與 styles 路徑：檔名即型號。
   */
  if (/web\.archive\.org/.test(rec.url) && /\/img\/balls\/\d+\//.test(rec.url)) continue;
  /* 品牌官網檔案管理系統（Motiv 的 userfiles/filemanager/<hash>）：
   * 檔名是內容雜湊，無法從檔名判讀型號，但那是官網自己托管、逐一對應的檔案。 */
  if (/\/userfiles\/filemanager\//.test(rec.url)) continue;
  if (/cdn-images\.bowling\.com\/productimages\//.test(rec.url)) {
    /* bowling.com 的檔名格式為 <brand>-<model>-bowling-ball-<id>.jpg，
     * 型號詞比對照常適用，這裡不設白名單。 */
  }

  /* 判斷依據：以「圖片來源記錄的 title」為主，URL 檔名為輔。
   *
   * 為什麼 title 優先：
   *   很多來源的圖檔名不可判讀（1.commercebuild.com 的 BBMRXD、
   *   bigcommerce 的 UUID），但 title 一律寫對產品名（如 "Hustle Sos"）。
   *   反過來，某些來源的 title 正確但檔名是別的球（bowlersparadise 的
   *   featured_image 配錯）—— 那種情況 title 會指出真相。
   *
   * 型號詞比對容許：
   *   - 色款共用主圖（Afterburner - Purple/Black 用 Afterburner 的圖）
   *   - 型號有多詞（Knock Out Black and Blue）
   *   - 官方命名略有出入（Demolition / demoliton）
   *   - 短型號（SOS、VP、UC3）
   */
  const mw = modelWords(b.model);
  if (!mw.length) continue;

  const title = norm(rec.title || '');
  const idOpaque = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(id) || /^bbm[a-z]{3,5}$/.test(id);

  /* 可判讀的證據：title（若存在）優先，否則用 URL 檔名 */
  const probes = [];
  if (title && title !== 'undefined') probes.push({ src: 'title', text: title });
  if (!idOpaque && id) probes.push({ src: 'url', text: id });

  /* 容忍拼字差異（官方寫法與我們的球名可能差 1–2 個字母，
   * 例：Motiv「Apire」官方寫「Aspire」）。 */
  const rawHay = `${String(rec.url || '').split(/[?#]/)[0].replace(/[-_]/g, ' ')} ${title}`
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const typoOk = mw.some(w => w.length >= 5 && rawHay.some(h => h.length >= 5 && Math.abs(h.length - w.length) <= 2 && editDist(h, w) <= 1));

  /* 色款比對：型號帶了顏色，但圖檔名的顏色跟型號完全沒有交集
   * → 那張圖是別的色款（例：Tropical Storm - Red/Black 的圖是 blue/yellow 那張）。
   * 先於型號比對判斷：型號詞往往會對上（「tropicalstorm」），但色款是錯的。 */
  const cm = colourMismatch(b, rec);
  if (cm) {
    mismatches.push({
      ball: `${b.brand} | ${b.model}`, key,
      reason: `圖片是別的色款（檔名顏色 ${cm.fileColours}，該球顏色 ${cm.modelColours}）`,
      title: rec.title, url: rec.url,
    });
    continue;
  }

  /* 色款「部分不符」 → 也是別的色款的圖 */
  const cm2 = colourPartialMismatch(b, rec);
  if (cm2) {
    /* 只有在「真的有替代圖」時才回報。
     * 有些球名帶的顏色在官方檔名裡本來就不出現
     * （例：Storm Lights Out TE - Black/Red 的官方檔名是
     *  storm-lights-out-te-black.png，red 是 logo 配色），
     * 這種不是錯配，卻沒有替代圖可換 →
     * 回報它只會讓每日流程永遠卡住。 */
    const alt = colourwayImageFor(b);
    if (!alt || norm(alt) === norm(rec.url)) continue;
    const need = (cm2.missing || '').split('/').filter(Boolean);
    const got = trueColourWords(rawFileName(alt));
    if (need.length && !need.every(c => got.has(c))) continue;
    mismatches.push({
      ball: `${b.brand} | ${b.model}`, key,
      reason: `圖片是別的色款（檔名顏色 ${cm2.fileColours}，該球顏色 ${cm2.modelColours}；缺 ${cm2.missing || '無'}／多 ${cm2.extra || '無'}）`,
      title: rec.title, url: rec.url,
    });
    continue;
  }

  /* 所有可判讀的證據都不含型號詞 → 錯配 */
  const matched = probes.some(pr => mw.some(w => pr.text.includes(w))) || typoOk;
  if (!matched && probes.length) {
    mismatches.push({
      ball: `${b.brand} | ${b.model}`, key,
      reason: '圖片來源記錄的名稱不含該球型號（title 與檔名都不符）',
      title: rec.title, url: rec.url,
    });
    continue;
  }

  /* 品牌比對：URL 檔名裡出現別的品牌，且該品牌不是型號名的一部分
   *   （Brunswick | Radical Inferno → 檔名 brunswick-radical-inferno 是正常的）
   */
  const mine = new Set(brandTokensOf(b.brand));
  const mwAll = String(b.model || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w => norm(w));
  const presentTokens = new Set();
  for (const [, toks] of Object.entries(BRAND_TOKENS)) {
    for (const t of toks) {
      const nt = norm(t);
      if (url.includes(nt)) { presentTokens.add(nt); break; }
    }
  }
  const otherBrands = [...presentTokens].filter(t => !mine.has(t) && !mwAll.some(w => w.includes(t) || t.includes(w)));
  if (otherBrands.length) {
    mismatches.push({
      ball: `${b.brand} | ${b.model}`, key,
      reason: `圖片 URL 屬於其他品牌（${otherBrands.join(', ')}）`,
      title: rec.title, url: rec.url,
    });
    continue;
  }

}

if (!QUIET || mismatches.length) {
  console.log(`檢查 ${balls.length} 顆球 → 疑似錯配 ${mismatches.length} 筆`);
}
for (const m of mismatches.slice(0, 40)) {
  console.log(`❌ ${m.ball}`);
  console.log(`   ${m.reason}`);
  console.log(`   title: ${m.title}`);
  console.log(`   url:   ${m.url}`);
}

if (mismatches.length) {
  console.error(`\n❌ 球圖錯配檢查失敗：${mismatches.length} 筆`);
  process.exit(1);
}
if (!QUIET) console.log('✅ 球圖錯配檢查通過');
