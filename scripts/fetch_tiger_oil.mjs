#!/usr/bin/env node
/**
 * 自動擷取 Tiger 球の運動館最新油圖。
 *
 * 抓取方式（2026-12 實測可行）：
 *   1. 用 Jina Reader（r.jina.ai）把 Facebook 粉專頁面轉成 Markdown。
 *      Facebook 對未登入的直連請求會回 HTTP 400，curl / Graph API 都拿不到貼文；
 *      Jina Reader 能讀到公開頁面的貼文文字與圖片 CDN 網址。
 *   2. 從貼文文字找出含「油圖」的貼文，抓該貼文的圖片 CDN 網址。
 *   3. fbcdn 圖片可直接下載（約 960×538），轉成 WebP 存到 oil/。
 *
 * 必要的環境變數（皆為選填）：
 *   JINA_API_KEY       Jina Reader API key（免費方案有 10M tokens）。沒有也能跑，
 *                      只是有速率限制（無 key 時 20 RPM），每週抓一次足夠。
 *   OIL_PAGE_SLUG      粉專 slug，預設 tigerbowlingsport（台灣新竹館）。
 *   OIL_PAGE_LABEL     顯示名稱，預設「Tiger 球の運動館」。
 *
 * 輸出：
 *   oil/current.webp   給網站顯示的最新油圖
 *   oil/current.json   顯示時間、原始貼文連結、來源資訊
 *   oil/history/       每次圖片內容變更時保留一份歷史版本
 *   oil/last-fbid.txt  上次成功擷取的貼文 ID（用來判斷是否有更新）
 *
 * 離開碼：
 *   0 = 成功（可能含「未變更」）
 *   1 = 其他錯誤
 *   2 = 缺少必要環境（目前沒有必需項，保留給相容）
 *   3 = 找不到新的油圖（保留現有油圖）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(ROOT, 'oil');
const HISTORY = path.join(OUT, 'history');
const PAGE_SLUG = process.env.OIL_PAGE_SLUG || 'tigerbowlingsport';
const PAGE_LABEL = process.env.OIL_PAGE_LABEL || 'Tiger 球の運動館';
const PAGE_URL = `https://www.facebook.com/${PAGE_SLUG}/`;
const JINA_KEY = process.env.JINA_API_KEY || '';

fs.mkdirSync(HISTORY, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

function jinaHeaders() {
  const h = {
    'X-Return-Format': 'markdown',
    /* Facebook 貼文是 JS 動態載入，direct 引擎只拿到導覽列，
       必須用 browser 引擎才會渲染出貼文文字與圖片。 */
    'X-Engine': 'browser',
    'X-Timeout': '30',
    'user-agent': 'whitekuma-oil-fetcher/2.0'
  };
  if (JINA_KEY) h['Authorization'] = `Bearer ${JINA_KEY}`;
  return h;
}

async function fetchText(url) {
  const res = await fetch(url, { headers: jinaHeaders() });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text;
}

/* 從 Markdown 找出所有 fbcdn 圖片網址。
   注意：查詢參數是簽名的一部分，必須完整保留，否則 fbcdn 會回 403。 */
const FBCDN_RE = /https:\/\/scontent-[^\s)"\\]+?_n\.(?:jpg|jpeg|png)(?:\?[^\s)"\\]*)?/g;

function fbcdnUrls(md) {
  const out = [];
  let m;
  FBCDN_RE.lastIndex = 0;
  while ((m = FBCDN_RE.exec(md))) {
    const url = m[0];
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/* 依貼文文字判斷哪一張圖是油圖。
   Facebook 轉出來的 Markdown 裡，貼文文字與圖片是分開的段落，
   所以做法是：找到「油圖」關鍵字的位置，往後找最近的圖片 CDN 網址。 */
function pickOilImage(md) {
  const kw = /油圖|上油|油型|oil\s*pattern/i;
  const re = new RegExp(FBCDN_RE.source, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(md))) hits.push({ url: m[0], pos: m.index, size: parseSize(m[0]) });
  if (!hits.length) return null;

  const kwPositions = [];
  let k;
  const kre = new RegExp(kw.source, 'gi');
  while ((k = kre.exec(md))) kwPositions.push(k.index);
  if (!kwPositions.length) return null;

  let best = null;
  for (const p of kwPositions) {
    /* 關鍵字後 4000 字元內的圖片都算這則貼文的 */
    const near = hits.filter(h => h.pos > p && h.pos - p < 4000);
    if (!near.length) continue;
    const pick = near.sort((a, b) => b.size - a.size)[0];
    if (!best || pick.size > best.size) best = pick;
  }
  return best ? best.url : null;
}

/* 從 cstp=mxNNNxNNN 推估像素面積，用來挑大圖 */
function parseSize(url) {
  const m = url.match(/cstp=mx(\d+)x(\d+)/);
  if (m) return Number(m[1]) * Number(m[2]);
  const t = url.match(/s(\d+)x(\d+)/);
  if (t) return Number(t[1]) * Number(t[2]);
  return 0;
}

/* 貼文連結（來源頁）：取油圖關鍵字附近的第一個 photo.php?fbid= */
function pickSourceUrl(md) {
  const kw = /油圖|上油|油型/gi;
  const positions = [];
  let k;
  while ((k = kw.exec(md))) positions.push(k.index);
  for (const p of positions) {
    const window = md.slice(Math.max(0, p - 2000), p + 4000);
    const photos = window.match(/https:\/\/www\.facebook\.com\/photo\/\?fbid=\d+/g);
    if (photos && photos.length) return photos[0];
    const posts = window.match(/https:\/\/www\.facebook\.com\/[A-Za-z0-9_.\-]+\/posts\/pfbid\w+/g);
    if (posts && posts.length) return posts[0];
  }
  return PAGE_URL;
}

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };

