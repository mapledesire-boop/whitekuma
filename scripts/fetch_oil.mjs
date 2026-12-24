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
/* 多來源嘗試：主來源鏡像頁若改版或暫時讀不到，退回其他鏡像頁形式。
   每一個都會依序嘗試，第一個讀到油圖貼文的即採用。 */
const MIRROR_URLS = [
  MIRROR_URL,
  MIRROR_URL + '?tab=posts',
  MIRROR_URL + '?sort=latest',
  'https://www.localgymsandfitness.com/TW/Taichung/206052282785980/Tiger%E7%90%83%E3%81%AE%E9%81%8B%E5%8B%95%E9%A4%A8/'
];
/* ── Facebook 直接來源（可選）──────────────────────────────────
   鏡像站（localgymsandfitness）普遍落後（實測整站最新貼文停在 2026/11/05），
   所以保留「直接讀 Facebook」這條路。

   兩種憑證任選其一（都能放在 GitHub Actions secrets）：
     FB_ACCESS_TOKEN   Graph API Page access token
                      → 走 /vXX.0/{page_id}/posts（最穩，建議用這個）
     FB_COOKIE        使用者登入態的 cookie 字串
                      → 走 mbasic.facebook.com 的貼文頁 HTML 解析（備援）

   兩者都沒有時，腳本會自動退回鏡像站，網站照常運作。 */
const FB_PAGE_ID = '206052282785980';
const FB_ACCESS_TOKEN = process.env.FB_ACCESS_TOKEN || '';
const FB_COOKIE = process.env.FB_COOKIE || '';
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

function collectOilPosts(md) {
  const imgs = [];
  let m;
  IMG_RE.lastIndex = 0;
  while ((m = IMG_RE.exec(md))) {
    imgs.push({ alt: m[1] || '', url: m[2], pos: m.index });
  }
  if (!imgs.length) return [];

  const dates = [];
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(md))) {
    dates.push({ pos: m.index, iso: `${m[1]}-${m[2]}-${m[3]}` });
  }
  const dateAfter = pos => {
    const hit = dates.find(d => d.pos > pos);
    return hit ? hit.iso : '';
  };

  /* 頁面由新到舊；所有含「油圖／上油／油型」的貼文都是油圖版本 */
  return imgs
    .filter(it => /油圖|上油|油型/.test(it.alt))
    .map(it => ({ url: it.url, alt: it.alt, postedOn: dateAfter(it.pos) }));
}

/* ── Facebook 來源 ──────────────────────────────────────────── */

/* Graph API：拿到貼文文字 + 原圖網址 + 發文時間 */
async function fetchFbPostsViaGraph() {
  if (!FB_ACCESS_TOKEN) return [];
  const fields = 'id,message,created_time,full_picture,attachments{media,subattachments{media,image}}';
  /* token 可能是三種形式：
       - app-id|app-secret（App Access Token）
       - app-id|client-token（Client Token）
       - 一般長字串（Page / User access token）
     Graph API 的 access_token 參數裡，垂直線必須保持原樣（不能 %7C），
     所以只對 token 做部分跳脫：把 %7C 還原成 |。
   */
  const tokenParam = encodeURIComponent(FB_ACCESS_TOKEN).replace(/%7C/g, '|');
  const url = `https://graph.facebook.com/v21.0/${FB_PAGE_ID}/posts?fields=${encodeURIComponent(fields)}&limit=25&access_token=${tokenParam}`;
  const res = await fetch(url, { headers: { 'user-agent': 'whitekuma-oil-fetcher/3.0' } });
  const text = await res.text();
  if (!res.ok) throw new Error(`Graph API HTTP ${res.status}: ${text.slice(0, 300)}`);
  let json;
  try { json = JSON.parse(text); } catch (_) { throw new Error('Graph API 回傳不是 JSON'); }
  if (json.error) throw new Error(`Graph API 錯誤 ${json.error.code}: ${json.error.message}`);
  const posts = [];
  for (const p of json.data || []) {
    const message = p.message || '';
    if (!/油圖|上油|油型/.test(message)) continue;
    /* 原圖優先：attachments → full_picture */
    let img = p.full_picture || '';
    const atts = (p.attachments && p.attachments.data) || [];
    for (const a of atts) {
      const subs = (a.subattachments && a.subattachments.data) || [];
      for (const sub of subs) {
        const m = sub.media || {};
        if (m.image && m.image.src) { img = m.image.src; break; }
      }
      if (img && img !== p.full_picture) break;
    }
    if (!img) continue;
    const created = p.created_time ? new Date(p.created_time) : null;
    posts.push({
      url: img,
      alt: message.slice(0, 300),
      postedOn: created && !isNaN(created)
        ? `${created.getUTCFullYear()}-${String(created.getUTCMonth() + 1).padStart(2, '0')}-${String(created.getUTCDate()).padStart(2, '0')}`
        : '',
      source: 'facebook-graph'
    });
  }
  return posts;
}

