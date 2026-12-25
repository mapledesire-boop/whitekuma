#!/usr/bin/env node
/* 台中館油圖「LINE 記事本」來源接收器
 *
 * 用途
 * ────
 * LINE 官方帳號被拉進保齡球館的群組後，只要有人在群組的「記事本（Note）」
 * 貼一張油圖，這支程式就會：
 *   1. 驗證 LINE webhook 簽章（HMAC-SHA256，確認真的來自 LINE）
 *   2. 取出訊息裡的圖片（用 message id 向 LINE 取原始內容）
 *   3. 轉成 WebP、寫進 oil/taichung/（current.webp + current.json + history/）
 *   4. 順手把改動 commit + push 給網站（GitHub Pages）
 *
 * 為什麼要自己收 webhook
 * ────────────────────
 * 網站原本的油圖來源是 Facebook 貼文，但 App 拿不到 pages_read_engagement，
 * 鏡像站又整站落後（實測最新貼文停在 2026/12/09）。
 * 館內自己把油圖貼到 LINE 群組記事本，是最直接、不用第三方權限的來源。
 *
 * 設計重點
 * ────────
 * - 只接受「圖片訊息」；文字訊息會被忽略（不會把無關對話寫成油圖）。
 * - 內容雜湊相同 → 不重複寫檔、不產生多餘 commit。
 * - 既有油圖一律不刪除（只新增 / 更新 current）。
 * - 收到圖片但不是油圖時，也不會污染 current.json（用 caption 關鍵字判斷）。
 *
 * 環境變數
 * ────────
 *   LINE_CHANNEL_SECRET  LINE Developers Console 的 Channel secret（必填）
 *   LINE_CHANNEL_TOKEN   LINE Developers Console 的 Channel access token（必填）
 *   OIL_GROUP_ID         只接受這個群組（可選；不填則接受所有群組）
 *   OIL_ALWAYS_ACCEPT    設成 1 時，不檢查關鍵字也當成油圖（可選）
 *   PORT                 監聽埠（預設 3003）
 *   GITHUB_TOKEN         自動 push 用（可選；沒設定就只寫檔不 push）
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(process.cwd());
/* 油圖輸出目錄。測試時可用 OIL_OUT_DIR 指到暫存目錄，
   避免測試把線上的油圖蓋掉。 */
const OUT = process.env.OIL_OUT_DIR
  ? path.resolve(process.env.OIL_OUT_DIR)
  : path.join(ROOT, 'oil', 'taichung');
const HISTORY = path.join(OUT, 'history');

const LINE_SECRET = process.env.LINE_CHANNEL_SECRET || '';
const LINE_TOKEN = process.env.LINE_CHANNEL_TOKEN || '';
const OIL_GROUP_ID = process.env.OIL_GROUP_ID || '';
const ALWAYS_ACCEPT = process.env.OIL_ALWAYS_ACCEPT === '1';
const PORT = Number(process.env.PORT || 3003);
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
/* LINE API 根網址（測試時可改寫到本地假伺服器） */
const LINE_API_BASE = process.env.LINE_API_BASE || 'https://api-data.line.me';

/* 油圖判斷關鍵字：貼文文字出現任一個就當成油圖 */
const OIL_KEYWORDS = /油圖|上油|油型|油層|油份|oil\s*pattern|油道/i;

/* 期間標籤：像 "12/8 - 12/22"、"12/8~12/22" */
const PERIOD_RE = /(\d{1,2}\s*\/\s*\d{1,2})\s*[-–—~至]\s*(\d{1,2}\s*\/\s*\d{1,2})/;

/* 待套用的期間標籤。
   油圖圖片本身沒有寫日期（只有圖型與數值），日期是貼文說明文字裡的
   「油圖期間 12/8 - 12/22」。LINE 記事本貼文很可能只有圖片、沒有文字，
   所以做法是：先在群組打一行含日期的文字（例：「油圖期間 12/22 - 1/5」），
   下一張圖片進來時就用這段期間當標籤。用掉一次就清掉。 */
let pendingPeriod = '';
const PERIOD_FILE = path.join(OUT, '.line-period-hint.json');

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function ensureDirs() {
  fs.mkdirSync(HISTORY, { recursive: true });
}

