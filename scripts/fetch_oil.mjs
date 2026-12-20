#!/usr/bin/env node
/**
 * 自動擷取台中館（Tiger球の運動館，台中市南屯區惠文路497號）最新油圖。
 *
 * 為什麼不用 Facebook 抓：
 *   台中館粉專（tigerbowlingsports, Page ID 206052282785980）的貼文對未登入者
 *   全部導向「Log into Facebook」，用 Jina Reader 的 direct / browser 引擎都只拿到
 *   登入頁或空白貼文頁，取不到任何貼文文字與圖片。
 *
 * 實際可行的來源（2026-12 實測）：
 *   localgymsandfitness.com 的台中館頁面會鏡像粉專貼文，含貼文文字、日期與原圖網址。
 *   用 Jina Reader（r.jina.ai）讀該頁面可拿到 Markdown，再從中找出含「油圖」的貼文。
 *   圖片託管在 img3/img4/img5.localgymsandfitness.com，用一般 HTTP GET 即可下載
 *   （不需帶簽名參數），但圖檔本身是 animated WebP（多個 ANMF frame），
 *   ffmpeg 與 ffprobe 都無法直接解碼，所以要先取出第一個 frame 存成單張 WebP。
 *
 * 必要的環境變數（皆為選填）：
 *   JINA_API_KEY   Jina Reader API key（免費方案 10M tokens）。沒有也能跑，
 *                  只是無 key 時限速 20 RPM（每週抓一次足夠）。
 *
 * 輸出：
 *   oil/taichung/current.webp   給網站顯示的最新油圖（單張 WebP）
 *   oil/taichung/current.json   顯示時間、貼文連結、原始圖片網址
 *   oil/taichung/history/       每次圖片內容變更時保留一份歷史版本
 *   oil/taichung/history.json   歷史版本索引
 *   oil/taichung/last-sha.txt   上次成功擷取的圖片雜湊（判斷是否有更新）
 *
 * 離開碼：
 *   0 = 成功（可能含「未變更」）
 *   1 = 其他錯誤
 *   2 = 缺少必要環境（目前沒有必需項，保留給相容）
 *   3 = 找不到油圖（保留現有油圖）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(ROOT, 'oil', 'taichung');
const HISTORY = path.join(OUT, 'history');
const MIRROR_URL = 'https://www.localgymsandfitness.com/TW/Taichung/206052282785980/Tiger%E7%90%83%E3%81%AE%E9%81%8B%E5%8B%95%E9%A4%A8';
const PAGE_LABEL = 'Tiger 球の運動館（台中館）';
const PAGE_URL = 'https://www.facebook.com/tigerbowlingsports/';
const JINA_KEY = process.env.JINA_API_KEY || '';

fs.mkdirSync(HISTORY, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

function jinaHeaders() {
  const h = {
    'X-Return-Format': 'markdown',
    'X-No-Cache': 'true',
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

/* 鏡像頁 Markdown 結構：
     ![Image N: <貼文文字摘要>](<img 網址>)
     ##### 2026/11/25
     <貼文完整文字>
   所以做法是：抓所有 img*.localgymsandfitness 圖片，���「油圖」關鍵字找出油圖貼文，
   再用該貼文後面最近的日期當發文日。 */
const IMG_RE = /!\[Image \d+: ([^\]]*)\]\((https:\/\/img\d\.localgymsandfitness\.com\/[^)]+)\)/g;
const DATE_RE = /#####\s+(\d{4})\/(\d{2})\/(\d{2})/g;

function pickOilPost(md) {
  const imgs = [];
  let m;
  IMG_RE.lastIndex = 0;
  while ((m = IMG_RE.exec(md))) {
    imgs.push({ alt: m[1] || '', url: m[2], pos: m.index });
  }
  if (!imgs.length) return null;

  const dates = [];
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(md))) {
    dates.push({ pos: m.index, iso: `${m[1]}-${m[2]}-${m[3]}` });
  }
  const dateAfter = pos => {
    const hit = dates.find(d => d.pos > pos);
    return hit ? hit.iso : '';
  };

  const oil = imgs.filter(it => /油圖|上油|油型/.test(it.alt));
  if (!oil.length) return null;
  /* 頁面由新到舊，取第一筆即最新 */
  const best = oil[0];
  return { url: best.url, alt: best.alt, postedOn: dateAfter(best.pos) };
}

/* 從貼文文字抽出油圖適用的日期區間，例如「11/25-12/8油圖」 */
function pickPeriod(md, alt) {
  const m = alt.match(/(\d{1,2})\/(\d{1,2})\s*-\s*(\d{1,2})\/(\d{1,2})\s*油圖/);
  if (!m) return '';
  return `${m[1]}/${m[2]} - ${m[3]}/${m[4]}`;
}

