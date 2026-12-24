#!/usr/bin/env node
/**
 * Facebook Login 完整授權流程（使用者 → Page access token → GitHub secret）
 *
 * 兩種模式：
 *   1. 產生授權網址（給使用者點）
 *      node scripts/get_fb_page_token.mjs <APP_ID> <APP_SECRET> --url
 *   2. 換取 token（使用者授權後，把網址列貼回來）
 *      node scripts/get_fb_page_token.mjs <APP_ID> <APP_SECRET> <CODE_OR_REDIRECT_URL>
 *
 * 流程：
 *   1. /oauth/access_token?grant_type=authorization_code  → User Token
 *   2. 換成長期 token（60 天）
 *   3. /me/accounts → 找出 tigerbowlingsports 的 Page access token
 *   4. 用 Page token 實測讀貼文，列出油圖貼文
 *   5. 加密寫入 GitHub Actions secret FB_ACCESS_TOKEN
 *   6. 立刻觸發一次油圖更新 workflow
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const GRAPH = 'https://graph.facebook.com/v21.0';
const PAGE_ID = '206052282785980';
const PAGE_NAME_HINT = 'Tiger';
const REPO = process.env.GH_REPO || 'mapledesire-boop/whitekuma';
const REDIRECT_URI = process.env.FB_REDIRECT_URI || 'https://mapledesire-boop.github.io/whitekuma/';
const SCOPES = 'pages_read_engagement,pages_show_list';

/* App ID 可以用參數傳，或放在 FB_APP_ID 環境變數／GitHub secret */
const APP_ID = process.argv[2] || process.env.FB_APP_ID || '';
const SECRET_ARG = process.argv[3];
const CODE_ARG = process.argv[4];
if (!APP_ID || SECRET_ARG === undefined) {
  console.error('用法：node scripts/get_fb_page_token.mjs <APP_ID> <APP_SECRET|-> [--url | <CODE_OR_URL>]');
  process.exit(2);
}
let APP_SECRET = SECRET_ARG;
if (SECRET_ARG === '-') {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  APP_SECRET = Buffer.concat(chunks).toString('utf8').trim();
}
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
if (!GH_TOKEN) { console.error('缺少 GITHUB_TOKEN'); process.exit(2); }

const tparam = (t) => encodeURIComponent(t).replace(/%7C/g, '|');