/* mbasic 備援：用 cookie 讀貼文頁 HTML，解析文字與圖片網址 */
async function fetchFbPostsViaCookie() {
  if (!FB_COOKIE) return [];
  const res = await fetch('https://mbasic.facebook.com/tigerbowlingsports', {
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
      'accept-language': 'zh-TW,zh;q=0.9',
      'cookie': FB_COOKIE
    }
  });
  const html = await res.text();
  if (!res.ok) throw new Error(`mbasic HTTP ${res.status}`);
  if (/Log into Facebook|login\?next=/i.test(html)) throw new Error('cookie 已失效（被導向登入頁）');
  const posts = [];
  /* 貼文區塊：<div class="userContentWrapper"> ... 文字 ... <img src="..."> */
  const blocks = html.split(/userContentWrapper/i).slice(1);
  for (const b of blocks) {
    /* 貼文文字：抓 tag 之間的純文字，含「油圖／上油／油型」即為油圖貼文。
       前綴長度不設下限（實測貼文開頭可能是「12/22-1/5油圖」只有幾個字）。 */
    const textM = b.match(/userContentWrapper[^>]*>([\s\S]{0,3000}?)<\/div>/i) ||
      b.match(/>([^<>]{0,600}(?:油圖|上油|油型)[^<>]{0,600})</i);
    const text = (textM && textM[1] ? textM[1] : '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ').trim();
    if (!/油圖|上油|油型/.test(text)) continue;
    const imgM = b.match(/src="(https:\/\/scontent[^"]+\.(?:jpg|png|webp)[^"]*)"/i) ||
      b.match(/src="(https:\/\/look\.instagram\.com[^"]*)"/i);
    if (!imgM) continue;
    const timeM = b.match(/data-utime="(\d+)"/i);
    const postedOn = timeM ? new Date(parseInt(timeM[1], 10) * 1000).toISOString().slice(0, 10) : '';
    posts.push({ url: imgM[1].replace(/&amp;/g, '&'), alt: text.slice(0, 300), postedOn, source: 'facebook-cookie' });
  }
  return posts;
}

/* 從貼文文字抽出油圖適用的日期區間，例如「11/25-12/8油圖」 */
function pickPeriod(md, alt) {
  const m = alt.match(/(\d{1,2})\/(\d{1,2})\s*-\s*(\d{1,2})\/(\d{1,2})\s*油圖/);
  if (!m) return '';
  return `${m[1]}/${m[2]} - ${m[3]}/${m[4]}`;
}

/* 鏡像站圖檔實際只有 .webp 副檔名（.jpg 一律 404），因此下載時
   若 .jpg 失敗就自動改試 .webp。 */
function imageCandidates(url) {
  const list = [url];
  if (/\.jpg$/i.test(url)) list.push(url.replace(/\.jpg$/i, '.webp'));
  else if (!/\.webp$/i.test(url)) list.push(url + '.webp');
  return list;
}

async function download(url, output) {
  /* 來源不同，referer 也要不同：
     - 鏡像站圖（img*.localgymsandfitness.com）→ referer 鏡像站
     - Facebook 原圖（scontent*.fbcdn.net）→ referer facebook.com
     否則 Facebook 會回 403。 */
  const isFb = /fbcdn\.net|facebook\.com|instagram\.com/.test(url);
  const headers = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
    'referer': isFb ? 'https://www.facebook.com/' : 'https://www.localgymsandfitness.com/'
  };
  let lastErr = null;
  for (const cand of imageCandidates(url)) {
    try {
      const res = await fetch(cand, { headers });
      if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); continue; }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length < 5000) { lastErr = new Error('圖片過小，可能是錯誤頁面'); continue; }
      fs.writeFileSync(output, bytes);
      return bytes;
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`下載圖片失敗：${lastErr ? lastErr.message : '未知錯誤'}`);
}

