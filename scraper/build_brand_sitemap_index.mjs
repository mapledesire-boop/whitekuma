/* 建立「品牌官網 sitemap 圖片索引」（球名 → 官方球照）
 *
 * 為什麼需要：
 *   使用者回報「滑到不是球的圖片」。來源站（bowlersparadise 等）的
 *   featured_image 本身配錯 —— Storm Fast 拿到 KR Strikeforce 球包圖、
 *   Swag Ace 拿到 ELITE 球包圖、Columbia 300 World Beater 拿到 Wired 圖。
 *   爬蟲層級擋不掉，必須「換一個來源重新取圖」。
 *
 *   品牌官網的 Shopify sitemap 同時提供 <image:title>（球名）與
 *   <image:loc>（圖片 URL），可以精準比對型號 → 最不容易配錯。
 *
 * 支援的 sitemap 格式：
 *   - sitemapindex → 找 products / images 子 sitemap
 *   - urlset + <image:image><image:loc> + <image:title>
 *   - urlset + <url><loc> + <image:loc>（無 title → 用 URL slug 當型號）
 *
 * 快取：.brand_sitemap_index_cache.json（一天）
 *
 * 用法：node scraper/build_brand_sitemap_index.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const CACHE = path.join(DIR, '.brand_sitemap_index_cache.json');
const UA = 'Mozilla/5.0 (compatible; whitekuma-index-builder/1.0)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return '';
    return await r.text();
  } catch { return ''; }
}

const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/* 品牌官網 → sitemap 入口 */
const SITEMAP_ROOTS = {
  'Columbia 300': ['https://columbia300.com/sitemap.xml'],
  'Swag': ['https://www.swagbowling.com/wp-sitemap.xml'],
  'Storm': ['https://stormbowling.com/sitemap_index.xml', 'https://www.stormbowling.com/sitemap_index.xml'],
  'Motiv': ['https://www.motivbowling.com/sitemap.xml'],
  'Brunswick': ['https://www.brunswick.com/sitemap.xml'],
  'Ebonite': ['https://ebonite.com/sitemap.xml'],
  'Hammer': ['https://hammerbowling.com/sitemap.xml'],
  'Track': ['https://trackbowling.com/sitemap.xml'],
  'Radical': ['https://radicalbowling.com/sitemap.xml'],
  'Roto Grip': ['https://www.rotogrip.com/sitemap.xml'],
  '900 Global': ['https://www.900global.com/sitemap.xml'],
  'DV8': ['https://dv8bowling.com/sitemap.xml'],
  'KR Strikeforce': ['https://krstrikeforce.com/sitemap.xml'],
  'On The Ball Bowling': ['https://ontheballbowling.com/sitemap.xml'],
};

/* 非球商品：衣服、帽子、油、配件、文件…
 * 品牌官網的 sitemap 會把這些跟球混在一起（Swag 尤其嚴重），
 * 索引裡若混進這些 → 自動修復時會把衣服的圖配給球。 */
/* 明顯不是球的商品（衣服、配件、周邊…）
 *
 * 重要：這裡的每個詞都跟**真球名**交叉測試過。
 * 下列詞一開始是單字比對，但會誤傷真球：
 *   team  → Storm | Team Storm（6 色款）、Brunswick | Team Brunswick White Viz-A-Ball
 *   grip  → Roto Grip | Attention Grip
 *   ring  → OnTheBallBowling | Let Freedom Ring
 *   tape  → OnTheBallBowling | Police Dept Yellow Tape
 *   support → OnTheBallBowling | Pabst Support Your Local Bartender Ball
 * → 這些改成「片語」比對，只打那個明確是配件的組合。 */