/* ── 模式 1：產生授權網址 ─────────────────────────────── */
if (CODE_ARG === '--url') {
  const url = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${APP_ID}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&scope=${encodeURIComponent(SCOPES)}` +
    `&state=oilsetup_${Date.now().toString(36)}` +
    `&response_type=code`;
  console.log('把下面這行網址貼到瀏覽器，按「繼續」並授權，然後把跳轉後的網址整條複製回來給我：\n');
  console.log(url);
  console.log('\n（跳轉後網址長得像 .../whitekuma/?code=ABC123&state=oilsetup，把整條貼回來即可）');
  process.exit(0);
}

if (!CODE_ARG) {
  console.error('缺少 code。請先用 --url 模式取得授權網址。');
  process.exit(2);
}

/* ── 模式 2：換 token ────────────────────────────────── */
console.log('① 解析授權碼 …');
let code = CODE_ARG.trim();
if (code.includes('code=')) {
  const m = code.match(/[?&]code=([^&]+)/);
  if (!m) { console.error('❌ 網址裡找不到 code= 參數'); process.exit(1); }
  code = decodeURIComponent(m[1]);
} else if (code.includes('error=')) {
  console.error('❌ 授權被拒絕或發生錯誤：' + code);
  process.exit(1);
}

console.log('② 換取 User Token …');
const tokUrl = `https://graph.facebook.com/v21.0/oauth/access_token?client_id=${APP_ID}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  `&client_secret=${encodeURIComponent(APP_SECRET)}` +
  `&code=${encodeURIComponent(code)}`;
let tj = await (await fetch(tokUrl)).json();
if (tj.error) {
  console.error('❌ 換 token 失敗：' + tj.error.message);
  console.error('   常見原因：授權碼已用過／過期、redirect_uri 與 App 設定不一致');
  process.exit(1);
}
const userToken = tj.access_token;
console.log('   ✅ User Token 取得（有效 ' + Math.round((tj.expires_in || 0) / 86400) + ' 天）');

/* ── 3. 換成長期 token ───────────────────────────────── */
console.log('③ 換成長期 User Token（60 天）…');
let longToken = userToken;
try {
  const lt = await (await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${APP_ID}&client_secret=${encodeURIComponent(APP_SECRET)}&fb_exchange_token=${tparam(userToken)}`)).json();
  if (!lt.error && lt.access_token) {
    longToken = lt.access_token;
    console.log('   ✅ 長期 token 取得（有效 ' + Math.round((lt.expires_in || 0) / 86400) + ' 天）');
  } else {
    console.log('   ⚠️  延長失敗（' + (lt.error?.message || '未知') + '），沿用短期 token');
  }
} catch (e) {
  console.log('   ⚠️  延長失敗，沿用短期 token');
}

/* ── 4. 找出粉專的 Page access token ─────────────────── */
console.log('④ 取得粉專 Page access token …');
const acc = await (await fetch(`${GRAPH}/me/accounts?fields=id,name,access_token,link&access_token=${tparam(longToken)}`)).json();
if (acc.error) {
  console.error('❌ /me/accounts 失敗：' + acc.error.message);
  console.error('   → 檢查是否已加入 pages_show_list 權限，以及授權時有沒有勾選粉專');
  process.exit(1);
}
const pages = acc.data || [];
if (!pages.length) {
  console.error('❌ 這個帳號下沒有可管理的粉專');
  console.error('   → 確認你有 tigerbowlingsports 的管理權限，且授權時勾選了粉專');
  process.exit(1);
}
console.log('   可管理的粉專：');
for (const p of pages) console.log('     -', p.id, p.name);

const target = pages.find((p) => p.id === PAGE_ID) ||
               pages.find((p) => (p.name || '').includes(PAGE_NAME_HINT));
if (!target || !target.access_token) {
  console.error('❌ 找不到目標粉專的 access_token（目標：' + PAGE_ID + '）');
  process.exit(1);
}
const pageToken = target.access_token;
console.log('   ✅ 目標粉專：' + target.name);

/* ── 5. 實測讀貼文 ───────────────────────────────────── */
console.log('⑤ 實測讀貼文 …');
const posts = await (await fetch(`${GRAPH}/${PAGE_ID}/posts?fields=id,message,created_time,full_picture,attachments{media,subattachments{media,image}}&limit=25&access_token=${tparam(pageToken)}`)).json();
if (posts.error) {
  console.error('❌ 讀貼文失敗：' + posts.error.message);
  process.exit(1);
}
console.log('   ✅ 讀到 ' + (posts.data || []).length + ' 則貼文');
const OIL_RE = /油圖|上油|油型|oil\s*pattern/i;
const oilPosts = (posts.data || []).filter((p) => OIL_RE.test(p.message || ''));
for (const p of oilPosts.slice(0, 5)) {
  console.log('     🛢 ', (p.created_time || '').slice(0, 10), (p.message || '').split('\n')[0].slice(0, 50));
}
if (!oilPosts.length) console.log('     （這 25 則裡沒有油圖貼文，仍可正常運作）');

/* ── 6. 加密寫入 GitHub Actions secret ───────────────── */
console.log('⑥ 加密寫入 GitHub Actions secret …');
execFileSync('node', ['scripts/set_gh_secret.mjs', 'FB_ACCESS_TOKEN', '-'], {
  input: pageToken, stdio: ['pipe', 'inherit', 'inherit'],
});
console.log('   ✅ FB_ACCESS_TOKEN 已加密寫入');

/* ── 7. 觸發一次油圖更新 ─────────────────────────────── */
console.log('⑦ 觸發油圖更�� workflow …');
try {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/oil-update.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  console.log(r.status === 204 ? '   ✅ 已觸發' : '   ⚠️  HTTP ' + r.status);
} catch (e) {
  console.log('   ⚠️  觸發失敗：' + e.message);
}

console.log('\n✅ 全部完成。網站會在每天 20:00（台北）自動從 Facebook 抓最新油圖。');
console.log('   提醒：使用者 token 60 天到期，到期後重跑一次本腳本即可續期。');
