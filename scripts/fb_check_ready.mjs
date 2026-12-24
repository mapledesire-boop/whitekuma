#!/usr/bin/env node
/**
 * 檢查 Facebook App 是否已具備讀粉專貼文的能力，並產生授權網址。
 *
 * 用法：node scripts/fb_check_ready.mjs [APP_ID] [APP_SECRET]
 * 環境變數備用：FB_APP_ID / FB_APP_SECRET
 */
const APP_ID = process.argv[2] || process.env.FB_APP_ID || '29518900174442486';
const APP_SECRET = process.argv[3] || process.env.FB_APP_SECRET || '';
const PAGE_ID = '206052282785980';
const REDIRECT_URI = process.env.FB_REDIRECT_URI || 'https://mapledesire-boop.github.io/whitekuma/';
const tparam = (t) => encodeURIComponent(t).replace(/%7C/g, '|');

const want = ['pages_read_engagement', 'pages_show_list'];

async function get(url) {
  const r = await fetch(url);
  try { return await r.json(); } catch { return { _raw: await r.text() }; }
}

console.log('App ID：' + APP_ID);

// 1) App Token
let appToken = '';
if (APP_SECRET) {
  const t = await get(`https://graph.facebook.com/v21.0/oauth/access_token?client_id=${APP_ID}&client_secret=${encodeURIComponent(APP_SECRET)}&grant_type=client_credentials`);
  if (t.access_token) { appToken = t.access_token; console.log('✅ App Token 取得'); }
  else console.log('⚠️  App Token 失敗：' + (t.error?.message || 'unknown'));
} else {
  console.log('⚠️  未提供 APP_SECRET（略過權限檢查）');
}

// 2) 權限清單
let perms = [];
if (appToken) {
  const p = await get(`https://graph.facebook.com/v21.0/${APP_ID}/permissions?access_token=${tparam(appToken)}&fields=permission,status`);
  perms = p.data || [];
  console.log('\n=== 目前權限 ===');
  perms.forEach(x => console.log(`  ${x.permission} → ${x.status}`));
  const missing = want.filter(w => !perms.some(x => x.permission === w && x.status === 'live'));
  if (missing.length) {
    console.log('\n❌ 尚未就緒，缺少：' + missing.join(', '));
    console.log('   請到 App 後台「使用案例 → 自訂 → 權限和功能」新增（清單往「上」捲找 pages_* 區）');
    process.exit(1);
  }
  console.log('\n✅ 權限齊備');
} else {
  console.log('\n（無 App Token，略過權限檢查）');
}

// 3) 產生授權網址（帶隨機 state，避免 Facebook 快取舊錯誤頁）
const state = 'oilsetup_' + Date.now().toString(36);
const url = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${APP_ID}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
  `&scope=${encodeURIComponent(want.join(','))}` +
  `&state=${state}` +
  `&response_type=code`;
console.log('\n=== 授權網址（貼到瀏覽器）===\n');
console.log(url);
console.log('\n授權後瀏覽器會跳到 whitekuma 網址，裡面帶 code= 參數 —— 把整條網址複製回來。');