const NON_BALL_PRODUCT = /\b(shirt|tshirt|tee|polo|hoodie|sweater|sweatshirt|jersey|jerzee|pullover|beanie|cap|hat|trucker|snapback|visors?|sock|shoe|sneaker|towel|shammy|blanket|sherpa|oil|kit|holder|hand|pointer|tote|backpack|bags?|cases?|gifts?|deals?|sales?|shop|store|history|about|contact|faq|guide|news|blog|event|career|privacy|terms|shipping|warranty|apparel|merch|staff|membership|league|tournament|scarf|vest|jacket|shorts|pants|bracelet|necklace|wallet|sleeve|cleaner|zip|ball\s*bag|bowling\s*bag)\b/i;

/* 需要用片語才不會誤傷真球的配件詞 */
const NON_BALL_ACCESSORY = /\b(bowling|pro|pro\s*b|tournament)\s+grip\b|\bgrip\s*(bag|bottle|wax|roller|holder|pack|tube)\b|\btech(nical)?\s*support\b|\bsupport\s*(bag|kit|page|phone)\b|\bjewel(ry|lry)\b|\b(cleaning|replacement|measuring)\s*tape\b/i;

/* 特別容易誤傷的兩個詞，要用「片語」而不是單字：
 * - pin：保齡球「插針」是配件（Marble Pin / Graffiti Pin / On Fire Pin），
 *   但 Ebonite | Pin Slasher、Exclusive | Pin Punisher 是**真的球** → 不能用 \bpin\b。
 * - golf：Teed Off Golf 是高爾夫球，不是保齡球。
 * - roller：Single/Double/Triple Roller 是「球滾輪架」配件，不是球。 */
const NON_BALL_PHRASE = /\b(marble|graffiti|on\s*fire|engraved|helmet|swirl)\s+pins?\b|\bteed\s*off\s*golf\b|\b\d*\s*-?\s*ball\s+roller\b|\b(single|double|triple|four\s*ball|4x4)\s+roller\b/i;

/* 明顯不是球的型號名（行銷用語、球隊、大學…）
 * 注意：不能要求「型號名必須含 ball/pearl 之類的詞」——
 * Columbia 300 的正式球名（SAVAGE、CHAOS、Wrath、Wow…）本來就沒有那些詞。
 *
 * 也不能用單字比對（\bteam\b / \bchampion\b / \buniversity\b），
 * 因為這些是**真的球名**：
 *   Storm | Team Storm（6 個色款）、Brunswick | Team Brunswick White Viz-A-Ball、
 *   Ebonite | Champion、KR Strikeforce | NCAA Paint Splash University of Alabama…
 * → 一律改用「片語」比對，只打那些明顯是行銷用語的組合。 */
const NOT_A_BALL = /\b(performance\s*line|adhesion\s*(promotion\s*)?technology|resurfacing\s*technology|apparel\s*line|merch\s*line)\b/i;

/* 導覽頁 / 分類頁名稱：不是球名。
 * 品牌官網的 sitemap 會把分類頁也列出來，型號欄位會是
 * 「balls」「current」「accessories」「tape」「poly」這種字。
 * 它們的圖是 SEO 佔位圖（例如 DV8 / Radical 的
 * production/general/_1200x630_crop_center-center_.../seo_image_dv8），
 * 一旦被配給球 → 會顯示成官網的宣傳橫幅而不是球照。 */
const NAV_PAGE_NAMES = new Set([
  'balls', 'ball', 'current', 'current balls', 'all balls', 'accessories',
  'accessory', 'tape', 'tapes', 'products', 'shop', 'sale', 'new',
  'new arrivals', 'best sellers', 'clearance', 'gift cards', 'club',
  'bowling balls', 'bowling ball', 'poly', 'plastic', 'spare', 'spares',
  'retired swag bowling balls', 'balls and accessories', 'ball accessories',
]);

/* 判斷某筆索引條目是不是明顯的非球商品 */
function isNonBall(model) {
  const m = String(model || '').trim().toLowerCase();
  if (NAV_PAGE_NAMES.has(m)) return true;
  return NON_BALL_PRODUCT.test(model)
    || NOT_A_BALL.test(model)
    || NON_BALL_PHRASE.test(model)
    || NON_BALL_ACCESSORY.test(model);
}