async function download(url, output) {
  const res = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
      'referer': 'https://www.localgymsandfitness.com/'
    }
  });
  if (!res.ok) throw new Error(`下載圖片失敗 HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 5000) throw new Error('下載圖片過小，可能是錯誤頁面');
  fs.writeFileSync(output, bytes);
  return bytes;
}

/* 鏡像站回傳的是 animated WebP（VP8X + ANIM + 多個 ANMF），
   ffmpeg / ffprobe 無法解碼，所以自己從 RIFF 取出第一個 frame 的 VP8 chunk，
   重組成單張 WebP 再交給 ffmpeg 轉檔。 */
function extractFirstFrame(input, output) {
  const buf = fs.readFileSync(input);
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    /* 不是 WebP（例如 jpg），直接複製 */
    fs.copyFileSync(input, output);
    return;
  }
  let off = 12;
  while (off + 8 <= buf.length) {
    const tag = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = buf.subarray(off + 8, off + 8 + size);
    if (tag === 'ANMF') {
      /* ANMF: 4 bytes frame header, 4 bytes flags... 實際結構為
         x(3) y(3) w-1(3) h-1(3) duration(3) flags(1)，之後才是子 chunk */
      let o = 16;
      while (o + 8 <= body.length) {
        const st = body.toString('latin1', o, o + 4);
        const ss = body.readUInt32LE(o + 4);
        if (st.startsWith('VP8')) {
          const data = body.subarray(o + 8, o + 8 + ss);
          const header = Buffer.alloc(20);
          header.write('RIFF', 0, 'latin1');
          header.writeUInt32LE(4 + 8 + data.length, 4);
          header.write('WEBP', 8, 'latin1');
          header.write(st, 12, 'latin1');
          header.writeUInt32LE(data.length, 16);
          fs.writeFileSync(output, Buffer.concat([header, data]));
          return;
        }
        o += 8 + ss + (ss & 1);
      }
    }
    off += 8 + size + (size & 1);
  }
  throw new Error('無法從 animated WebP 取出第一格');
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
  console.log(`讀取 ${MIRROR_URL} …`);
  let md = '';
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      md = await fetchText(`https://r.jina.ai/${MIRROR_URL}`);
      if (md && md.length > 2000) break;
      lastErr = new Error('回傳內容過短');
    } catch (e) {
      lastErr = e;
    }
    await sleep(3000 * (i + 1));
  }
  if (!md || md.length <= 2000) throw new Error(`無法讀取鏡像頁面：${lastErr ? lastErr.message : '內容過短'}`);

  const post = pickOilPost(md);
  if (!post) {
    console.log('頁面中找不到油圖貼文，保留目前油圖。');
    process.exit(3);
  }
  const period = pickPeriod(md, post.alt);

  const rawFile = path.join(OUT, '.download.tmp');
  const frameFile = path.join(OUT, '.download.frame.webp');
  const bytes = await download(post.url, rawFile);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');

  const lastFile = path.join(OUT, 'last-sha.txt');
  const oldDigest = fs.existsSync(lastFile) ? fs.readFileSync(lastFile, 'utf8').trim() : '';
  const currentWebp = path.join(OUT, 'current.webp');

  if (oldDigest === digest && fs.existsSync(currentWebp)) {
    console.log('台中館油圖未變更，不覆寫網站檔案。');
    process.exit(0);
  }

  extractFirstFrame(rawFile, frameFile);
  toWebp(frameFile, currentWebp);
  fs.unlinkSync(rawFile);
  fs.unlinkSync(frameFile);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const historyFile = path.join(HISTORY, `${stamp}-oil.webp`);
  fs.copyFileSync(currentWebp, historyFile);

  const meta = {
    title: `${PAGE_LABEL}油圖`,
    caption: [
      period ? `油圖期間：${period}` : '',
      post.postedOn ? `貼文日期：${post.postedOn.replace(/-/g, '/')}` : ''
    ].filter(Boolean).join('　'),
    pageSlug: 'tigerbowlingsports',
    pageUrl: PAGE_URL,
    venue: 'taichung',
    photoId: '',
    createdTime: post.postedOn ? `${post.postedOn}T00:00:00+08:00` : '',
    fetchedAt: new Date().toISOString(),
    sourceUrl: MIRROR_URL,
    sourcePage: MIRROR_URL,
    imageUrl: post.url,
    sha256: digest,
    file: 'current.webp',
    historyFile: path.relative(ROOT, historyFile)
  };
  fs.writeFileSync(path.join(OUT, 'current.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(lastFile, digest + '\n');
  const historyIndex = fs.readdirSync(HISTORY)
    .filter(name => name.endsWith('.webp'))
    .sort().reverse()
    .map(name => ({
      file: 'history/' + name,
      photoId: '',
      fetchedAt: fs.statSync(path.join(HISTORY, name)).mtime.toISOString()
    }));
  fs.writeFileSync(path.join(OUT, 'history.json'), JSON.stringify(historyIndex, null, 2));
  console.log(`✅ 已更新台中館油圖（${PAGE_LABEL}）`);
  console.log(`   貼文日期：${meta.createdTime || '未知'}　期間：${period || '未知'}`);
  console.log(`   來源：${post.url}`);
  console.log(`   網站圖片：${currentWebp} (${fs.statSync(currentWebp).size} bytes)`);
} catch (err) {
  console.error('❌ 台中館油圖擷取失敗：' + (err?.message || err));
  for (const f of [path.join(OUT, '.download.tmp'), path.join(OUT, '.download.frame.webp')]) {
    try { fs.unlinkSync(f); } catch {}
  }
  process.exit(1);
}
