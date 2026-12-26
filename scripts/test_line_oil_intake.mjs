/* 端對端測試：假 LINE API + 帶簽章的 webhook POST
 * 驗證 line_oil_intake.mjs 能：
 *   1. 驗簽通過 → 接受
 *   2. 簽章錯誤 → 403
 *   3. 圖片訊息 → 寫入 oil/taichung/（current.webp / current.json / history.json / status.json）
 *   4. 文字訊息 → 忽略
 *   5. 相同內容 → 不重複寫
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { makeTwoDifferentWebps } from './_oil_fixture.mjs';

const ROOT = process.argv[2] || '/home/node/.openclaw/workspace/whitekuma';
const TMP = fs.mkdtempSync('/tmp/lineoil-');
const SECRET = 'test-secret-abc';
/* 測試素材現場產生（原本寫死 /tmp/test_anim.webp 與 /tmp/anim.webp，
   換台機器就會 ENOENT） */
const { a: ANIM_A, b: ANIM_B } = makeTwoDifferentWebps();
const IMG = fs.readFileSync(ANIM_A);

const IMG_PATH = path.join(TMP, 'served.webp');
fs.writeFileSync(IMG_PATH, IMG);

/* ── 假 LINE API：回傳圖片內容（圖片檔可隨時替換） ─────────── */
const fakeLine = http.createServer((req, res) => {
  if (req.url.startsWith('/v2/bot/message/') && req.url.endsWith('/content')) {
    res.writeHead(200, { 'content-type': 'image/webp' });
    res.end(fs.readFileSync(IMG_PATH));
    return;
  }
  res.writeHead(404); res.end('nope');
});
await new Promise(r => fakeLine.listen(3999, '127.0.0.1', r));

/* ── 啟動 intake（工作目錄 = TMP 的油圖目錄） ───────────────── */
const oilDir = path.join(TMP, 'oil', 'taichung');
fs.mkdirSync(path.join(oilDir, 'history'), { recursive: true });
/* 先放一份既有油圖，驗證「既有油圖不被刪除」 */
fs.writeFileSync(path.join(oilDir, 'current.webp'), Buffer.from('OLDEXISTING'));
fs.writeFileSync(path.join(oilDir, 'current.json'), JSON.stringify({ fetchedAt: '2026-01-01T00:00:00.000Z', caption: '舊的' }, null, 2));

const child = spawn('node', [path.join(ROOT, 'scripts', 'line_oil_intake.mjs')], {
  cwd: TMP,
  env: {
    ...process.env,
    PORT: '3998',
    LINE_CHANNEL_SECRET: SECRET,
    LINE_CHANNEL_TOKEN: 'fake-token',
    LINE_API_BASE: 'http://127.0.0.1:3999',
    /* 油圖寫到暫存目錄，絕不碰線上檔案 */
    OIL_OUT_DIR: oilDir,
    OIL_REQUIRE_WRITE: '1',
    /* 這台機器的 fetch 預設走 egress proxy，會把對 127.0.0.1 的請求也送出去。
       測試時要讓假 LINE API 直連。 */
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    OIL_ALWAYS_ACCEPT: '1'
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
let out = '';
child.stdout.on('data', d => { out += d.toString(); process.stdout.write('[intake] ' + d.toString()); });
child.stderr.on('data', d => process.stdout.write('[intake-err] ' + d.toString()));
await new Promise(r => setTimeout(r, 1500));

/* ── 送簽章 webhook ───────────────────────────────────────── */
function post(payload, signSecret = SECRET) {
  const body = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', signSecret).update(body).digest('base64');
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1', port: 3998, path: '/webhook', method: 'POST',
      headers: { 'content-type': 'application/json', 'x-line-signature': sig, 'content-length': Buffer.byteLength(body) }
    }, res => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.end(body);
  });
}

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra); }
}

/* 1. 錯誤簽章 → 403 */
console.log('\n[測試 1] 簽章錯誤');
let r = await post({ events: [] }, 'wrong-secret');
check('錯誤簽章被拒（403）', r.status === 403, `status=${r.status}`);

/* 2. 正確簽章 + 空事件 → 200 */
console.log('\n[測試 2] 正確簽章');
r = await post({ events: [] });
check('正確簽章被接受（200）', r.status === 200, `status=${r.status}`);

