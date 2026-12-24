#!/usr/bin/env node
/**
 * 一鍵完成 Facebook → GitHub Actions secret 的設定。
 *
 * 這支腳本做三件事：
 *   1. 用 App ID + App Secret 換出 App Token
 *   2. 驗證能不能讀到台中館的油圖貼文
 *   3. 驗證成功就加密寫進 GitHub Actions secret（FB_ACCESS_TOKEN）
 *      並立刻觸發一次油圖更新 workflow
 *
 * 用法：
 *   node scripts/setup_fb_oil.mjs <APP_ID> <APP_SECRET>
 *
 * 前提：App 必須有 tigerbowlingsports 的管理權限，
 *       且已加入 pages_read_engagement / pages_show_list 權限。
 *
 * 安全性：APP_SECRET 會出現在 argv（shell history / /proc）。
 *           不想留痕可以用 stdin：
 *           read -rs S && node scripts/setup_fb_oil.mjs 29518900174442486 - <<< "$S"
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const GRAPH = 'https://graph.facebook.com/v21.0';
const PAGE_ID = '206052282785980';
const REPO = process.env.GH_REPO || 'mapledesire-boop/whitekuma';

const APP_ID = process.argv[2];
const SECRET_ARG = process.argv[3];
if (!APP_ID || SECRET_ARG === undefined) {
  console.error('用法：node scripts/setup_fb_oil.mjs <APP_ID> <APP_SECRET|->');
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

/* ── 1. 換 App Token ─────────────────────────────────────── */
console.log('① 換取 App Token …');
const tokRes = await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?client_id=${APP_ID}&client_secret=${encodeURIComponent(APP_SECRET)}&grant_type=client_credentials`);
const tokJson = await tokRes.json();
if (tokJson.error) {
  console.error('❌ 換 token 失敗：' + tokJson.error.message);
  console.error('   （檢查 App Secret 是否正確、App 是否有權限）');
  process.exit(1);
}
const token = tokJson.access_token;
console.log('   ✅ App Token 已取得（有效期限 ' + Math.round((tokJson.expires_in || 0) / 86400) + ' 天）');

/* ── 2. 驗證能不能讀粉專 ─────────────────────────────────── */
console.log('② 驗證粉專存取權 …');
const tokParam = encodeURIComponent(token).replace(/%7C/g, '|');
const pageRes = await fetch(`${GRAPH}/${PAGE_ID}?fields=id,name&access_token=${tokParam}`);
const pageJson = await pageRes.json();
if (pageJson.error) {
  console.error('❌ 讀不到粉專：' + pageJson.error.message);
  console.error('   → App 還沒拿到 tigerbowlingsports 的管理權限');
  console.error('   → 或缺少 pages_read_engagement / pages_show_list 權限');
  console.error('   → 或 App 還是「調整中」（Development mode）');
  process.exit(1);
}
console.log('   ✅ 粉專：' + pageJson.name);

const fields = 'id,message,created_time,full_picture,attachments{media,subattachments{media,image}}';
const postsRes = await fetch(`${GRAPH}/${PAGE_ID}/posts?fields=${encodeURIComponent(fields)}&limit=25&access_token=${tokParam}`);
const postsJson = await postsRes.json();
if (postsJson.error) {
  console.error('❌ 讀貼文失敗：' + postsJson.error.message);
  process.exit(1);
}
const posts = postsJson.data || [];
const oilPosts = posts.filter(p => /油圖|上油|油型/.test(p.message || ''));
console.log(`   ✅ 讀到 ${posts.length} 則貼文，其中油圖 ${oilPosts.length} 則`);
for (const p of oilPosts.slice(0, 3)) {
  const period = (p.message || '').match(/(\d{1,2}\/\d{1,2}\s*[-–—~至]\s*\d{1,2}\/\d{1,2})\s*油圖/);
  console.log(`      · ${p.created_time}  ${period ? period[1] : '(無期間)'}`);
}
if (!oilPosts.length) {
  console.error('   ⚠️  最近 25 則貼文裡沒有油圖貼文，可能油圖貼文較舊或權限不足。');
  console.error('      仍可繼續設定，但請確認是否能抓到油圖。');
}

/* ── 3. 寫入 GitHub Actions secret ───────────────────────── */
console.log('③ 寫入 GitHub Actions secret …');
const hdr = { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'whitekuma-secret-setter' };
const pkRes = await fetch(`https://api.github.com/repos/${REPO}/actions/secrets/public-key`, { headers: hdr });
if (!pkRes.ok) { console.error('取 public key 失敗 ' + pkRes.status); process.exit(1); }
const { key_id, key } = await pkRes.json();

let sodium;
try { sodium = require('libsodium-wrappers'); }
catch (_) {
  const tmp = fs.mkdtempSync('/tmp/whk-fbsetup-');
  execFileSync('npm', ['install', '--no-save', '--prefix', tmp, 'libsodium-wrappers'], { stdio: 'ignore' });
  sodium = createRequire(tmp + '/noop.js')('libsodium-wrappers');
}
await sodium.ready;
const pub = sodium.from_base64(key, sodium.base64_variants.ORIGINAL);
const encrypted = sodium.to_base64(sodium.crypto_box_seal(token, pub), sodium.base64_variants.ORIGINAL);

const putRes = await fetch(`https://api.github.com/repos/${REPO}/actions/secrets/FB_ACCESS_TOKEN`, {
  method: 'PUT',
  headers: { ...hdr, 'Content-Type': 'application/json' },
  body: JSON.stringify({ encrypted_value: encrypted, key_id })
});
if (!putRes.ok) { console.error('寫入失敗 ' + putRes.status + ': ' + await putRes.text()); process.exit(1); }
console.log('   ✅ 已設定 secret：FB_ACCESS_TOKEN');

/* ── 4. 立刻觸發一次油圖更新 ─────────────────────────────── */
console.log('④ 觸發油圖更新 workflow …');
const dispRes = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/oil-update.yml/dispatches`, {
  method: 'POST',
  headers: { ...hdr, 'Content-Type': 'application/json' },
  body: JSON.stringify({ ref: 'main' })
});
console.log(dispRes.ok ? '   ✅ 已觸發（去 Actions 頁面看進度）' : '   ⚠️ 觸發失敗 ' + dispRes.status);

console.log('\n完成。之後每天 20:00（台北）會自動從 Facebook 抓最新油圖。');
