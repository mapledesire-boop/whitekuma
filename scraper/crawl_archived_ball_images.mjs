/* 補「已停產舊款」的官方球照 —— 走 Wayback Machine
 *
 * 背景：球庫補齊 bowling.com 後，仍有 22 顆沒圖。
 * 這 22 顆多是停產款，官方網站的產品頁已下架、sitemap 也清掉了，
 * 但 Wayback Machine 還留著存檔（含圖檔路徑）。
 *
 * 例：Storm 舊站的路徑是 /img/balls/<id>/ball-medium.jpg，
 *     Wayback 存檔頁裡還有 <id>，可以反查回去。
 *
 * 產出：scraper/ball_images.json（只補沒有的 key，不覆蓋既有）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { frontKeyOf } from './ball_key.mjs';
import { hasImg } from './ball_img.mjs';

const execFileP = promisify(execFile);

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const imgs = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_images.json'), 'utf8'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* Wayback 對 Node 的 fetch 回 429，但 curl 正常 → 用 curl 抓 */
async function fetchText(u, timeout = 90000) {
  for (let a = 1; a <= 4; a++) {
    try {
      const { stdout } = await execFileP('curl', [
        '-sL', '--max-time', String(Math.floor(timeout / 1000)),
        '-A', UA, u,
      ], { maxBuffer: 128 * 1024 * 1024, encoding: 'utf8' });
      if (!stdout || !stdout.trim()) throw new Error('空回應');
      return stdout;
    } catch (e) {
      const msg = e.message || '';
      if (/429/.test(msg)) { await sleep(6000 * a); continue; }
      if (a === 4) throw e;
      await sleep(1500 * a);
    }
  }
  throw new Error('HTTP 429（重試已用盡）');
}

/* 舊站的路徑慣例：品牌 + 家族 + 型號 slug */
const ARCHIVE_PATHS = [
  { brand: 'Storm', hosts: ['www.stormbowling.com', 'stormbowling.com'], slug: (m) => `products/balls/classic/${norm(m).replace(/[^a-z0-9]+/g, '-')}` },
  { brand: 'Columbia 300', hosts: ['www.columbia300.com', 'columbia300.com'], slug: (m) => `products/balls/retired-balls/${norm(m).replace(/[^a-z0-9]+/g, '-')}` },
];

const targets = db.filter(b => !hasImg(b.img));
console.log(`目標：${targets.length} 顆無圖球`);

const found = new Map();

for (const spec of ARCHIVE_PATHS) {
  const pending = targets.filter(b =>
    !found.has(frontKeyOf(b.brand, b.model)) &&
    norm(b.brand) === norm(spec.brand) &&
    !imgs[frontKeyOf(b.brand, b.model)]);

  if (!pending.length) continue;
  console.log(`\n=== ${spec.brand}（Wayback）===\n  待補 ${pending.length} 顆`);

  for (const b of pending) {
    const path = spec.slug(b.model);
    /* 先查有沒有存檔（CDX 要用帶 www 的 host） */
    let stamps = [];
    let usedHost = null;
    for (const host of spec.hosts) {
      try {
        const cdx = await fetchText(
          `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(host + '/' + path)}&output=text&fl=timestamp&filter=statuscode:200&collapse=timestamp:6`);
        const s = cdx.split('\n').map(x => x.trim()).filter(Boolean);
        if (s.length) { stamps = s; usedHost = host; break; }
      } catch (e) {
        console.log(`  ⚠️ CDX ${host}: ${e.message}`);
      }
    }
    if (!stamps.length) {
      console.log(`  — ${b.model}：無存檔`);
      continue;
    }
    const stamp = stamps[0];
    const snap = `https://web.archive.org/web/${stamp}id_/https://${usedHost}/${path}`;
    let html;
    try { html = await fetchText(snap); } catch (e) {
      console.log(`  ⚠️ ${b.model} 存檔: ${e.message}`);
      continue;
    }
    /* 找球圖路徑（Storm 舊站：img/balls/<id>/ball-medium.jpg） */
    const imgM = html.match(/img\/balls\/(\d+)\/ball-medium\.jpg/i);
    if (!imgM) {
      console.log(`  — ${b.model}：存檔裡沒找到球圖`);
      continue;
    }
    const imgUrl = `https://web.archive.org/web/${stamp}im_/http://${usedHost}/img/balls/${imgM[1]}/ball-medium.jpg`;
    /* 存檔頁的 title 必須提到這個型號 */
    const title = norm((html.match(/<title[^>]*>([^<]+)/i) || [, ''])[1]);
    const core = norm(b.model);
    if (!title.includes(core) && !norm(imgM[0]).includes(core)) {
      console.log(`  ⚠️ ${b.model} 存檔 title 不符：${title.slice(0, 60)}`);
      continue;
    }
    found.set(frontKeyOf(b.brand, b.model), {
      url: imgUrl, brand: b.brand, model: b.model,
      source: 'web.archive.org', page: snap, ballId: imgM[1],
    });
    console.log(`  ✅ ${b.brand} | ${b.model} → balls/${imgM[1]}`);
    await sleep(400);
  }
}

console.log(`\n找到 ${found.size} 顆`);
let added = 0;
for (const [key, v] of found) {
  if (!imgs[key]) { imgs[key] = v; added++; }
}
fs.writeFileSync(path.join(DIR, 'ball_images.json'), JSON.stringify(imgs, null, 2));
console.log(`ball_images.json 新增 ${added} 筆`);
