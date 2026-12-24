/* 抓 Swag 的塑膠球（spare / poly）
 *
 * 問題背景（2026-12-24 使用者回報）：
 *   「Swag 的 spare 球也沒有」。
 *   球庫裡 Swag 有 88 顆，但全部是正式球（Pearl / Solid / Hybrid / Urethane），
 *   一顆塑膠 spare 球都沒有。
 *
 * 原因：
 *   塑膠球不來自 bowling.com（那裡沒有 Swag 分類頁），
 *   也不來自 ReRack / bowwwl → 只有 Swag 官網 swagbowling.com 有。
 *
 * Swag 官網是 WordPress + WooCommerce：
 *   - wp-json/wp/v2/product 可列出全部產品（含已下架的）
 *   - 每個產品的 content.rendered 內含規格文字
 *     （coverstock / core / finish / RG / Diff / 重量範圍 / USBC approved）
 *   - featured_media → wp-json/wp/v2/media/<id> 取精確球體照
 *
 * 判定 spare 的依據（比「檔名含 poly」可靠）：
 *   1. 內文含 "Spare" / "spare ball" → 這顆就是備用球
 *   2. coverstock 是 Polyester / Plastic
 *   3. 內文含 "polyester does not react to oil"（官��說明自己是 spare）
 *
 * 只抓 spare（塑膠球），不碰正式球 —— 正式球已經有了。
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const BASE = 'https://www.swagbowling.com';
const UA = 'Mozilla/5.0 (compatible; whitekuma-ball-crawler/1.0)';

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return d; } };
const writeAtomic = (file, data) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
      if (r.status === 400) return null;          // 沒有下一頁
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      if (i === 2) { console.warn('  ⚠️ 抓取失敗', url, e.message); return null; }
      await sleep(1500 * (i + 1));
    }
  }
}

/* ---------- 1. 列出全部產品 ---------- */
console.log('=== 抓 Swag 官網產品清單 ===');
const products = [];
for (let page = 1; page <= 5; page++) {
  const list = await getJson(`${BASE}/wp-json/wp/v2/product?per_page=100&page=${page}`);
  if (!list || !Array.isArray(list) || !list.length) break;
  products.push(...list);
  console.log(`  第 ${page} 頁: ${list.length} 筆（累計 ${products.length}）`);
  await sleep(400);
}
if (!products.length) {
  console.error('❌ 拿不到 Swag 產品清單，沿用既有資料');
  process.exit(0);
}

/* ---------- 2. 篩出塑膠 spare 球 ---------- */
const text = html => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
  .replace(/&#8211;/g, '-').replace(/&#8217;/g, "'").replace(/&amp;/g, '&')
  .replace(/&middot;/g, '.').replace(/\s+/g, ' ').trim();

function parseSpec(raw) {
  const t = text(raw);
  const spec = { coverstock: '', core: '', coreType: '', finish: '', rg: '', diff: '', weights: '', usbc: false };

  /* coverstock：官網寫法是「Polyester coverstock」（材質在前、欄位名在後）。
   * 用「材質詞 + coverstock」的固定組合比貪婪匹配可靠，
   * 否則會把前一句的形容詞（如 "clear stained glass"）一起吞進來。
   */
  const cov = t.match(/\b(polyester|plastic|poly urethane|urethane|pearl reactive|solid reactive|hybrid reactive|reactive|pearl|solid|hybrid)\s+coverstock/i);
  if (cov) spec.coverstock = cov[1].trim();

  const core = t.match(/(\d+)\s*Piece\s+Core\s*\(\s*([^)]+)\s*\)/i);
  if (core) { spec.core = core[1] + ' Piece Core'; spec.coreType = core[2].trim(); }

  /* finish：官網寫法是「Polished box finish」（處理方式 + 範圍 + finish） */
  const fin = t.match(/\b(polished|satin|glossy|matte)\s+([a-z]{2,12})\s+finish/i);
  if (fin) spec.finish = fin[1] + ' ' + fin[2] + ' finish';

  const rg = t.match(/RG\s*([\d.]+)/i);
  if (rg) spec.rg = rg[1];

  const df = t.match(/Diff\s*\.?\s*([\d.]+)/i);
  if (df) spec.diff = '0.' + df[1].replace(/^0+/, '').padStart(3, '0');

  const w = t.match(/Weights?\s*([\d]+)\s*[-–]\s*([\d]+)\s*pounds?/i);
  if (w) spec.weights = w[1] + '-' + w[2];

  if (/USBC\s*approved/i.test(t)) spec.usbc = true;
  return spec;
}