/* Facebook 貼文時間：「Thursday, December 17, 2026 at 1:00 AM」→ ISO */
function pickPostTime(md) {
  const m = md.match(/((?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\w+) (\d+), (\d+) at (\d+):(\d+) ([AP]M))/);
  if (!m) return '';
  const month = MONTHS[m[2]];
  if (!month) return '';
  const hh = Number(m[5]) % 12 + (m[6] === 'PM' ? 12 : 0);
  /* 貼文時間是粉專所在時區（台灣 UTC+8），換算成 UTC 存檔 */
  const total = hh - 8;
  const dayShift = total < 0 ? -1 : 0;
  const utcH = total < 0 ? total + 24 : total;
  const d = new Date(Date.UTC(Number(m[4]), month - 1, Number(m[3]) + dayShift, utcH, Number(m[6])));
  if (isNaN(d.getTime())) return '';
  return d.toISOString();
}

function formatZh(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

async function download(url, output) {
  const res = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
      'referer': 'https://www.facebook.com/'
    }
  });
  if (!res.ok) throw new Error(`下載圖片失敗 HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 5000) throw new Error('下載圖片過小，可能是錯誤頁面');
  fs.writeFileSync(output, bytes);
  return bytes;
}

function toWebp(input, output, maxSide = 1600) {
  const probe = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', input
  ], { encoding: 'utf8' });
  const [w0, h0] = (probe.stdout || '').trim().split('x').map(Number);
  if (!w0 || !h0) throw new Error('無法讀取圖片尺寸');
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const r = spawnSync('ffmpeg', ['-y', '-i', input, '-vf', `scale=${w}:${h}`, '-c:v', 'libwebp', '-quality', '88', output], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`WebP 轉檔失敗: ${(r.stderr || '').slice(-400)}`);
}

try {
  const readerUrl = `https://r.jina.ai/${PAGE_URL}`;
  console.log(`讀取 ${PAGE_URL} …`);
  let md = '';
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      md = await fetchText(readerUrl);
      if (md && md.length > 500) break;
      lastErr = new Error('回傳內容過短');
    } catch (e) {
      lastErr = e;
    }
    await sleep(3000 * (i + 1));
  }
  if (!md || md.length <= 500) throw new Error(`無法讀取粉專頁面：${lastErr ? lastErr.message : '內容過短'}`);

  if (/Log into Facebook/i.test(md.slice(0, 1200))) {
    throw new Error('粉專需要登入才能讀取，請確認 slug 是否正確或改用管理員手動上傳');
  }

  const imageUrl = pickOilImage(md);
  if (!imageUrl) {
    console.log('頁面中找不到圖片，保留目前油圖。');
    process.exit(3);
  }
  const sourceUrl = pickSourceUrl(md);
  const postTime = pickPostTime(md);

  const temp = path.join(OUT, '.download.tmp');
  const bytes = await download(imageUrl, temp);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');

  const lastFbidFile = path.join(OUT, 'last-fbid.txt');
  const oldDigest = fs.existsSync(lastFbidFile) ? fs.readFileSync(lastFbidFile, 'utf8').trim() : '';
  const currentWebp = path.join(OUT, 'current.webp');
  const currentJson = path.join(OUT, 'current.json');

  if (oldDigest === digest && fs.existsSync(currentWebp)) {
    console.log('油圖未變更，不覆寫網站檔案。');
    process.exit(0);
  }

  toWebp(temp, currentWebp);
  fs.unlinkSync(temp);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const historyFile = path.join(HISTORY, `${stamp}-oil.webp`);
  fs.copyFileSync(currentWebp, historyFile);

  const meta = {
    title: `${PAGE_LABEL}油圖`,
    caption: postTime ? `粉專貼文時間：${formatZh(postTime)}` : '',
    pageSlug: PAGE_SLUG,
    pageUrl: PAGE_URL,
    photoId: (sourceUrl.match(/fbid=(\d+)/) || [])[1] || '',
    createdTime: postTime,
    fetchedAt: new Date().toISOString(),
    sourceUrl,
    sourcePage: PAGE_URL,
    imageUrl,
    sha256: digest,
    file: 'current.webp',
    historyFile: path.relative(ROOT, historyFile)
  };
  fs.writeFileSync(currentJson, JSON.stringify(meta, null, 2));
  fs.writeFileSync(lastFbidFile, digest + '\n');
  const historyIndex = fs.readdirSync(HISTORY)
    .filter(name => name.endsWith('.webp'))
    .sort().reverse()
    .map(name => ({
      file: 'history/' + name,
      photoId: '',
      fetchedAt: fs.statSync(path.join(HISTORY, name)).mtime.toISOString()
    }));
  fs.writeFileSync(path.join(OUT, 'history.json'), JSON.stringify(historyIndex, null, 2));
  console.log(`✅ 已更新油圖（${PAGE_LABEL}）`);
  console.log(`   擷取時間：${meta.fetchedAt}`);
  console.log(`   來源：${meta.sourceUrl}`);
  console.log(`   網站圖片：${currentWebp} (${fs.statSync(currentWebp).size} bytes)`);
} catch (err) {
  console.error('❌ 油圖擷取失敗：' + (err?.message || err));
  try { fs.unlinkSync(path.join(OUT, '.download.tmp')); } catch {}
  process.exit(1);
}