/* 同一張圖被 4 筆以上共用 → 那是佔位圖 / 導覽圖，不是個別球照。
 * 實例：DV8 的 seo_image_dv8 同時掛在 balls / current / tape / accessories
 * 等 10 個條目上；Storm 的 Storm_SpareBalls 同時掛在 2 個條目上。 */
function dropSharedPlaceholderImages(index) {
  const byUrl = new Map();
  for (const [k, v] of Object.entries(index)) {
    const u = v?.url || '';
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(k);
  }
  let removed = 0;
  for (const [, keys] of byUrl) {
    if (keys.length < 4) continue;
    for (const k of keys) { delete index[k]; removed++; }
  }
  return removed;
}

const dayKey = new Date().toISOString().slice(0, 10);
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}

/* 續跑：快取是今天的，但有些品牌還沒抓完（上次中斷）→ 只補那些品牌。
 * 如果所有品牌都完成了 → 快取命中，直接結束。
 *
 * 為什麼需要：Storm 官網有 621 個產品頁要抓，整輪很久；
 * 中途被砍時若只存檔不記「哪些品牌完成了」，
 * 下一次會以為快取已滿而直接跳過 → 永遠補不上那半套。 */
const doneBrands = new Set(cache.day === dayKey ? (cache.done || []) : []);

/* 全部品牌都做完了 → 快取命中，直接結束 */
const allBrands = Object.keys(SITEMAP_ROOTS);
if (doneBrands.size && allBrands.every(b => doneBrands.has(b))) {
  /* 快取命中也照樣清理舊條目：
   * 續跑跳過的品牌是用「舊版寬鬆規則」建的，不清的話
   * T-shirt / hoodie / 大學聯名球衣會留在索引裡當成比對來源。 */
  let hitRemoved = 0;
  const hitIndex = { ...(cache.index || {}) };
  for (const [k, v] of Object.entries(hitIndex)) {
    if (isNonBall(v.model)) { delete hitIndex[k]; hitRemoved++; }
  }
  hitRemoved += dropSharedPlaceholderImages(hitIndex);
  if (hitRemoved) {
    console.log(`🧹 快取命中：清掉 ${hitRemoved} 筆不符合規則的舊條目`);
    fs.writeFileSync(CACHE, JSON.stringify({ ...cache, index: hitIndex }, null, 1));
  }
  console.log(`快取命中：${Object.keys(hitIndex).length} 筆（${cache.day}，全部品牌已完成）`);
  process.exit(0);
}

const index = cache.day === dayKey && cache.index ? { ...cache.index } : {};

/* checkpoint：每抓完一個品牌就寫一次快取。
 * 為什麼需要：Storm 官網有 621 個產品頁要抓，整輪要跑很久，
 * 中途被砍（CI timeout / 記憶體）時，如果只在最後寫檔就會全部白費，
 * 下一次又要從頭抓。逐品牌存檔 → 中斷時已完成的部分仍然保留。 */
let lastCheckpoint = 0;
function checkpoint(force = false) {
  const now = Date.now();
  if (!force && now - lastCheckpoint < 15000) return;
  lastCheckpoint = now;
  try {
    fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index, done: [...doneBrands] }, null, 1));
  } catch { /* 寫不進去就下次再存 */ }
}

function addRecord(brand, title, url, page) {
  const key = norm(brand + ' ' + title);
  if (!key || !url) return;
  /* 排除非球商品（衣服、帽子、油、配件…）。
   * Swag 官網的 sitemap 混了很多 T-shirt / hoodie / hat / 技術文件，
   * 這些進索引後會被當成球圖來源 → 圖片錯配的來源之一。
   * 判斷依據：型號名不含任何球樣特徵詞。 */
  if (NON_BALL_PRODUCT.test(title)) return;
  /* 明顯不是球的名稱（球隊、大學、行銷用語…） */
  if (NOT_A_BALL.test(title)) return;
  /* 配件片語（pin / golf ball / roller） */
  if (NON_BALL_PHRASE.test(title)) return;
  /* 配件片語（grip / support / ring / tape…） */
  if (NON_BALL_ACCESSORY.test(title)) return;
  /* 導覽頁 / 分類頁名稱（balls / current / accessories…） */
  if (NAV_PAGE_NAMES.has(String(title || '').trim().toLowerCase())) return;
  if (!index[key]) index[key] = { brand, model: title, url, page };
}

