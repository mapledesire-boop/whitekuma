#!/usr/bin/env node
/**
 * 用 Graph API 一次補齊 App 的所有必要設定。
 *
 * 前置條件（FB 錯誤訊息會這樣寫）：
 *   "(#10) Changing app settings through API calls has been disabled for this app.
 *    Go to your app's advanced settings to enable this."
 *
 * → 應用程式設定 → 進階設定 → 把「Allow API Access to App Settings」設為 Yes
 *
 * 用法：
 *   node scripts/setup_app_settings.mjs <APP_ID> <APP_SECRET>
 */
const GRAPH = 'https://graph.facebook.com/v21.0';
const APP_ID = process.argv[2];
const SECRET_ARG = process.argv[3];
if (!APP_ID || SECRET_ARG === undefined) {
  console.error('用法：node scripts/setup_app_settings.mjs <APP_ID> <APP_SECRET|->');
  process.exit(2);
}
let APP_SECRET = SECRET_ARG;
if (SECRET_ARG === '-') {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  APP_SECRET = Buffer.concat(chunks).toString('utf8').trim();
}

const SITE = 'https://mapledesire-boop.github.io/whitekuma/';
const DOMAIN = 'mapledesire-boop.github.io';

/* 換 App Token */
const tj = await (await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?client_id=${APP_ID}&client_secret=${encodeURIComponent(APP_SECRET)}&grant_type=client_credentials`)).json();
if (tj.error) { console.error('❌ 換 token 失敗：' + tj.error.message); process.exit(1); }
const tok = tj.access_token;
console.log('✅ App Token 取得\n');

async function setField(label, params) {
  const body = new URLSearchParams({ access_token: tok, ...params });
  try {
    const r = await fetch(`${GRAPH}/${APP_ID}`, { method: 'POST', body });
    const j = await r.json();
    if (j.error) {
      console.log(`⚠️  ${label}: ${j.error.message}`);
      return false;
    }
    console.log(`✅ ${label}`);
    return true;
  } catch (e) {
    console.log(`⚠️  ${label}: ${e.message}`);
    return false;
  }
}

console.log('設定中…');
await setField('應用程式網域 (app_domains)', { app_domains: JSON.stringify([DOMAIN]) });
await setField('網站網址 (site_url)', { site_url: SITE });
await setField('隱私權政策網址', { privacy_policy_url: SITE + 'privacy.html' });
await setField('服務條款網址', { terms_of_service_url: SITE + 'terms.html' });
await setField('資料刪除要求網址', { user_data_deletion_url: SITE + 'privacy.html' });

/* 驗證 */
console.log('\n讀回驗證：');
try {
  const r = await fetch(`${GRAPH}/${APP_ID}?fields=id,name,app_domains,site_url,privacy_policy_url,terms_of_service_url&access_token=${encodeURIComponent(tok)}`);
  const j = await r.json();
  if (j.error) console.log('⚠️  驗證讀取失敗：' + j.error.message);
  else {
    for (const k of ['id', 'name', 'app_domains', 'site_url', 'privacy_policy_url', 'terms_of_service_url']) {
      console.log('   ' + k + ' =', JSON.stringify(j[k]));
    }
  }
} catch (e) { console.log('⚠️  ' + e.message); }

/* 權限檢查（用 App Token 試讀，看權限是否已生效） */
console.log('\n權限檢查（App Token 讀貼文）：');
try {
  const r = await fetch(`${GRAPH}/206052282785980/posts?fields=id,message&limit=3&access_token=${encodeURIComponent(tok)}`);
  const j = await r.json();
  if (j.error) {
    console.log('   尚不可讀（預期，需使用者授權後的 Page token）：');
    console.log('   ' + j.error.message.slice(0, 200));
  } else {
    console.log('   ✅ 可讀貼文：' + (j.data || []).length + ' 則');
  }
} catch (e) { console.log('   ' + e.message); }