/* 鏡像站回傳的是 animated WebP（VP8X + ANIM + 多個 ANMF），
   ffmpeg / ffprobe 無法解碼，所以自己從 RIFF 取出第一個 frame 的 VP8 chunk，
   重組成單張 WebP。

   注意：抽出後**不要**再交給 ffmpeg 重編碼。
   ffmpeg 會重新 lossy 壓縮（畫質有損、體積反而變大），
   而油圖是「線條 + 數字」的本來就該用原畫質的圖。
   直接把抽出來的 VP8 chunk 包成單張 WebP 就是來源原畫質。 */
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

/* 輸出單張 WebP，**不做縮圖、不做有損重編碼**。
   - 輸入已經是單張 WebP（extractFirstFrame 抽出來的）→ 直接複製，
     這樣存檔的就是來源原畫質的 VP8 位元組。
   - 輸入是其他格式（例如真的 jpg）→ 用 ffmpeg 無損轉 WebP（-lossless 1），
     仍然不縮放尺寸。 */
function toWebp(input, output) {
  const buf = fs.readFileSync(input);
  const isWebp = buf.length > 12 &&
    buf.toString('latin1', 0, 4) === 'RIFF' &&
    buf.toString('latin1', 8, 12) === 'WEBP';
  if (isWebp) {
    fs.copyFileSync(input, output);
    return;
  }
  const r = spawnSync('ffmpeg', [
    '-y', '-i', input, '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', output
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    /* ffmpeg 不可用或轉檔失敗 → 退回「原樣複製」。
       正常情況不會走到這裡（來源是 animated WebP，extractFirstFrame 已抽出
       單張 WebP，toWebp 會直接複製）。這裡只是避免沒有 ffmpeg 的環境整個失敗。
       複製原始位元組 = 不縮圖、不重編碼，符合「保留原畫質」要求。 */
    console.warn('   ffmpeg 轉檔失敗，改用原檔複製（不縮圖、不重編碼）：' +
      ((r.stderr || r.error?.message || '').slice(-200)));
    fs.copyFileSync(input, output);
  }
}

/* 把鏡像站上所有歷史油圖版本抓下來存檔（網站可切換版本瀏覽）。
   每次執行都會補抓缺漏的版本，已存在的略過。 */
async function archiveHistoryVersions(md, posts, rawFile, frameFile) {
  const archiveFile = path.join(OUT, 'archive.json');
  let archive = [];
  if (fs.existsSync(archiveFile)) {
    try { archive = JSON.parse(fs.readFileSync(archiveFile, 'utf8')) || []; } catch (_) { archive = []; }
  }
  const known = new Set(archive.map(a => a.url));
  for (const p of posts) {
    if (!p.url || known.has(p.url)) continue;
    const pPeriod = pickPeriod(md, p.alt);
    const base = p.url.split('/').pop().replace(/\.[^.]+$/, '');
    const pOut = path.join(HISTORY, `v-${base}.webp`);
    try {
      const b = await download(p.url, rawFile);
      extractFirstFrame(rawFile, frameFile);
      toWebp(frameFile, pOut);
      for (const f of [rawFile, frameFile]) { try { fs.unlinkSync(f); } catch {} }
      archive.push({
        url: p.url,
        file: 'history/v-' + base + '.webp',
        period: pPeriod,
        postedOn: p.postedOn,
        sha256: crypto.createHash('sha256').update(b).digest('hex')
      });
      known.add(p.url);
      console.log(`   已保存歷史版本：${pPeriod || p.postedOn || p.url}`);
    } catch (e) {
      console.warn(`   歷史版本抓取失敗（略過）：${p.url} — ${e.message}`);
      for (const f of [rawFile, frameFile]) { try { fs.unlinkSync(f); } catch {} }
    }
  }
  if (archive.length) fs.writeFileSync(archiveFile, JSON.stringify(archive, null, 2));
  return archive;
}

/* 用原畫質重新輸出所有已存的油圖版本（來源圖其實一直是原畫質，
   早期版本是經 ffmpeg 有損重編碼 + 縮圖，所以要重跑一次）。
   archive.json 記了每個版本的原始網址，直接重新下載抽第一格即可。 */
async function rebuildAllOriginalQuality(rawFile, frameFile) {
  const archiveFile = path.join(OUT, 'archive.json');
  if (!fs.existsSync(archiveFile)) return 0;
  let archive = [];
  try { archive = JSON.parse(fs.readFileSync(archiveFile, 'utf8')) || []; } catch (_) { archive = []; }
  let n = 0;
  for (const a of archive) {
    if (!a.url || !a.file) continue;
    const target = path.join(OUT, a.file);
    try {
      await download(a.url, rawFile);
      extractFirstFrame(rawFile, frameFile);
      toWebp(frameFile, target);
      n++;
      console.log(`   已改用原畫質重出：${a.file}`);
    } catch (e) {
      console.warn(`   原畫質重出失敗（略過）：${a.file} — ${e.message}`);
    }
    for (const f of [rawFile, frameFile]) { try { fs.unlinkSync(f); } catch {} }
  }
  /* current.webp 也一併用原畫質重出（來源網址記在 current.json） */
  const metaFile = path.join(OUT, 'current.json');
  if (fs.existsSync(metaFile)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.imageUrl) {
        await download(meta.imageUrl, rawFile);
        extractFirstFrame(rawFile, frameFile);
        toWebp(frameFile, path.join(OUT, 'current.webp'));
        n++;
        console.log('   已改用原畫質重出：current.webp');
      }
    } catch (e) {
      console.warn(`   current.webp 原畫質重出失敗：${e.message}`);
    }
    for (const f of [rawFile, frameFile]) { try { fs.unlinkSync(f); } catch {} }
  }
  return n;
}

