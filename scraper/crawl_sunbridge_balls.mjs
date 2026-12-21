/* 抓 SUNBRIDGE 自有品牌保齡球
 *
 * 來源：https://www.sunbridge-group.com/product/product_cat/ball/
 *   Sunbridge 是日本保齡球設備商／總代理（Brunswick / RADICAL / DV8 / HAMMER /
 *   EBONITE / TRACK BOWLING / DEXTER 都是它代理），自有品牌只有 SUNBRIDGE。
 *
 * 為什麼要單獨抓：
 *   - 美國站的 ReRack / bowwwl / 123Bowl 都查不到 SUNBRIDGE 自有品牌（2022 DIO、2025 JUST A WAY）
 *   - 官方站的規格最完整（封面材質、核心、對稱性、硬度、分磅數 RG、上市日期），
 *     台灣球友買得到（代理進口），所以納入資料庫
 *
 * 規格解析規則（產品頁規格表「ボール名 / ブランド / ボールカラー / カバーストック /
 * カバータイプ / コア / コア属性 / 表面加工 / 硬度 / RG（◯P） / ウェイト /
 * 適正レーンコンディション / 発売月」）：
 *   カバーストック   → coverstock
 *   カバータイプ     → coverType（Pearl / Solid / Hybrid / Polyester / Urethane）
 *   コア            → core
 *   コア属性         → coreType（対称 → Symmetric / 非 → Asymmetric）
 *   表面加工         → finish
 *   硬度            → hardness
 *   RG（◯P）        → 分磅數 RG（MAX 為代表值）／MIN／DIFF
 *   ボールカラー    → color
 *   ウェイト         → weight
 *   適正レーンコンディション → condition
 *   発売月          → released（YYYY-MM）
 *
 * 核心對稱性：規格表只寫「3PIECE（対称）」這種形式，
 *   沒有直接寫對稱性 → 另外用站的分類篩選（product_ball_core[]）反查
 *   （對稱: 3piece / 2piece / dynamicore / 3piece-dot / dynamicore-dot；
 *     非對稱: 同名 + -asymmetric）。
 *
 * 輸出：scraper/sunbridge_balls.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const BASE = 'https://www.sunbridge-group.com';
const CATEGORY = `${BASE}/product/product_cat/ball/`;
const BRAND_FILTER = 'sunbridge-ball';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30000);
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en' }, signal: ctl.signal });
      clearTimeout(t);
      if (res.ok) return await res.text();
    } catch { /* retry */ }
    await sleep(1200);
  }
  return null;
}

const decodeEntities = s => s
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;/g, '-').replace(/&#8217;/g, "'")
  .replace(/&trade;/g, '™').replace(/&reg;/g, '®');

const stripTags = s => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/* 核心對稱性：站內分類篩選值（対称/非）→ 我們的 coreType */
const CORE_SYMMETRIC_FILTERS = ['3piece', '2piece', 'dynamicore', '3piece-dot', 'dynamicore-dot'];

/* 規格表「コア」只寫磅數區間時的核心名（出自官方型錄 PDF） */
const CORE_NAMES_BY_RANGE = {
  '8〜11P': 'パンケーキコア',
  '12〜16P': 'ハンマーヘッドコア',
};

/* 從規格表抓出 key → value（值可能是多行，用 ' / ' 連接） */
function parseSpecTable(html) {
  const out = {};
  for (const m of html.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const row = m[0];
    const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(x => x[1]);
    if (cells.length < 2) continue;
    const label = stripTags(cells[0]).replace(/[：:]\s*$/, '').trim();
    const value = stripTags(cells.slice(1).join(' ')).trim();
    if (!label || !value) continue;
    if (!out[label]) out[label] = value;
  }
  return out;
}

/* 解析「RG（◯P）」欄位 → { [pound]: {rg,rgMin,rgDiff} } */
function parseWeightRg(specs) {
  const out = {};
  for (const [label, value] of Object.entries(specs)) {
    const m = label.match(/^RG\s*[（(]([^）)]+)[）)]\s*$/);
    if (!m) continue;
    const range = m[1];
    const max = (value.match(/RG\s*MAX\s*[：:]\s*([0-9.]+)/) || [])[1] || '';
    const min = (value.match(/RG\s*MIN\s*[：:]\s*([0-9.]+)/) || [])[1] || '';
    const diff = (value.match(/RG\s*DIFF\s*[：:]\s*([0-9.]+)/) || [])[1] || '';
    if (!max) continue;
    /* "12〜16P" → 12..16；"15P" → 15 */
    const nums = range.match(/(\d+)\s*[〜~-]\s*(\d+)/);
    let from, to;
    if (nums) { from = +nums[1]; to = +nums[2]; }
    else {
      const one = range.match(/(\d+)/);
      if (!one) continue;
      from = to = +one[1];
    }
    for (let p = from; p <= to; p++) {
      out[String(p)] = { rg: max, rgMin: min, rgDiff: diff };
    }
  }
  return out;
}