/* 判斷是不是塑膠 spare 球
 * 必須同時滿足：
 *   a) 內文明確提到 spare ball（官網自己的說明）
 *   b) 材質是 polyester / plastic
 * 只靠檔名含 poly 不夠 —— 衣服名稱也可能含 poly（如 Polyester T-Shirt），
 * 所以一定要有官網的 spare 用語佐證。
 */
function classify(t, slug) {
  const s = slug.toLowerCase();
  if (!/bowling-ball$/.test(s)) return null;          // 只看球
  const hasSpareWord = /\bspare\b/i.test(t) && /spare\s*(shooting|ball)/i.test(t);
  const polyStock = /polyester|plastic/i.test(t);
  const polySlug = /-poly-|-poly$/.test(s);
  if (!hasSpareWord) return null;
  if (!polyStock && !polySlug) return null;
  return { spare: true };
}

const candidates = [];
for (const p of products) {
  const slug = p.slug || '';
  const body = text(p.content?.rendered);
  const ex = text(p.excerpt?.rendered);
  const all = body + ' ' + ex;
  if (!/\bpoly\b|polyester|plastic/i.test(all)) continue;
  const cls = classify(all, slug);
  if (!cls) continue;
  candidates.push({ p, body, all });
}

console.log(`\n=== 篩出塑膠 spare 球 ${candidates.length} 顆 ===`);

/* ---------- 3. 取圖 + 規格 ---------- */
const imgs = read('ball_images.json', {});
const results = [];
for (const { p, all } of candidates) {
  const title = text(p.title?.rendered);
  const slug = p.slug;
  /* 型號：去掉 "SWAG" 前綴與 "Bowling Ball" 後綴 */
  let model = title.replace(/^SWAG\s+/i, '').replace(/\s*[-\u2013]\s*DISCONTINUED$/i, '')
    .replace(/\s*Bowling Ball.*$/i, '').trim();
  if (!model) model = slug.replace(/^swag-/, '').replace(/-bowling-ball$/, '').replace(/-/g, ' ');

  /* 圖：featured_media → media API */
  let imgUrl = '';
  if (p.featured_media) {
    const media = await getJson(`${BASE}/wp-json/wp/v2/media/${p.featured_media}`);
    if (media?.source_url) imgUrl = media.source_url;
    await sleep(250);
  }
  if (!imgUrl) {
    const m = all.match(/https:\/\/[^\s"']+\.(?:jpg|jpeg|png|webp)/);
    if (m) imgUrl = m[0];
  }
  /* 排除明顯不是球體照的（core 圖） */
  if (/core/i.test(imgUrl)) {
    const alt = all.match(/https:\/\/[^\s"']+(?<!core)[^\s"']*\.(?:jpg|jpeg|png|webp)/);
    if (alt) imgUrl = alt[0];
  }

  const spec = parseSpec(all);
  results.push({
    brand: 'Swag', model, slug,
    url: `${BASE}/product/${slug}/`,
    title, imgUrl, spec,
    status: 'spare / plastic',
    isSpare: true,
  });
  console.log(`  ${model} | ${spec.coverstock} | ${spec.core} | ${imgUrl ? '🖼' : '❌無圖'}`);
}

/* ---------- 4. 寫入 ---------- */
const outFile = path.join(DIR, 'swag_spare_balls.json');
writeAtomic(outFile, JSON.stringify(results, null, 2));
console.log(`\n✅ ${results.length} 顆 → scraper/swag_spare_balls.json`);
