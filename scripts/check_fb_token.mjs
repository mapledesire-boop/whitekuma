#!/usr/bin/env node
/**
 * 驗證 Facebook Page access token 能不能讀到台中館的油圖貼文。
 *
 * 用法：
 *   node scripts/check_fb_token.mjs <token>
 *   node scripts/check_fb_token.mjs -            ← 從 stdin 讀
 *
 * 會輸出：
 *   - token 的到期時間（判斷能不能長期使用）
 *   - 對應的 App 與權限（scopes）
 *   - 實際能否讀到 tigerbowlingsports 的貼文、其中有幾則是油圖
 */
import fs from 'node:fs';

const PAGE_ID = '206052282785980';
const GRAPH = 'https://graph.facebook.com/v21.0';

const arg = process.argv[2];
if (!arg) {
  console.error('用法：node scripts/check_fb_token.mjs <token|->');
  process.exit(2);
}
let token = arg;
if (arg === '-') {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  token = Buffer.concat(chunks).toString('utf8').trim();
}
if (!token) { console.error('token 為空'); process.exit(2); }

function show(label, obj) {
  console.log(`\n── ${label} ──`);
  console.log(JSON.stringify(obj, null, 2));
}

/* 1. token 基本資訊 */
/* token 裡的 | 必須保持原樣 */
const tokParam = encodeURIComponent(token).replace(/%7C/g, '|');
const dbg = await fetch(`${GRAPH}/debug_token?input_token=${tokParam}&access_token=${tokParam}`);
const dbgJson = await dbg.json();
if (dbgJson.error) {
  console.error('❌ token 無效：' + dbgJson.error.message);
  process.exit(1);
}
const d = dbgJson.data;
console.log('✅ token 可用');
console.log('  App：' + (d.app_name || '(未知)') + ' (id ' + (d.application_id || '?') + ')');
console.log('  使用者：' + (d.user_id || '?') + ' / ' + (d.user_name || '(頁面 token，無使用者)'));
console.log('  到期：' + (d.expires_at ? new Date(d.expires_at * 1000).toISOString() : '永不過期'));
console.log('  權限：' + (d.scopes || []).join(', '));
console.log('  有效期：' + (d.expires_in ? d.expires_in + ' 秒' : '長期'));

const expiresAt = d.expires_at ? d.expires_at * 1000 : null;
const now = Date.now();
if (expiresAt && expiresAt - now < 24 * 3600 * 1000) {
  console.log('\n⚠️  這個 token 不到 24 小時就會過期 → 每日排程會失效。');
  console.log('    原因通常是 App 還在「調整中」（Development mode）。');
  console.log('    解法：把 App 切到「正式上線」（Live）後重新產生 token。');
}

/* 2. 能不能讀這個粉專 */
const pageRes = await fetch(`${GRAPH}/${PAGE_ID}?fields=id,name,access_token&access_token=${tokParam}`);
const pageJson = await pageRes.json();
console.log('\n── 粉專存取權 ──');
if (pageJson.error) {
  console.log('❌ 無法讀取粉專：' + pageJson.error.message);
  console.log('   → token 可能是「使用者 token」而不是「粉專 token」，');
  console.log('     或缺少 pages_read_engagement / pages_show_list 權限。');
} else {
  console.log(`✅ 可讀粉專：${pageJson.name} (${pageJson.id})`);
}

/* 3. 實際抓貼文 */
const fields = 'id,message,created_time,full_picture,attachments{media,subattachments{media,image}}';
const postsRes = await fetch(`${GRAPH}/${PAGE_ID}/posts?fields=${encodeURIComponent(fields)}&limit=25&access_token=${tokParam}`);
const postsJson = await postsRes.json();
console.log('\n── 貼文 ──');
if (postsJson.error) {
  console.log('❌ 讀貼文失敗：' + postsJson.error.message);
  process.exit(1);
}
const posts = postsJson.data || [];
console.log(`共取得 ${posts.length} 則貼文`);
const oilPosts = posts.filter(p => /油圖|上油|油型/.test(p.message || ''));
console.log(`其中油圖貼文 ${oilPosts.length} 則`);
for (const p of oilPosts.slice(0, 5)) {
  const period = (p.message || '').match(/(\d{1,2}\/\d{1,2}\s*[-–—~至]\s*\d{1,2}\/\d{1,2})\s*油圖/);
  let img = p.full_picture || '';
  for (const a of (p.attachments && p.attachments.data) || []) {
    for (const sub of (a.subattachments && a.subattachments.data) || []) {
      const m = sub.media || {};
      if (m.image && m.image.src) { img = m.image.src; break; }
    }
    if (img) break;
  }
  console.log(`  · ${p.created_time}  ${period ? period[1] : '(無期間)'}`);
  console.log(`    圖：${img.slice(0, 100)}`);
  console.log(`    原圖？ ${/original/.test(img) ? '是' : '否'}`);
}
if (!oilPosts.length) {
  console.log('\n⚠️  讀得到貼文但沒有油圖貼文（最近 25 則）。');
  console.log('   可能油圖貼文比較舊，或權限不足。');
}