/* 封面材質 → coverType */
function mapCoverType(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return '';
  if (t.includes('ポリエステル') || t.includes('polyester')) return 'Polyester';
  if (t.includes('ウレタン') || t.includes('urethane')) return 'Urethane';
  if (t.includes('パール') || t.includes('pearl')) return 'Pearl';
  if (t.includes('ハイブリッド') || t.includes('hybrid')) return 'Hybrid';
  if (t.includes('ソリッド') || t.includes('solid')) return 'Solid';
  if (t.includes('ポリマー') || t.includes('polymer')) return 'Polymer';
  return '';
}

/* 從頁面抓主圖（ball_* / lineup_* 這類產品圖，不取版頭素材） */
function pickBallImage(html) {
  const tags = [...html.matchAll(/<img[^>]+>/g)].map(x => x[0]);
  const urls = [];
  for (const tag of tags) {
    const src = (tag.match(/data-src="([^"]+)"/) || tag.match(/src="([^"]+)"/) || [])[1];
    if (!src || !/wp-content\/uploads/.test(src)) continue;
    if (/product_|logo|banner|placeholder|icon_|theme|sunbridge-icon/i.test(src)) continue;
    urls.push(decodeEntities(src));
  }
  const front = urls.find(u => /ball_\w+\.png$/i.test(u)) || urls.find(u => /lineup_\d+[^/]*\.png$/i.test(u));
  if (front) return front;
  return urls[0] || '';
}

/* 抓核心剖面圖 */
function pickCoreImage(html) {
  const tags = [...html.matchAll(/<img[^>]+>/g)].map(x => x[0]);
  for (const tag of tags) {
    const src = (tag.match(/data-src="([^"]+)"/) || tag.match(/src="([^"]+)"/) || [])[1];
    if (!src || !/wp-content\/uploads/.test(src)) continue;
    if (/core_\w+\.(jpg|jpeg|png)/i.test(src)) return decodeEntities(src);
  }
  return '';
}

/* 用分類篩選反查核心對稱性 */
async function resolveCoreType(slug) {
  for (const f of CORE_SYMMETRIC_FILTERS) {
    const url = `${CATEGORY}?product_brand%5B%5D=${BRAND_FILTER}&product_ball_core%5B%5D=${f}`;
    const html = await get(url);
    if (html && html.includes(`/all-balls/${slug}/`)) return 'Symmetric';
    await sleep(500);
  }
  for (const f of CORE_SYMMETRIC_FILTERS.map(x => x + '-asymmetric')) {
    const url = `${CATEGORY}?product_brand%5B%5D=${BRAND_FILTER}&product_ball_core%5B%5D=${f}`;
    const html = await get(url);
    if (html && html.includes(`/all-balls/${slug}/`)) return 'Asymmetric';
    await sleep(500);
  }
  return '';
}

async function listSunbridgeProducts() {
  const found = new Map();
  for (const p of ['', 'page/2/', 'page/3/']) {
    const url = `${CATEGORY}${p}?product_brand%5B%5D=${BRAND_FILTER}`;
    const html = await get(url);
    if (!html) continue;
    for (const m of html.matchAll(/<span class="brand">([\s\S]*?)<\/span>\s*<span class="ttl">([\s\S]*?)<\/span>/g)) {
      const brand = stripTags(m[1]).toUpperCase();
      const title = stripTags(m[2]);
      if (brand !== 'SUNBRIDGE') continue;
      const pre = html.slice(Math.max(0, m.index - 2000), m.index);
      const links = [...pre.matchAll(/href="(https:\/\/www\.sunbridge-group\.com\/product\/ball\/all-balls\/[^"]+)"/g)];
      if (links.length) found.set(links[links.length - 1][1], title);
    }
    await sleep(600);
  }
  return found;
}