/* 記錄每個歷史檔案的油圖期間（供網站版本切換時顯示標籤） */
function readPeriods() {
  const f = path.join(OUT, 'periods.json');
  if (!fs.existsSync(f)) return {};
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (_) { return {}; }
}
function writePeriods(map) {
  fs.writeFileSync(path.join(OUT, 'periods.json'), JSON.stringify(map, null, 2));
}

/* 寫出歷史版本索引（供網站切換版本） */
function writeHistoryIndex() {
  /* archive.json 內含每個版本的期間標籤，合併進索引讓網站能顯示 */
  let archive = [];
  const archiveFile = path.join(OUT, 'archive.json');
  if (fs.existsSync(archiveFile)) {
    try { archive = JSON.parse(fs.readFileSync(archiveFile, 'utf8')) || []; } catch (_) { archive = []; }
  }
  const periodByFile = readPeriods();
  for (const a of archive) if (a.file && a.period) periodByFile[a.file] = a.period;
  /* 保留上一次索引裡的 fetchedAt。
     原畫質重出會把所有歷史檔案的 mtime 刷成同一個時間，
     若直接用 mtime，每次執行都會產生無意義的 diff（而且排序會亂掉）。
     所以先讀舊索引沿用 fetchedAt，只有真正的新檔案才用 mtime。 */
  let prevIndex = [];
  const prevIndexFile = path.join(OUT, 'history.json');
  if (fs.existsSync(prevIndexFile)) {
    try { prevIndex = JSON.parse(fs.readFileSync(prevIndexFile, 'utf8')) || []; } catch { prevIndex = []; }
  }
  const prevFetchedAt = new Map();
  for (const p of prevIndex) if (p && p.file && p.fetchedAt) prevFetchedAt.set(p.file, p.fetchedAt);
  /* 同一期間可能有多個檔案（鏡像站版本 + 下載當時的快照），
     索引只留每個期間最新的一個，網站版本列才不會出現重複項目。 */
  const byPeriod = new Map();
  const files = fs.readdirSync(HISTORY)
    .filter(name => name.endsWith('.webp'))
    .sort().reverse();
  for (const name of files) {
    const key = 'history/' + name;
    const period = periodByFile[key] || '';
    /* 沿用舊的 fetchedAt；新檔案才用 mtime */
    const fetchedAt = prevFetchedAt.get(key) || fs.statSync(path.join(HISTORY, name)).mtime.toISOString();
    if (!period) { byPeriod.set(key, { file: key, photoId: '', period: '', fetchedAt }); continue; }
    const prev = byPeriod.get(period);
    if (!prev || prev.fetchedAt < fetchedAt) {
      byPeriod.set(period, { file: key, photoId: '', period, fetchedAt });
    }
  }
  const historyIndex = [...byPeriod.values()]
    .sort(historyIndexCompare);
  fs.writeFileSync(path.join(OUT, 'history.json'), JSON.stringify(historyIndex, null, 2));
  return historyIndex;
}

/* 把期間標籤（例 "12/8 - 12/22"、"10/14 - 10/27"）轉成可比較的時間值。
 * 與前端 index.html 的 oilPeriodKey() 一致：以「結束日」為準，
 * 結束月份 < 起始月份 → 視為跨年（結束日在次年）。
 * 回傳 null 代表標籤無法解析（排序時會 fallback 到 fetchedAt）。 */
