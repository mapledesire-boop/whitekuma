/* 建立 Storm 舊站（Wayback）的球照索引
 *
 * 背景：
 *   Storm 官網改版後球款下架，現站只剩配件 → 停產款的球照只剩 Wayback 存檔。
 *   舊站的路徑慣例：
 *     產品頁  /products/balls/<line>/<slug>
 *     球照    /img/balls/<id>/ball-medium.jpg
 *
 * 為什麼這是重要的交叉比對來源：
 *   舊站 slug **帶色款**（big-hit-blue-red-pearl / blast-apple-spice …），
 *   每個色款各有自己的球照 → 正好可以修「色款共用別的色款圖」這類最隱蔽的錯配。
 *
 * 產出：scraper/.wayback_storm_index_cache.json
 *   { day, index: { "<slug>": {url, title, brand, model, colours[], page} }, done: [...] }
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

const DIR = path.join(process.cwd(), 'scraper');
const CACHE = path.join(DIR, '.wayback_storm_index_cache.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONCURRENCY = 6;

/* Wayback 的 series 頁：從 /products/balls 可以列出所有系列 */
const BALLS_INDEX = 'https://web.archive.org/web/20081218090406id_/http://stormbowling.com:80/products/balls';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* Wayback 對 Node fetch 回 429，curl 正常 → 用 curl */
async function fetchText(u, timeout = 60000) {
  for (let a = 1; a <= 4; a++) {
    try {
      const { stdout } = await execFileP('curl', [
        '-sL', '--max-time', String(Math.floor(timeout / 1000)),
        '-A', UA, u,
      ], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });
      if (!stdout || !stdout.trim()) throw new Error('空回應');
      return stdout;
    } catch (e) {
      const msg = e.message || '';
      if (/429|503/.test(msg)) { await sleep(5000 * a); continue; }
      if (a === 4) throw e;
      await sleep(1200 * a);
    }
  }
  throw new Error('HTTP 429/503（重試已用盡）');
}

/* 一個可並行跑的任務佇列 */
async function pool(items, worker, conc = CONCURRENCY) {
  let i = 0;
  const runners = Array.from({ length: Math.min(conc, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* 從舊站頁面 HTML 抽出球照路徑 + 產品名 */
function parseProductPage(html) {
  /* 球照：/img/balls/<id>/ball-medium.jpg
   * 同一頁可能有多張（不同尺寸），只取 medium 那個。 */
  const imgM = html.match(/img\/balls\/(\d+)\/ball-medium\.jpg/i);
  if (!imgM) return null;
  const title = (html.match(/<title[^>]*>([^<]+)/i) || [, ''])[1]
    .replace(/\s*\|\s*[^|]*Bowling Balls.*$/i, '')
    .replace(/^.*\|\s*/, '')
    .replace(/[™®]/g, '')
    .trim();
  return { ballId: imgM[1], title };
}

/* 色款詞：從舊站標題切出顏色（用於色款交叉比對） */
const COLOUR_WORDS = new Set([
  'blue', 'red', 'black', 'white', 'green', 'gold', 'silver', 'purple', 'pink',
  'orange', 'yellow', 'cyan', 'teal', 'lime', 'pearl', 'solid', 'clear', 'grey',
  'gray', 'brown', 'violet', 'amber', 'bronze', 'copper', 'marble', 'sparkle',
  'crystal', 'ice', 'fire', 'flame', 'frost', 'fog', 'mist', 'storm', 'tiger',
  'blaze', 'burst', 'rage', 'revenge', 'thunder', 'lightning', 'rainbow',
  'nebula', 'nova', 'plasma', 'lava', 'ice', 'deep', 'light', 'dark', 'hot',
]);

function colourWords(s) {
  return new Set(
    norm(s).split(/\s+/).filter(w => w && COLOUR_WORDS.has(w))
  );
}

const dayKey = new Date().toISOString().slice(0, 10);
let cache = { day: dayKey, index: {}, done: [] };
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}

/* 續跑：只抓還沒抓過的 slug */
const already = new Set(Object.keys(cache.index || {}));
if (process.env.WAYBACK_REBUILD === '1') { cache = { day: dayKey, index: {}, done: [] }; already.clear(); }
if (cache.day !== dayKey) { cache = { day: dayKey, index: {}, done: [] }; already.clear(); }

console.log(`已有索引 ${already.size} 筆（${cache.day}）`);

/* 步驟 1：列出所有產品頁 slug */
let slugs = [];
const slugFile = path.join(DIR, '.wayback_storm_slugs.json');
try {
  slugs = JSON.parse(fs.readFileSync(slugFile, 'utf8'));
} catch {}

if (!slugs.length) {
  console.log('抓 Storm 舊站產品頁清單…');
  const html = await fetchText(BALLS_INDEX);
  const links = new Set();
  /* 系列頁 */
  for (const m of html.matchAll(/href="\/products\/balls\/([a-z0-9-]+)"/g)) links.add(m[1]);
  /* classic 系列頁裡的清單（數量最多） */
  try {
    const classic = await fetchText(
      'https://web.archive.org/web/20081218090406id_/http://stormbowling.com:80/products/balls/classic');
    for (const m of classic.matchAll(/href="\/products\/balls\/classic\/([a-z0-9-]+)"/g)) links.add('classic/' + m[1]);
  } catch (e) {
    console.log(`⚠️ classic 清單抓取失敗：${e.message}`);
  }
  slugs = [...links].filter(s => s && s !== 'classic');
  fs.writeFileSync(slugFile, JSON.stringify(slugs, null, 1));
  console.log(`→ ${slugs.length} 個 slug`);
}

const pending = slugs.filter(s => !already.has(s));
console.log(`待抓 ${pending.length} 個（並行 ${CONCURRENCY}）`);

let done = 0, hit = 0, miss = 0;
const index = { ...(cache.index || {}) };

await pool(pending, async (slug) => {
  const stamp = '20081218090406';
  const url = `https://web.archive.org/web/${stamp}id_/http://www.stormbowling.com/products/balls/${slug}`;
  try {
    const html = await fetchText(url, 45000);
    const p = parseProductPage(html);
    if (!p) { miss++; done++; return; }
    index[slug] = {
      url: `https://web.archive.org/web/${stamp}im_/http://www.stormbowling.com/img/balls/${p.ballId}/ball-medium.jpg`,
      page: url,
      brand: 'Storm',
      model: p.title,
      colours: [...colourWords(p.title)],
      ballId: p.ballId,
      source: 'web.archive.org',
    };
    hit++; done++;
  } catch (e) {
    miss++; done++;
  }
  if (done % 20 === 0) {
    console.log(`  ${done}/${pending.length}（命中 ${hit}）`);
    fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index, done: Object.keys(index) }, null, 1));
  }
});

fs.writeFileSync(CACHE, JSON.stringify({ day: dayKey, index, done: Object.keys(index) }, null, 1));
console.log(`\n✅ 索引 ${Object.keys(index).length} 筆（新增命中 ${hit}、失敗 ${miss}）→ ${path.relative(process.cwd(), CACHE)}`);
