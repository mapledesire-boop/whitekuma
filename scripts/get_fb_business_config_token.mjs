#!/usr/bin/env node
/**
 * Facebook Login for Business（Business type App 專用）
 *
 * 這是 Business App 讀粉專貼文的官方路線：
 *   Dashboard → Facebook Login for Business → Configurations → 建立 configuration
 *   （選 User access token 或 System-user access token、選粉專資產、選權限）
 *   拿到 Configuration ID 後，用它取代一般 OAuth 的 scope。
 *
 * 用法：
 *   node scripts/get_fb_business_config_token.mjs <APP_ID> <APP_SECRET> <CONFIG_ID> --url
 *   node scripts/get_fb_business_config_token.mjs <APP_ID> <APP_SECRET> <CONFIG_ID> <CODE_OR_URL>
 *
 * 也可以用環境變數：
 *   FB_APP_ID / FB_APP_SECRET / FB_CONFIG_ID
 */
import { execFileSync } from 'node:child_process';

const GRAPH = 'https://graph.facebook.com/v21.0';
const PAGE_ID = '206052282785980';
const PAGE_NAME_HINT = 'Tiger';
const REPO = process.env.GH_REPO || 'mapledesire-boop/whitekuma';
const REDIRECT_URI = process.env.FB_REDIRECT_URI || 'https://mapledesire-boop.github.io/whitekuma/';

const APP_ID = process.argv[2] || process.env.FB_APP_ID || '';
const SECRET_ARG = process.argv[3] || process.env.FB_APP_SECRET || '';
const CONFIG_ID = process.argv[4] || process.env.FB_CONFIG_ID || '';
const CODE_ARG = process.argv[5];

if (!APP_ID || !SECRET_ARG || !CONFIG_ID) {
  console.error('用法：node scripts/get_fb_business_config_token.mjs <APP_ID> <APP_SECRET> <CONFIG_ID> [--url | <CODE_OR_URL>]');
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

if (CODE_ARG === '--url') {
  /* Facebook Login for Business 用 config_id 取代 scope */
  const url = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${APP_ID}` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&config_id=${encodeURIComponent(CONFIG_ID)}` +
    `&state=oilsetup_${Date.now().toString(36)}` +
    `&response_type=code`;
  console.log('把下面這行網址貼到瀏覽器，按「繼續」並授權，然後把跳轉後的網址整條複製回來給我：\n');
  console.log(url);
  process.exit(0);
}
if (!CODE_ARG) { console.error('缺少 code'); process.exit(2); }

let code = CODE_ARG.trim();
if (code.includes('code=')) {
  const m = code.match(/[?&]code=([^&]+)/);
  if (!m) { console.error('❌ 網址裡找不到 code= 參數'); process.exit(1); }
  code = decodeURIComponent(m[1]);
} else if (code.includes('error=')) {
  console.error('❌ 授權失敗：' + code); process.exit(1);
}

console.log('① 換取 token（config_id 流程）…');
const tokUrl = `https://graph.facebook.com/v21.0/oauth/access_token?client_id=${APP_ID}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  `&client_secret=${encodeURIComponent(APP_SECRET)}` +
  `&config_id=${encodeURIComponent(CONFIG_ID)}` +
  `&code=${encodeURIComponent(code)}`;
let tj = await (await fetch(tokUrl)).json();
if (tj.error) {
  console.error('❌ 換 token 失敗：' + tj.error.message);
  console.error('   常見原因：授權碼已用過／過期、config_id 與 App 不符');
  process.exit(1);
}
let token = tj.access_token;
console.log('   ✅ token 取得（有效 ' + Math.round((tj.expires_in || 0) / 86400) + ' 天）');

/* 嘗試延長 */
const lt = await (await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${APP_ID}&client_secret=${encodeURIComponent(APP_SECRET)}&fb_exchange_token=${tparam(token)}`)).json();
if (!lt.error && lt.access_token) {
  token = lt.access_token;
  const days = lt.expires_in ? Math.round(lt.expires_in / 86400) : 0;
  console.log('   ✅ 長期 token' + (days ? `（${days} 天）` : '（永久有效）'));
}

console.log('② 找粉專 Page access token …');
const acc = await (await fetch(`${GRAPH}/me/accounts?fields=id,name,access_token,link&access_token=${tparam(token)}`)).json();
if (acc.error) { console.error('❌ /me/accounts 失敗：' + acc.error.message); process.exit(1); }
const pages = acc.data || [];
if (!pages.length) { console.error('❌ 沒有可管理的粉專'); process.exit(1); }
for (const p of pages) console.log('   -', p.id, p.name);
const target = pages.find((p) => p.id === PAGE_ID) || pages.find((p) => (p.name || '').includes(PAGE_NAME_HINT));
if (!target?.access_token) { console.error('❌ 找不到目標粉專 token'); process.exit(1); }
const pageToken = target.access_token;
console.log('   ✅ 目標：' + target.name);

console.log('③ 實測讀貼文 …');
const posts = await (await fetch(`${GRAPH}/${PAGE_ID}/posts?fields=id,message,created_time,full_picture,attachments{media,subattachments{media,image}}&limit=25&access_token=${tparam(pageToken)}`)).json();
if (posts.error) { console.error('❌ 讀貼文失敗：' + posts.error.message); process.exit(1); }
console.log('   ✅ 讀到 ' + (posts.data || []).length + ' 則貼文');
const OIL_RE = /油圖|上油|油型|oil\s*pattern/i;
for (const p of (posts.data || []).filter((x) => OIL_RE.test(x.message || '')).slice(0, 5)) {
  console.log('     🛢 ', (p.created_time || '').slice(0, 10), (p.message || '').split('\n')[0].slice(0, 50));
}

console.log('④ 加密寫入 GitHub Actions secret …');
execFileSync('node', ['scripts/set_gh_secret.mjs', 'FB_ACCESS_TOKEN', '-'], { input: pageToken, stdio: ['pipe', 'inherit', 'inherit'] });
console.log('   ✅ FB_ACCESS_TOKEN 已寫入');

console.log('⑤ 觸發油圖更新 …');
try {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/oil-update.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json' },
    body: JSON.stringify({ ref: 'main' }),
  });
  console.log(r.status === 204 ? '   ✅ 已觸發' : '   ⚠️  HTTP ' + r.status);
} catch (e) { console.log('   ⚠️  ' + e.message); }
console.log('\n✅ 完成。');
