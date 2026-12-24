/* 保齡球縮圖下載器
 *
 * 把 scraper/ball_images.json 裡的圖片 URL 下載並縮圖成 webp（長邊 420px），
 * 存到 balls/ballimg/<ballKey>.webp，並寫入 scraper/ball_images_local.json。
 *
 * 好處：圖片放在自己站上，不會因為來源站改版/下架而失效。
 *
 * 用法：node scraper/download_ball_thumbs.mjs [起始索引] [數量]
 *      不帶參數 = 全部下載（可中斷後續跑，會跳過已存在的）
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR = path.join(process.cwd(), 'scraper');
const IMG_DIR = path.join(DIR, '..', 'balls', 'ballimg');
const OUT = path.join(DIR, 'ball_images_local.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const MAX_EDGE = 420;          /* 手機辨識用，420px 足夠 */
const MIN_BYTES = 1200;

/* ─────────────────────────────────────────────────────────────────────
 * 下載 fallback：有些來源擋 Node fetch（Cloudflare 403）或只有 http
 *   - http:// → 試 https://（Shopify CDN 兩者都可，但 https 較穩）
 *   - 擋 Cloudflare → 走 wsrv.nl 圖片代理（伺服器端取圖）
 *   - Wayback 限流 → 用 curl（Node fetch 對 Wayback 會 429）
 * ───────────────────────────────────────────────────────────────────── */
async function downloadVia(url, timeoutMs = 30000) {
  const tries = [];
  const u = new URL(url);
  if (u.protocol === 'http:') tries.push(url.replace(/^http:/, 'https:'));
  tries.push(url);
  /* wsrv.nl 代理（只對一般 http(s) 圖有意，archive/cdn.sh 也行） */
  if (/^https?:/.test(url)) {
    tries.push('https://wsrv.nl/?url=' + u.host + u.pathname + (u.search || ''));
  }
  for (const t of tries) {
    try {
      const res = await fetch(t, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length >= 2000) return buf;
    } catch { /* 換下一個 */ }
  }
  /* 最後用 curl（Wayback 對 Node fetch 回 429，但 curl 正常） */
  for (const t of tries) {
    try {
      const { stdout } = await execFileP('curl', [
        '-sL', '--max-time', '60', '-A', UA, '-w', '\n__CODE__%{http_code}', t,
      ], { maxBuffer: 128 * 1024 * 1024, encoding: 'buffer' });
      const s = stdout.toString('latin1');
      const i = s.lastIndexOf('__CODE__');
      const code = i >= 0 ? s.slice(i + 9).trim() : '0';
      const body = Buffer.from(s.slice(0, i >= 0 ? i : s.length), 'latin1');
      if (code === '200' && body.length >= 2000) return body;
    } catch { /* 換下一個 */ }
  }
  return null;
}

const imgs = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_images.json'), 'utf8'));
let local = {};
try { local = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* fresh */ }
/* ⚠️ 使用者手動指定／上傳的球照 → 每日掃描絕不覆蓋 */
let IMG_OVERRIDES = {};
try { IMG_OVERRIDES = JSON.parse(fs.readFileSync(path.join(DIR, 'ball_image_overrides.json'), 'utf8')); } catch { }
const overriddenKeys = new Set(Object.keys(IMG_OVERRIDES));
fs.mkdirSync(IMG_DIR, { recursive: true });

const entries = Object.entries(imgs);
const from = Number(process.argv[2] || 0);
const count = Number(process.argv[3] || entries.length);
const slice = entries.slice(from, from + count);

console.log(`總共 ${entries.length} 顆，本次處理 ${slice.length}（從第 ${from} 開始）`);

let dl = 0, skip = 0, fail = 0;
const CONC = 2;
let i = 0;

async function worker() {
  while (i < slice.length) {
    const [k, v] = slice[i++];
    const file = k + '.webp';
    const fp = path.join(IMG_DIR, file);
    /* 使用者指定版本 → 絕不覆蓋 */
    if (overriddenKeys.has(k)) {
      if (fs.existsSync(fp) && fs.statSync(fp).size >= MIN_BYTES) {
        local[k] = { file, bytes: fs.statSync(fp).size, source: 'user_upload' };
        skip++;
      }
      continue;
    }
    if (fs.existsSync(fp)) {
      const st = fs.statSync(fp);
      /* 來源 URL 換過了 → 縮圖必須重抓，否則線上仍顯示舊的錯圖。
       * 判斷依據：local[k].url（上次抓這個 URL 的紀錄）與目前 imgs[k].url 不同，
       * 或 local[k].stale 被自動修復流程標記。
       * 舊資料沒有 url 欄位 → 視為未變更（避免整庫重抓）。 */
      const prevUrl = local[k].url;
      const stale = local[k].stale === true;
      const changed = Boolean(prevUrl) && prevUrl !== v.url;
      if (st.size >= MIN_BYTES && !stale && !changed) {
        local[k] = { ...local[k], file, bytes: st.size };
        skip++;
        continue;
      }
      fs.unlinkSync(fp);
    }
    try {
      const buf = await downloadVia(v.url);
      if (!buf) { fail++; continue; }
      const tmp = path.join(IMG_DIR, '_t_' + file + '.img');
      fs.writeFileSync(tmp, buf);
      await execFileP('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp,
        '-vf', `scale='min(${MAX_EDGE},iw)':'min(${MAX_EDGE},ih)':force_original_aspect_ratio=decrease`,
        '-quality', '80', '-compression_level', '6', fp]);
      fs.unlinkSync(tmp);
      const st = fs.statSync(fp);
      if (st.size < MIN_BYTES) { fs.unlinkSync(fp); fail++; continue; }
      local[k] = { file, bytes: st.size, url: v.url };
      dl++;
    } catch (e) {
      fail++;
    }
    /* 每 20 張存一次，記憶體/中斷安全 */
    if (dl + skip + fail) {
      if ((dl + skip + fail) % 20 === 0) {
        fs.writeFileSync(OUT, JSON.stringify(local, null, 1), 'utf8');
      }
    }
  }
}

await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync(OUT, JSON.stringify(local, null, 1), 'utf8');

const totalBytes = Object.values(local).reduce((a, v) => a + (v.bytes || 0), 0);
console.log(`完成：新下載 ${dl}、沿用 ${skip}、失敗 ${fail}`);
console.log(`本機縮圖共 ${Object.keys(local).length} 張，總大小 ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
console.log(`平均 ${(totalBytes / Math.max(1, Object.keys(local).length) / 1024).toFixed(1)} KB/張`);