/* 解析 urlset：同時抓 <image:loc> 與 <image:title> */
function parseUrlset(xml, brand) {
  let n = 0;
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const block = m[1];
    const loc = block.match(/<loc>([^<]+)<\/loc>/);
    if (!loc) continue;
    const page = loc[1].trim();

    const imgLoc = block.match(/<image:loc>([^<]+)<\/image:loc>/);
    if (!imgLoc) continue;
    const img = imgLoc[1].trim();

    /* 型號：優先 image:title，否則用頁面 URL 的 slug */
    const imgTitle = block.match(/<image:title>([^<]*)<\/image:title>/);
    let title = imgTitle ? imgTitle[1].trim() : '';
    if (!title) {
      const slug = page.split('/').filter(Boolean).pop() || '';
      title = decodeURIComponent(slug).replace(/\.(html?|php)$/i, '').replace(/[-_]+/g, ' ');
    }
    if (!title) continue;
    addRecord(brand, title, img, page);
    n++;
  }
  return n;
}

/* 從產品頁 HTML 挑出真正的球體照片。
 *
 * 為什麼不能只用 og:image：
 *   Storm 官網的 og:image 是「產品代碼圖」（contents/BBMVIO/BBMVIO.png），
 *   那是內部料號的示意圖，不是球 → 拿去當球圖會全部錯配。
 *   真正的球照是頁面裡 product_pages/Balls/<Brand>/<Ball>/<file>.png 的連結。
 *   同一個路徑下還混著 .pdf（技術資料表）與 .html（影片輪播）→ 只取圖檔。 */