function periodEndValue(period) {
  const m = String(period || '').match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*[-–—~至]\s*(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (!m) return null;
  const sm = Number(m[1]);
  const em = Number(m[3]);
  const ed = Number(m[4]);
  /* 沒有年份，用「距 1/1 的天數」當排序鍵即可（只需相對順序） */
  const dayOfYear = (mm, dd) => Math.round(mm * 30.4 + dd);
  let key = dayOfYear(em, ed);
  if (em < sm) key += 365;   // 跨年：結束日屬於次年
  return key;
}

/* 版本排序：新的在上面。
 * 主要依「期間結束時間」倒序；期間解析不出來才用 fetchedAt。
 * 註：原畫質重出會把所有歷史檔案的 mtime 刷成同一個時間，
 *     只靠 fetchedAt 排序會變成亂序，所以期間標籤才是可靠依據。 */
function historyIndexCompare(a, b) {
  const pa = periodEndValue(a.period);
  const pb = periodEndValue(b.period);
  if (pa !== null && pb !== null && pa !== pb) return pb - pa;
  if (pa !== null && pb === null) return -1;
  if (pa === null && pb !== null) return 1;
  return (b.fetchedAt || '').localeCompare(a.fetchedAt || '');
}

/* 每次執行都寫一份狀態記錄到 oil/taichung/status.json，
   讓網站可以顯示「上次自動檢查時間 / 有沒有成功」，
   證明網站是自己在跑的，而不是靠人工。 */
function writeStatus(fields) {
  const statusFile = path.join(OUT, 'status.json');
  let prev = {};
  try {
    if (fs.existsSync(statusFile)) prev = JSON.parse(fs.readFileSync(statusFile, 'utf8')) || {};
  } catch (_) { prev = {}; }
  const next = Object.assign({}, prev, fields, { checkedAt: new Date().toISOString() });
  fs.writeFileSync(statusFile, JSON.stringify(next, null, 2));
  return next;
}

try {
  writeStatus({ lastCheckStartedAt: new Date().toISOString(), lastResult: 'running' });
  let md = '';
  let lastErr = null;
  let usedUrl = '';
  let posts = [];
  let fbSource = '';

  /* ── 步驟 1：先試 Facebook 直接來源（有憑證才會啟用）─────────────
     優先級高於鏡像站，因為鏡像站整站落後（實測最新貼文停在 2026/11/05）。 */
  if (FB_ACCESS_TOKEN || FB_COOKIE) {
    console.log('嘗試 Facebook 直接來源 …');
    for (const [name, fn] of [['facebook-graph', fetchFbPostsViaGraph], ['facebook-cookie', fetchFbPostsViaCookie]]) {
      try {
        const fbPosts = await fn();
        if (fbPosts && fbPosts.length) {
          posts = fbPosts;
          fbSource = name;
          usedUrl = PAGE_URL;
          console.log(`   ✅ ${name} 取得 ${fbPosts.length} 則油圖貼文`);
          break;
        }
        console.warn(`   ${name} 沒取得油圖貼文`);
      } catch (e) {
        console.warn(`   ${name} 失敗：${e && e.message ? e.message : e}`);
        lastErr = e;
      }
    }
  } else {
    console.log('未設定 FB_ACCESS_TOKEN / FB_COOKIE，改用鏡像站來源。');
  }

  /* ── 步驟 2：Facebook 沒結果時才用鏡像站（依序嘗試多個形式）────── */
  if (!posts.length) {
  for (const mirror of MIRROR_URLS) {
    console.log(`讀取 ${mirror} …`);
    let attemptMd = '';
    let attemptErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        attemptMd = await fetchText(`https://r.jina.ai/${mirror}`);
        if (attemptMd && attemptMd.length > 2000) break;
        attemptErr = new Error('回傳內容過短');
      } catch (e) {
        attemptErr = e;
      }
      await sleep(3000 * (i + 1));
    }
    if (!attemptMd || attemptMd.length <= 2000) {
      lastErr = attemptErr || new Error('內容過短');
      console.warn(`   讀取失敗：${lastErr.message}`);
      continue;
    }
    const attemptPosts = collectOilPosts(attemptMd);
    if (!attemptPosts.length) {
      console.warn('   此來源找不到油圖貼文，換下一個來源。');
      lastErr = new Error('來源頁沒有油圖貼文');
      continue;
    }
    md = attemptMd;
    posts = attemptPosts;
    usedUrl = mirror;
    break;
  }
  }
  if (!posts.length) {
    console.log('所有來源都找不到油圖貼文，保留目前油圖。');
    writeStatus({
      lastResult: 'no-oil-post',
      lastError: lastErr ? String(lastErr.message || lastErr) : '找不到油圖貼文',
      lastSuccessAt: (fs.existsSync(path.join(OUT, 'current.json'))
        ? (JSON.parse(fs.readFileSync(path.join(OUT, 'current.json'), 'utf8')).fetchedAt || null)
        : null)
    });
    process.exit(3);
  }
  console.log(`   使用來源：${usedUrl}`);
  /* 頁面由新到舊 → 第一筆是最新 */
  const post = posts[0];
  const period = pickPeriod(md, post.alt);

  const rawFile = path.join(OUT, '.download.tmp');
  const frameFile = path.join(OUT, '.download.frame.webp');
  const bytes = await download(post.url, rawFile);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');

  const lastFile = path.join(OUT, 'last-sha.txt');
  const oldDigest = fs.existsSync(lastFile) ? fs.readFileSync(lastFile, 'utf8').trim() : '';
  const currentWebp = path.join(OUT, 'current.webp');

  if (oldDigest === digest && fs.existsSync(currentWebp)) {
    console.log('台中館油圖未變更，不覆寫網站檔案（仍會補抓歷史版本）。');
    await archiveHistoryVersions(md, posts, rawFile, frameFile);
    /* 舊版存檔是有損重編碼的，若還沒重出過原畫質就重出一次 */
    const encFile = path.join(OUT, '.encoder-version');
    const wantEnc = 'original-v1';
    const curEnc = fs.existsSync(encFile) ? fs.readFileSync(encFile, 'utf8').trim() : '';
    if (curEnc !== wantEnc) {
      console.log('   重新輸出原畫質版本…');
      await rebuildAllOriginalQuality(rawFile, frameFile);
      fs.writeFileSync(encFile, wantEnc + '\n');
    }
    writeHistoryIndex();
    for (const f of [rawFile]) { try { fs.unlinkSync(f); } catch {} }
    writeStatus({
      lastResult: 'unchanged',
      lastError: null,
      lastSource: fbSource || 'mirror',
      lastSuccessAt: (fs.existsSync(path.join(OUT, 'current.json'))
        ? (JSON.parse(fs.readFileSync(path.join(OUT, 'current.json'), 'utf8')).fetchedAt || null)
        : null),
      currentPeriod: period || '',
      currentPostedOn: post.postedOn || ''
    });
    process.exit(0);
  }

  extractFirstFrame(rawFile, frameFile);
  toWebp(frameFile, currentWebp);
  fs.unlinkSync(rawFile);
  fs.unlinkSync(frameFile);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const historyFile = path.join(HISTORY, `${stamp}-oil.webp`);
  fs.copyFileSync(currentWebp, historyFile);
  const periods = readPeriods();
  periods['history/' + path.basename(historyFile)] = period || '';
  writePeriods(periods);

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
    sourceUrl: usedUrl || MIRROR_URL,
    sourcePage: usedUrl || MIRROR_URL,
    sourceKind: fbSource || 'mirror',
    imageUrl: post.url,
    sha256: digest,
    file: 'current.webp',
    historyFile: path.relative(ROOT, historyFile)
  };
  fs.writeFileSync(path.join(OUT, 'current.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(lastFile, digest + '\n');
  fs.writeFileSync(path.join(OUT, '.encoder-version'), 'original-v1\n');

  await archiveHistoryVersions(md, posts, rawFile, frameFile);

  writeHistoryIndex();

  writeStatus({
    lastResult: 'updated',
    lastError: null,
    lastSuccessAt: new Date().toISOString(),
    currentPeriod: period || '',
    currentPostedOn: post.postedOn || '',
    currentSha256: digest,
    lastSource: fbSource || 'mirror'
  });
} catch (err) {
  console.error('❌ 台中館油圖擷取失敗：' + (err?.message || err));
  try {
    writeStatus({
      lastResult: 'error',
      lastError: String(err?.message || err),
      lastSuccessAt: (fs.existsSync(path.join(OUT, 'current.json'))
        ? (JSON.parse(fs.readFileSync(path.join(OUT, 'current.json'), 'utf8')).fetchedAt || null)
        : null)
    });
  } catch (_) {}
  if (err?.stack) console.error(err.stack.split('\n').slice(0, 12).join('\n'));
  for (const f of [path.join(OUT, '.download.tmp'), path.join(OUT, '.download.frame.webp')]) {
    try { fs.unlinkSync(f); } catch {}
  }
  process.exit(1);
}