async function main() {
  const products = await listSunbridgeProducts();
  console.log(`SUNBRIDGE 自有品牌球款: ${products.size} 筆`);

  const out = [];
  for (const [url, cardTitle] of products.entries()) {
    const slug = url.replace(/\/+$/, '').split('/').pop();
    const html = await get(url);
    if (!html) { console.log(`  ✗ ${slug} 抓取失敗`); continue; }
    const specs = parseSpecTable(html);

    const pageTitle = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '';
    const pageTitleText = stripTags(pageTitle);
    /* 型號：優先用頁面 h1（英文正式名，例如 JUST A WAY™），
       規格表裡的片假名（ジャスタウェイ™）保留在 modelJa */
    const specName = specs['ボール名'] || '';
    const model = pageTitleText || cardTitle || specName || '';
    const modelJa = specName && specName !== model ? specName : '';
    const brand = (specs['ブランド'] || 'SUNBRIDGE').trim();
    const coverstock = specs['カバーストック'] || '';
    const coverTypeRaw = specs['カバータイプ'] || '';
    const core = specs['コア'] || '';
    const coreAttr = specs['コア属性'] || '';
    const weights = parseWeightRg(specs);

    /* 核心對稱性：優先用規格表「コア属性」（対称/非），否则用分類篩選反查 */
    let coreType = '';
    if (coreAttr.includes('非対称')) coreType = 'Asymmetric';
    else if (coreAttr.includes('対称')) coreType = 'Symmetric';
    if (!coreType) coreType = await resolveCoreType(slug);

    /* 上市日期：2025年10月予定 → 2025-10 */
    const rel = specs['発売月'] || '';
    const rm = rel.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    const released = rm ? `${rm[1]}-${String(+rm[2]).padStart(2, '0')}` : '';

    const rgAll = Object.values(weights);
    const coverType = mapCoverType(coverTypeRaw) || mapCoverType(coverstock);

    /* 核心欄位：
       - 規格表只寫磅數區間（例如「8〜11P 12〜16P」）→ 核心名在型錄 PDF：
         8〜11P = パンケーキコア、12〜16P = ハンマーヘッドコア
       - 這種寫法要展開成分磅數對應的核心名 */
    let coreLabel = core;
    let coreByPound = {};
    const coreRangeM = core.match(/(\d+)\s*[〜~-]\s*(\d+)\s*P/);
    if (coreRangeM) {      const names = CORE_NAMES_BY_RANGE;   // key: "8〜11P" / "12〜16P"
      const parts = [...core.matchAll(/(\d+)\s*[〜~-]\s*(\d+)\s*P/g)];
      coreLabel = parts.map(p => {
        const key = `${p[1]}〜${p[2]}P`;
        const nm = names[key] || key;
        coreByPound[key] = nm;
        return `${nm}（${key}）`;
      }).join(' / ');
    }
    const rg15 = weights['15'] || weights['16'] || rgAll[0] || null;
    const diff15 = rg15 ? (rg15.rgDiff || '') : '';
    const weightLabels = Object.keys(weights).sort((a, b) => a - b);

    out.push({
      brand, model: model || cardTitle,
      modelJa,
      url, slug,
      image: pickBallImage(html),
      coreImage: pickCoreImage(html),
      coverstock, coverTypeRaw,
      coverType,
      core: coreLabel,
      coreRaw: core,
      coreByPound,
      coreType,
      finish: specs['表面加工'] || '',
      hardness: specs['硬度'] || '',
      color: specs['ボールカラー'] || '',
      weight: specs['ウェイト'] || (weightLabels.length ? `${weightLabels[0]}〜${weightLabels[weightLabels.length - 1]}P` : ''),
      condition: specs['適正レーンコンディション'] || specs['適正レーンコンディション'] || '',
      released,
      rg: rg15 ? rg15.rg : '',
      rgMin: rg15 ? rg15.rgMin : '',
      differential: diff15,
      weights,
      specsRaw: specs,
    });
    console.log(`  ✓ ${brand} ${model} | ${coverType} | ${core} | ${coreType} | ${released}`);
    await sleep(700);
  }

  const outFile = path.join(DIR, 'sunbridge_balls.json');
  const tmp = outFile + '.tmp';
  /* ⚠️ 安全閘：抓不到東西時不覆寫既有檔案（否則 merge 會把 SUNBRIDGE 球刪掉） */
  if (!out.length) {
    const prev = (() => { try { return JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { return []; } })();
    console.error(`⚠️ 本次抓不到任何 SUNBRIDGE 球款，保留既有 sunbridge_balls.json（${prev.length} 顆）不覆寫`);
    process.exitCode = 1;
    return;
  }
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(tmp, outFile);
  console.log(`\n→ ${outFile}（${out.length} 顆）`);
}

await main();