function pickImage(html) {
  const imgExt = /\.(?:png|jpe?g|webp)(?:\?[^"'<>]*)?/i;
  const allLinks = [...html.matchAll(/(?:href|src)="([^"]+)"/gi)].map(x => x[1]);
  const ballImgs = allLinks.filter(u =>
    /product_pages\/Balls\//i.test(u) && imgExt.test(u)
    && !/video-carousel|\.pdf/i.test(u)
    /* 排除模板變數（${sku} / '+attributeValue+'）與說明圖 */
    && !/\$\{|\+attributeValue\+|\/Tech_Spec_Icons\/|\/Sequencing\/|\/Coresequencing\//i.test(u));
  if (ballImgs.length) {
    /* 只認真正的球體渲染圖。
     *
     * Storm 官網 product_pages/Balls/... 底下同時混著：
     *   - xxx_NoShadow.png / xxx 3D Ball.png  → 真的球體渲染圖 ✔
     *   - BBMVIO.png / EOS.png / Ion_Max.png    → 產品代碼圖（內部料號示意）✘
     * 所以不能「有 product_pages/Balls 連結就用」，
     * 必須命中 NoShadow / 3D Ball，否則會把料號圖配給球。
     * 排除 teaser / hero / maintenance / tech data（宣傳圖或 PDF 封面）。 */
    const junk = /teaser|hero|maintenance|tech|adsheet|ad-sheet|data|thumb/i;
    const isBallRender = u => /noshadow|3d\s*ball/i.test(u) && !junk.test(u);
    /* 優先用 NoShadow / 3D Ball 的渲染圖；
     * 沒有就用任何 product_pages/Balls 底下的圖
     * （實測 BBMVXD.png = Equinox Solid 真球照、BBMVCN.png = Concept 真球照，
     *   這些檔名雖像料號但仍是球圖）。 */
    const pick = ballImgs.find(isBallRender)
      || ballImgs.find(u => !junk.test(u))
      || '';
    if (pick) return pick.replace(/&amp;/g, '&');
  }
  /* 其他品牌用 og:image */
  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (!og) return '';
  const img = og[1];
  if (/logo|icon|favicon/i.test(img)) return '';
  if (/commercebuild\.com.*\/contents\/BBM/i.test(img)) return '';  /* Storm 產品代碼圖 */
  return img;
}

async function walk(brand, url, depth = 0) {
  const xml = await get(url);
  if (!xml || depth > 3) return 0;
  let n = 0;

  if (/<sitemapindex/i.test(xml)) {
    /* 索引 → 只跟 products / images / p 各類子 sitemap */
    const kids = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(x => x[1].replace(/&amp;/g, '&').trim());
    for (const k of kids) {
      if (!/product|image|page|category|content|brand/i.test(k)) continue;
      n += await walk(brand, k, depth + 1);
    }
  } else if (/<urlset/i.test(xml)) {
    n = parseUrlset(xml, brand);
    /* 沒有 image:loc 的 urlset（例如 Storm）→ 改抓產品頁的 og:image */
    if (n === 0) {
      const pages = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
        .map(x => x[1].trim())
        .filter(u => /bowling-ball|\/products\//i.test(u));
      console.log(`    ${brand}: ${pages.length} 個產品頁待抓`);
      /* 並行抓頁面（8 路）。Storm 有 621 頁，序列抓要 7 分鐘以上，
       * 在 CI 的 90 分鐘 timeout 內很危險 → 並行拉快到 1 分鐘左右。 */
      const CONC = 8;
      let idx = 0;
      let got = 0;
      async function worker() {
        while (idx < pages.length) {
          const pg = pages[idx++];
          const html = await get(pg);
          if (!html) continue;
          const img = pickImage(html);
          if (!img) continue;
          const slug = decodeURIComponent(pg.split('/').filter(Boolean).pop() || '')
            .replace(/\.(html?|php)$/i, '')
            .replace(/[-_]+/g, ' ')
            .replace(/\s*bowling ball\s*$/i, '')
            .trim();
          if (!slug) continue;
          addRecord(brand, slug, img, pg);
          got++;
          checkpoint();
        }
      }
      await Promise.all(Array.from({ length: CONC }, worker));
      n = got;
    }
  }
  return n;
}

for (const [brand, roots] of Object.entries(SITEMAP_ROOTS)) {
  if (doneBrands.has(brand)) {
    console.log(`  ${brand}: 已完成（續跑跳過）`);
    continue;
  }
  let total = 0;
  for (const r of roots) {
    const got = await walk(brand, r);
    if (got > 0) { total += got; break; }
    await sleep(200);
  }
  console.log(`  ${brand}: ${total} 筆`);
  doneBrands.add(brand);
  checkpoint(true);
  await sleep(300);
}

/* 清掉不符合規則的舊條目。
 * 續跑機制會跳過已完成的品牌 → 那些品牌是用「舊版過濾規則」建的，
 * 舊規則比現在寬鬆（例如 Swag 的 T-shirt / hoodie 會混進來）。
 * 不清的話，這些非球商品會進到自動修復的比對來源裡 → 圖片錯配。
 * 只刪「本來就不該在索引裡」的條目，不影響任何既有球資料。 */
const beforeClean = Object.keys(index).length;
let removed = 0;
for (const [k, v] of Object.entries(index)) {
  if (isNonBall(v.model)) {
    delete index[k];
    removed++;
  }
}
removed += dropSharedPlaceholderImages(index);
if (removed) console.log(`🧹 清掉 ${removed} 筆不符合規則的舊條目（${beforeClean} → ${Object.keys(index).length}）`);

fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index, done: [...doneBrands] }, null, 1));
console.log(`\n✅ 索引 ${Object.keys(index).length} 筆 → scraper/.brand_sitemap_index_cache.json`);
