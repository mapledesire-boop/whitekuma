#!/usr/bin/env node
/**
 * 自動擷取 Tiger 球の運動館最新油圖。
 *
 * 需要 Facebook Page Access Token（由執行環境提供，不要寫進程式碼）：
 *   FB_PAGE_ACCESS_TOKEN
 * 可選：
 *   FB_PAGE_ID（預設 100063984764426）
 *   FB_GRAPH_VERSION（預設 v26.0）
 *
 * 輸出：
 *   oil/current.webp   給網站顯示的最新油圖
 *   oil/current.json   顯示時間、原始貼文連結、來源資訊
 *   oil/history/       每次圖片內容變更時保留一份歷史版本
 *   oil/last-fbid.txt  上次成功擷取的貼文 ID（用來判斷是否有更新）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
const OUT = path.join(ROOT, 'oil');
const HISTORY = path.join(OUT, 'history');
const PAGE_ID = process.env.FB_PAGE_ID || '100063984764426';
const GRAPH_VERSION = process.env.FB_GRAPH_VERSION || 'v26.0';
const TOKEN = process.env.FB_PAGE_ACCESS_TOKEN || '';
const SOURCE_PAGE = 'https://www.facebook.com/tigerbowlingsports/photos';

if (!TOKEN) {
  console.error('缺少 FB_PAGE_ACCESS_TOKEN；未擷取油圖。');
  process.exit(2);
}

fs.mkdirSync(HISTORY, { recursive: true });

function scorePhoto(p) {
  const text = String(p.message || '') + ' ' + String(p.name || '');
  let score = 0;
  if (/油圖|球道油|上油|油型|oil\s*pattern|lane\s*oil/i.test(text)) score += 100;
  if (/油圖/.test(text)) score += 30;
  if (/出爐/.test(text)) score += 10;
  return score;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'whitekuma-oil-fetcher/1.0' } });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok || data.error) {
    throw new Error(`Facebook HTTP ${res.status}: ${data.error?.message || data.raw?.slice(0, 300)}`);
  }
  return data;
}

async function listPhotos() {
  const fields = ['id', 'created_time', 'message', 'name', 'permalink_url', 'images'].join(',');
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${PAGE_ID}/photos?fields=${encodeURIComponent(fields)}&limit=50`;
  const data = await fetchJson(url);
  return (data.data || [])
    .map(p => ({ ...p, _score: scorePhoto(p), _created: Date.parse(p.created_time || '') || 0 }))
    .sort((a, b) => b._score - a._score || b._created - a._created);
}

function pickImage(photo) {
  const images = (photo.images || []).filter(x => x && x.source).sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
  return images[0]?.source || '';
}

async function download(url, output) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 whitekuma-oil-fetcher/1.0' } });
  if (!res.ok) throw new Error(`下載圖片失敗 HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < 1000) throw new Error('下載圖片過小，可能是錯誤頁面');
  fs.writeFileSync(output, bytes);
  return bytes;
}

function toWebp(input, output, maxSide = 1800) {
  const probe = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', input
  ], { encoding: 'utf8' });
  const [w0, h0] = (probe.stdout || '').trim().split('x').map(Number);
  if (!w0 || !h0) throw new Error('無法讀取圖片尺寸');
  const scale = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const r = spawnSync('ffmpeg', ['-y', '-i', input, '-vf', `scale=${w}:${h}`, '-c:v', 'libwebp', '-quality', '86', output], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`WebP 轉檔失敗: ${(r.stderr || '').slice(-500)}`);
}

try {
  const photos = await listPhotos();
  if (!photos.length) throw new Error('Facebook 沒有回傳任何照片');
  const oilPhotos = photos.filter(p => p._score >= 100);
  const selected = oilPhotos[0] || null;
  if (!selected) {
    console.log('沒有在最近 50 張公開照片中找到含「油圖／上油／oil pattern」關鍵字的貼文；保留目前油圖。');
    process.exit(3);
  }

  const imageUrl = pickImage(selected);
  if (!imageUrl) throw new Error('貼文沒有可下載的圖片');
  const temp = path.join(OUT, '.download.tmp');
  const bytes = await download(imageUrl, temp);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  const lastFbidFile = path.join(OUT, 'last-fbid.txt');
  const oldFbid = fs.existsSync(lastFbidFile) ? fs.readFileSync(lastFbidFile, 'utf8').trim() : '';
  const currentWebp = path.join(OUT, 'current.webp');
  const currentJson = path.join(OUT, 'current.json');

  if (oldFbid === selected.id && fs.existsSync(currentWebp)) {
    console.log(`油圖未變更（${selected.id}），不覆蓋網站檔案。`);
    process.exit(0);
  }

  toWebp(temp, currentWebp);
  fs.unlinkSync(temp);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const historyFile = path.join(HISTORY, `${stamp}-${selected.id}.webp`);
  fs.copyFileSync(currentWebp, historyFile);

  const meta = {
    title: selected.name || 'Tiger 球の運動館油圖',
    caption: selected.message || '',
    pageId: PAGE_ID,
    photoId: selected.id,
    createdTime: selected.created_time || '',
    fetchedAt: new Date().toISOString(),
    sourceUrl: selected.permalink_url || `https://www.facebook.com/photo.php?fbid=${selected.id}`,
    sourcePage: SOURCE_PAGE,
    imageUrl,
    sha256: digest,
    file: 'current.webp',
    historyFile: path.relative(ROOT, historyFile)
  };
  fs.writeFileSync(currentJson, JSON.stringify(meta, null, 2));
  fs.writeFileSync(lastFbidFile, selected.id + '\n');
  const historyIndex = fs.readdirSync(HISTORY)
    .filter(name => name.endsWith('.webp'))
    .sort().reverse()
    .map(name => ({
      file: 'history/' + name,
      photoId: name.split('-').pop().replace(/\.webp$/, ''),
      fetchedAt: fs.statSync(path.join(HISTORY, name)).mtime.toISOString()
    }));
  fs.writeFileSync(path.join(OUT, 'history.json'), JSON.stringify(historyIndex, null, 2));
  console.log(`✅ 已更新 Tiger 油圖：${selected.id}`);
  console.log(`   擷取時間：${meta.fetchedAt}`);
  console.log(`   來源：${meta.sourceUrl}`);
  console.log(`   網站圖片：${currentWebp} (${fs.statSync(currentWebp).size} bytes)`);
} catch (err) {
  console.error('❌ Tiger 油圖擷取失敗：' + (err?.message || err));
  try { fs.unlinkSync(path.join(OUT, '.download.tmp')); } catch {}
  process.exit(1);
}