/* ── LINE 簽章驗證 ────────────────────────────────────────────
   LINE 用 HMAC-SHA256(channelSecret, rawBody) 產生 base64 簽章，
   放在 X-Line-Signature 標頭。必須用「原始 body 位元組」計算，
   不能先 parse JSON 再重新序列化。 */
function verifySignature(rawBody, signatureHeader) {
  if (!LINE_SECRET) return { ok: false, reason: 'no-secret' };
  if (!signatureHeader) return { ok: false, reason: 'no-signature' };
  const expected = crypto.createHmac('sha256', LINE_SECRET).update(rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signatureHeader));
  if (a.length !== b.length) return { ok: false, reason: 'mismatch' };
  return { ok: crypto.timingSafeEqual(a, b), reason: 'mismatch' };
}

/* ── 向 LINE 取訊息內容（圖片本體） ─────────────────────────── */
async function fetchContent(messageId) {
  const res = await fetch(`${LINE_API_BASE}/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
    headers: { Authorization: `Bearer ${LINE_TOKEN}` }
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`LINE content HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { bytes: buf, contentType: res.headers.get('content-type') || 'application/octet-stream' };
}

/* ── 圖片轉 WebP（不縮圖） ─────────────────────────────────────
   來源油圖多半是 animated WebP；先抽出第一格 VP8（和既有 fetch_oil.mjs 一致），
   不是 WebP 就用 ffmpeg 無lossless轉檔。都不做縮圖，保留原畫質。 */
function extractFirstFrame(input, output) {
  const buf = fs.readFileSync(input);
  if (buf.length < 16 ||
      buf.toString('latin1', 0, 4) !== 'RIFF' ||
      buf.toString('latin1', 8, 12) !== 'WEBP') {
    return false;
  }
  /* 走過 VP8X / ANIM / ANMF → 找第一個 ANMF 裡的 VP8 / VP8L chunk */
  let off = 12;
  while (off + 8 <= buf.length) {
    const fourcc = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (fourcc === 'VP8X') {
      const flags = buf.readUInt32LE(body);
      if (!(flags & 0x02)) { /* 非 animated → 直接是靜態圖 */
        const staticFile = output.replace(/\.frame\.webp$/, '.static.webp');
        fs.writeFileSync(staticFile, buf);
        return staticFile;
      }
    }
    if (fourcc === 'VP8 ' || fourcc === 'VP8L') {
      /* 單張靜態 WebP（沒有 VP8X/ANMF）→ 直接回傳原檔即可 */
      return input;
    }
    if (fourcc === 'ANMF') {
      /* ANMF 結構：x(3) y(3) w-1(3) h-1(3) duration(3) flags(1) = 16 bytes header，
         之後才是子 chunk（VP8 / VP8L）。 */
      const sub = buf.subarray(body + 16);
      let o = 0;
      while (o + 8 <= sub.length) {
        const sfcc = sub.toString('latin1', o, o + 4);
        const ssize = sub.readUInt32LE(o + 4);
        const sbody = o + 8;
        if (sfcc === 'VP8 ' || sfcc === 'VP8L') {
          const payload = sub.subarray(sbody, sbody + ssize);
          const header = Buffer.alloc(20);
          header.write('RIFF', 0, 'latin1');
          header.writeUInt32LE(12 + payload.length, 4);
          header.write('WEBP', 8, 'latin1');
          header.write(sfcc, 12, 'latin1');
          header.writeUInt32LE(payload.length, 16);
          fs.writeFileSync(output, Buffer.concat([header, payload]));
          return output;
        }
        o = sbody + ssize + (ssize & 1);
      }
      break;
    }
    off = body + size + (size & 1);
  }
  return false;
}

function toWebp(input, output) {
  const buf = fs.readFileSync(input);
  const isWebp = buf.length > 12 &&
    buf.toString('latin1', 0, 4) === 'RIFF' &&
    buf.toString('latin1', 8, 12) === 'WEBP';
  if (isWebp) { fs.copyFileSync(input, output); return true; }
  const r = spawnSync('ffmpeg', [
    '-y', '-i', input, '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', output
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    log('   ffmpeg 轉檔失敗，改用原檔複製：', (r.stderr || r.error?.message || '').slice(-160));
    fs.copyFileSync(input, output);
  }
  return true;
}

/* ── 寫入油圖（沿用既有 current.json 欄位格式） ─────────────── */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || fallback; }
  catch (_) { return fallback; }
}