/* 3. 圖片訊息 → 寫入油圖 */
console.log('\n[測試 3] 圖片訊息');
r = await post({ events: [{ type: 'message', message: { type: 'image', id: 'msg-1' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 2500));
check('current.webp 已更新（不再是舊佔位內容）',
  fs.readFileSync(path.join(oilDir, 'current.webp')).toString('latin1').slice(0, 4) === 'RIFF',
  'head=' + fs.readFileSync(path.join(oilDir, 'current.webp')).toString('latin1').slice(0, 8));
const cur = JSON.parse(fs.readFileSync(path.join(oilDir, 'current.json'), 'utf8'));
check('current.json 記錄 sourceKind=line-note', cur.sourceKind === 'line-note', JSON.stringify(cur).slice(0, 120));
check('current.json 有 sha256', !!(cur.sha256 && cur.sha256.length === 64));
check('history 有新檔', fs.readdirSync(path.join(oilDir, 'history')).some(f => f.endsWith('-oil.webp')));
const hidx = JSON.parse(fs.readFileSync(path.join(oilDir, 'history.json'), 'utf8'));
check('history.json 索引存在', Array.isArray(hidx));
const st = JSON.parse(fs.readFileSync(path.join(oilDir, 'status.json'), 'utf8'));
check('status.json 記錄 updated', st.lastResult === 'updated', JSON.stringify(st).slice(0, 150));

/* 4. 文字訊息 → 忽略 */
console.log('\n[測試 4] 文字訊息');
const before = fs.readFileSync(path.join(oilDir, 'current.webp'));
r = await post({ events: [{ type: 'message', message: { type: 'text', id: 'm2', text: 'hi' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 1200));
check('文字訊息未改動油圖', fs.readFileSync(path.join(oilDir, 'current.webp')).equals(before));

/* 4b. 含期間的文字 → 記下期間（下一張圖用） */
console.log('\n[測試 4b] 期間提示文字');
r = await post({ events: [{ type: 'message', message: { type: 'text', id: 'm3', text: '油圖期間 12/22 - 1/5' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 1200));
check('期間已記錄', (() => {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(oilDir, '.line-period-hint.json'), 'utf8'));
    return d.period === '12/22 - 1/5';
  } catch (_) { return false; }
})());

/* 5. 相同圖片 → 不重複寫 */
console.log('\n[測試 5] 重複圖片');
const histBefore = fs.readdirSync(path.join(oilDir, 'history')).length;
r = await post({ events: [{ type: 'message', message: { type: 'image', id: 'msg-2' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 2000));
check('重複圖片沒有多產生歷史檔', fs.readdirSync(path.join(oilDir, 'history')).length === histBefore,
  `${histBefore} → ${fs.readdirSync(path.join(oilDir, 'history')).length}`);

/* 5b. 期間提示 → 下一張「不同」的圖會套用該期間 */
console.log('\n[測試 5b] 期間套用到下一張圖');
/* 換一張不同的圖（改變 fake API 提供的位元組 → sha256 不同） */
const alt = fs.readFileSync(ANIM_B);
fs.writeFileSync(IMG_PATH, alt);
r = await post({ events: [{ type: 'message', message: { type: 'text', id: 'm9', text: '油圖期間 12/22 - 1/5' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 800));
check('期間已重設', (() => {
  try { return JSON.parse(fs.readFileSync(path.join(oilDir, '.line-period-hint.json'), 'utf8')).period === '12/22 - 1/5'; }
  catch (_) { return false; }
})());
r = await post({ events: [{ type: 'message', message: { type: 'image', id: 'msg-3' }, source: { groupId: 'g1' } }] });
await new Promise(r2 => setTimeout(r2, 2500));
const cur2 = JSON.parse(fs.readFileSync(path.join(oilDir, 'current.json'), 'utf8'));
check('新圖套用了期間標籤', (cur2.caption || '').includes('12/22 - 1/5'), JSON.stringify(cur2.caption));
check('期間用掉後已清空', (() => {
  try { return (JSON.parse(fs.readFileSync(path.join(oilDir, '.line-period-hint.json'), 'utf8')).period || '') === ''; }
  catch (_) { return false; }
})());
/* 6. 既有油圖檔案仍存在 */
console.log('\n[測試 6] 既有檔案保留');
check('既有 current.json 仍存在', fs.existsSync(path.join(oilDir, 'current.json')));

child.kill();
fakeLine.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n=== 結果：${pass} 通過 / ${fail} 失敗 ===`);
process.exit(fail ? 1 : 0);