/* 讀 / 寫「待套用的期間標籤」 */
function loadPeriodHint() {
  const d = readJson(PERIOD_FILE, null);
  pendingPeriod = (d && typeof d.period === 'string') ? d.period : '';
}
function savePeriodHint() {
  try { fs.writeFileSync(PERIOD_FILE, JSON.stringify({ period: pendingPeriod }, null, 2)); }
  catch (_) {}
}

function writeCurrent({ period, postedOn, digest, imageUrl, sourceKind }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const historyFile = path.join(HISTORY, `${stamp}-oil.webp`);
  fs.copyFileSync(path.join(OUT, 'current.webp'), historyFile);

  const periods = readJson(path.join(OUT, 'periods.json'), {});
  periods['history/' + path.basename(historyFile)] = period || '';
  fs.writeFileSync(path.join(OUT, 'periods.json'), JSON.stringify(periods, null, 2));

  const meta = {
    title: 'Tiger 球の運動館（台中館）油圖',
    caption: [
      period ? `油圖期間：${period}` : '',
      postedOn ? `貼文日期：${postedOn.replace(/-/g, '/')}` : ''
    ].filter(Boolean).join('　'),
    pageSlug: 'tigerbowlingsports',
    pageUrl: 'https://www.facebook.com/tigerbowlingsports/',
    venue: 'taichung',
    photoId: '',
    createdTime: postedOn ? `${postedOn}T00:00:00+08:00` : '',
    fetchedAt: new Date().toISOString(),
    sourceUrl: imageUrl || '',
    sourcePage: imageUrl || '',
    sourceKind: sourceKind || 'line-note',
    imageUrl: imageUrl || '',
    sha256: digest,
    file: 'current.webp',
    historyFile: path.relative(ROOT, historyFile)
  };
  fs.writeFileSync(path.join(OUT, 'current.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(OUT, 'last-sha.txt'), digest + '\n');
  return meta;
}

/* 補寫 history.json 索引（網站版本切換用） */
function writeHistoryIndex() {
  let archive = [];
  try { archive = readJson(path.join(OUT, 'archive.json'), []); } catch (_) { archive = []; }
  const periodByFile = readJson(path.join(OUT, 'periods.json'), {});
  for (const a of archive) if (a.file && a.period) periodByFile[a.file] = a.period;

  let prevIndex = [];
  try { prevIndex = readJson(path.join(OUT, 'history.json'), []); } catch (_) { prevIndex = []; }
  const prevFetchedAt = new Map();
  for (const p of prevIndex) if (p && p.file && p.fetchedAt) prevFetchedAt.set(p.file, p.fetchedAt);

  const byPeriod = new Map();
  let files = [];
  try { files = fs.readdirSync(HISTORY).filter(n => n.endsWith('.webp')).sort().reverse(); }
  catch (_) { files = []; }
  for (const name of files) {
    const key = 'history/' + name;
    const period = periodByFile[key] || '';
    const fetchedAt = prevFetchedAt.get(key) ||
      (fs.existsSync(path.join(HISTORY, name)) ? fs.statSync(path.join(HISTORY, name)).mtime.toISOString() : '');
    if (!period) { byPeriod.set(key, { file: key, photoId: '', period: '', fetchedAt }); continue; }
    const prev = byPeriod.get(period);
    if (!prev || prev.fetchedAt < fetchedAt) byPeriod.set(period, { file: key, photoId: '', period, fetchedAt });
  }
  const idx = [...byPeriod.values()].sort((a, b) => {
    const key = p => {
      const m = PERIOD_RE.exec(String(p || ''));
      if (!m) return null;
      const sm = Number(m[1].split('/')[0]);
      const em = Number(m[2].split('/')[0]);
      const ed = Number(m[2].split('/')[1]);
      let k = Math.round(em * 30.4 + ed);
      if (em < sm) k += 365;
      return k;
    };
    const pa = key(a.period), pb = key(b.period);
    if (pa !== null && pb !== null && pa !== pb) return pb - pa;
    if (pa !== null && pb === null) return -1;
    if (pa === null && pb !== null) return 1;
    return (b.fetchedAt || '').localeCompare(a.fetchedAt || '');
  });
  fs.writeFileSync(path.join(OUT, 'history.json'), JSON.stringify(idx, null, 2));
}

function writeStatus(fields) {
  const f = path.join(OUT, 'status.json');
  const prev = readJson(f, {});
  const next = Object.assign({}, prev, fields, { checkedAt: new Date().toISOString() });
  fs.writeFileSync(f, JSON.stringify(next, null, 2));
}

/* ── push 到網站 ─────────────────────────────────────────────── */
async function pushToSite(reason) {
  if (!GITHUB_TOKEN) { log('未設定 GITHUB_TOKEN，只寫檔不 push。'); return false; }
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    log('工作目錄不是 git 倉庫，只寫檔不 push。');
    return false;
  }
  const remote = `https://x-access-token:${GITHUB_TOKEN}@github.com/mapledesire-boop/whitekuma.git`;
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  run('git', ['config', 'user.name', 'whitekuma-bot']);
  run('git', ['config', 'user.email', 'whitekuma-bot@users.noreply.github.com']);
  run('git', ['remote', 'set-url', 'origin', remote]);
  run('git', ['add', '-A', 'oil/taichung']);
  const diff = run('git', ['diff', '--cached', '--name-only', '--diff-filter=D', '--', 'oil/']);
  if ((diff.stdout || '').trim()) {
    log('偵測到油圖刪除，全部還原（既有油圖不可刪除）。');
    for (const f of diff.stdout.trim().split('\n')) {
      if (f.trim()) run('git', ['checkout', 'HEAD', '--', f.trim()]);
    }
    run('git', ['restore', '--staged', 'oil/']);
    run('git', ['add', '-A', 'oil/taichung']);
  }
  const st = run('git', ['diff', '--cached', '--quiet']);
  if (st.status === 0) { log('沒有變更，略過 push。'); return false; }
  const commit = run('git', ['commit', '-m', `chore(oil): 從 LINE 記事本更新台中館油圖 ${reason}`]);
  if (commit.status !== 0) {
    log('commit 失敗：', (commit.stdout || '').slice(-200), (commit.stderr || '').slice(-200));
    return false;
  }
  for (let i = 1; i <= 3; i++) {
    const push = run('git', ['push', 'origin', 'HEAD:main']);
    if (push.status === 0) { log('✅ push 成功'); return true; }
    log(`push 失敗，重試第 ${i} 次`);
    run('git', ['pull', '--rebase', 'origin', 'main']);
    await sleep(8000);
  }
  log('❌ push 最終失敗');
  return false;
}

/* ── 處理一則 LINE 訊息事件 ─────────────────────────────────── */
async function handleEvent(ev) {
  if (!ev || ev.type !== 'message') return;
  const msg = ev.message || {};
  const src = ev.source || {};
  const groupId = src.groupId || '';

  if (OIL_GROUP_ID && groupId !== OIL_GROUP_ID) {
    log('群組不符（不是目標油圖群組），忽略。');
    return;
  }

  const text = String(msg.text || '');

  /* 文字訊息：可能是在說明這次的油圖期間（例如「油圖期間 12/22 - 1/5」）。
     把期間記下來，等下一張圖片進來時當標籤用。 */
  if (msg.type === 'text') {
    const pm = PERIOD_RE.exec(text);
    if (pm) {
      pendingPeriod = `${pm[1].replace(/\s+/g, '')} - ${pm[2].replace(/\s+/g, '')}`;
      savePeriodHint();
      log(`📝 記下油圖期間：${pendingPeriod}（下一張圖片會用這個標籤）`);
    } else {
      log('文字訊息（不含期間），忽略。');
    }
    return;
  }

  if (msg.type !== 'image') {
    log(`訊息類型 ${msg.type}，不是圖片，忽略。`);
    return;
  }

  /* 判斷要不要收：
     - 已指定 OIL_GROUP_ID（專用油圖群組）→ 該群組的圖片一律當油圖。
       因為貼到記事本時貼文可能只有圖片、沒有標題文字。
     - 沒指定群組 → 只收文字含油圖關鍵字的圖片，避免把群裡的日常照片
       誤當成油圖。 */
  const dedicatedGroup = !!OIL_GROUP_ID && groupId === OIL_GROUP_ID;
  if (!dedicatedGroup && !ALWAYS_ACCEPT && !OIL_KEYWORDS.test(text)) {
    log('文字不含油圖關鍵字，且不是專用油圖群組，忽略這張圖。');
    return;
  }

  let bytes, contentType;
  try {
    ({ bytes, contentType } = await fetchContent(msg.id));
  } catch (e) {
    log('❌ 取圖失敗：', e.message);
    writeStatus({ lastResult: 'error', lastError: 'line-content-failed: ' + e.message });
    return;
  }
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  const lastFile = path.join(OUT, 'last-sha.txt');
  const oldDigest = fs.existsSync(lastFile) ? fs.readFileSync(lastFile, 'utf8').trim() : '';
  if (oldDigest === digest && fs.existsSync(path.join(OUT, 'current.webp'))) {
    log('油圖未變更，不覆寫。');
    return;
  }

  /* 安全閘：只在「明確指定要寫的目錄」或正式油圖目錄操作。
     測試時用 OIL_OUT_DIR 指到暫存目錄，避免蓋掉線上的油圖。 */
  if (process.env.OIL_REQUIRE_WRITE === '1' && !process.env.OIL_OUT_DIR && !process.env.ALLOW_LIVE_OIL_WRITE) {
    log('⚠️ 未設定 OIL_OUT_DIR 且未允許寫入線上油圖，放棄寫入。');
    return;
  }

  ensureDirs();
  const rawFile = path.join(OUT, '.line.download.tmp');
  fs.writeFileSync(rawFile, bytes);

  const frameFile = path.join(OUT, '.line.frame.webp');
  let frame = frameFile;
  try {
    const got = extractFirstFrame(rawFile, frameFile);
    if (got) frame = got;
    else frame = rawFile;
  } catch (e) {
    log('抽第一格失敗，直接用原檔：', e.message);
    frame = rawFile;
  }
  toWebp(frame, path.join(OUT, 'current.webp'));
  try { fs.unlinkSync(rawFile); } catch (_) {}
  try { if (frame !== rawFile) fs.unlinkSync(frame); } catch (_) {}

  const pm = PERIOD_RE.exec(text);
  let period = pm ? `${pm[1].replace(/\s+/g, '')} - ${pm[2].replace(/\s+/g, '')}` : '';
  /* 圖片訊息通常沒有文字 → 用先前記下的期間（說明文字裡的「油圖期間」） */
  if (!period && pendingPeriod) period = pendingPeriod;
  const postedOn = '';
  const meta = writeCurrent({
    period,
    postedOn,
    digest,
    imageUrl: '',
    sourceKind: 'line-note'
  });
  writeHistoryIndex();
  writeStatus({
    lastResult: 'updated',
    lastError: null,
    lastSuccessAt: new Date().toISOString(),
    currentPeriod: period || '',
    currentPostedOn: postedOn || '',
    currentSha256: digest,
    lastSource: 'line-note'
  });
  log('✅ 已更新油圖：', meta.caption || '(無期間標籤)', contentType);
  /* 期間用掉就清掉，避免下一張圖誤用舊期間 */
  if (pendingPeriod) { pendingPeriod = ''; savePeriodHint(); }
  await pushToSite(period ? `（${period}）` : '');
}

/* ── HTTP 伺服器 ────────────────────────────────────────────── */
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const raw = Buffer.concat(chunks);
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'line-oil-intake', hasSecret: !!LINE_SECRET }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405); res.end('method not allowed'); return;
    }
    const sig = req.headers['x-line-signature'];
    const check = verifySignature(raw, sig);
    if (!check.ok) {
      log('⚠️ 簽章驗證失敗：', check.reason);
      res.writeHead(403); res.end('invalid signature');
      return;
    }
    let body;
    try { body = JSON.parse(raw.toString('utf8')); }
    catch (_) { res.writeHead(400); res.end('bad json'); return; }
    const events = Array.isArray(body.events) ? body.events : [];
    log(`收到 ${events.length} 個事件`);
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('OK');
    for (const ev of events) {
      try { await handleEvent(ev); }
      catch (e) { log('❌ 處理事件失敗：', e?.message || e); }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  ensureDirs();
  loadPeriodHint();
  log(`LINE 油圖接收器啟動：0.0.0.0:${PORT}`);
  if (pendingPeriod) log(`   待套用期間：${pendingPeriod}`);
  if (!LINE_SECRET) log('⚠️ 未設定 LINE_CHANNEL_SECRET，簽章驗證會擋掉所有請求。');
  if (!LINE_TOKEN) log('⚠️ 未設定 LINE_CHANNEL_TOKEN，取圖會失敗。');
});
