#!/usr/bin/env node
/**
 * 油圖管線回歸測試
 *
 * 檢查重點：
 *  1. workflow 有「每天 20:00（台北時間）」的排程 + 保險時段
 *  2. workflow 帶「既有油圖不刪除」保護（刪除偵測 + 還原）
 *  3. 抓取腳本每次執行都寫 status.json（證明網站自己在跑）
 *  4. 抓取腳本在「找不到油圖」時保留既有油圖（exit 3，非失敗）
 *  5. 抓取腳本寫入 current.webp 時不做縮圖／重編碼（保留原畫質）
 *  6. 前端有讀 status.json 並顯示「上次自動檢查」
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log('  ✓ ' + msg); }
  else { console.error('  ✗ ' + msg); failed++; }
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

console.log('\n【油圖 workflow 排程】');
const wf = read('.github/workflows/oil-update.yml');
ok(/name:\s*每日更新台中館油圖/.test(wf), 'workflow 名稱正確');
ok(wf.includes("- cron: '0 12 * * *'"), '主排程 12:00 UTC = 台北 20:00');
const crons = [...wf.matchAll(/cron:\s*'([^']+)'/g)].map(m => m[1]);
ok(crons.length >= 2, `有保險排程（共 ${crons.length} 個 cron）`);
ok(crons.filter(c => c !== '0 12 * * *').length >= 1, '除主排程外還有其他時段重試');
ok(/workflow_dispatch/.test(wf), '保留手動觸發');

console.log('\n【既有油圖不刪除】');
ok(/diff-filter=D/.test(wf), '有偵測刪除項目');
ok(/git checkout HEAD --/.test(wf), '有還原被刪檔案的動作');
ok(/test -f oil\/taichung\/current\.webp/.test(wf), '檢查 current.webp 必須存在');
ok(/test -f oil\/taichung\/current\.json/.test(wf), '檢查 current.json 必須存在');

console.log('\n【抓取腳本：自我運行狀態】');
const fetch = read('scripts/fetch_oil.mjs');
ok(/function writeStatus\(/.test(fetch), '有 writeStatus()');
ok(/status\.json/.test(fetch), '寫入 status.json');
ok(/lastResult:\s*'updated'/.test(fetch), '成功時記錄 updated');
ok(/lastResult:\s*'unchanged'/.test(fetch), '未變更時記錄 unchanged');
ok(/lastResult:\s*'no-oil-post'/.test(fetch), '找不到油圖時記錄 no-oil-post');
ok(/lastResult:\s*'error'/.test(fetch), '失敗時記錄 error');
ok(/checkedAt/.test(fetch), '記錄 checkedAt（上次檢查時間）');
ok(/process\.exit\(3\)/.test(fetch), '找不到油圖時 exit 3（保留現有油圖，不視為失敗）');

console.log('\n【Facebook 直接來源】');
ok(/FB_ACCESS_TOKEN/.test(fetch), '支援 Graph API Page access token');
ok(/FB_COOKIE/.test(fetch), '支援登入態 cookie 備援');
ok(/fetchFbPostsViaGraph/.test(fetch), '有 Graph API 抓貼文函式');
ok(/fetchFbPostsViaCookie/.test(fetch), '有 cookie 抓貼文函式');
ok(/v21\.0/.test(fetch), '使用 Graph API v21.0');
ok(/fbcdn\.net/.test(fetch), 'Facebook 原圖下載時帶對的 referer');
ok(/sourceKind/.test(fetch), '記錄本次資料來源種類（facebook-graph / facebook-cookie / mirror）');
ok(/未設定 FB_ACCESS_TOKEN/.test(fetch), '沒有憑證時自動退回鏡像站');
const wfEnv = wf;
ok(/FB_ACCESS_TOKEN: \$\{\{ secrets\.FB_ACCESS_TOKEN \}\}/.test(wfEnv), 'workflow 有傳入 FB_ACCESS_TOKEN');
ok(/FB_COOKIE: \$\{\{ secrets\.FB_COOKIE \}\}/.test(wfEnv), 'workflow 有傳入 FB_COOKIE');

console.log('\n【抓取腳本：多來源容錯】');
ok(/MIRROR_URLS/.test(fetch), '有多來源嘗試清單');
ok(/for \(const mirror of MIRROR_URLS\)/.test(fetch), '逐一嘗試各來源');

console.log('\n【原畫質：不快取、不重編碼】');
ok(/function extractFirstFrame/.test(fetch), '有 animated WebP 取第一格');
ok(/function toWebp/.test(fetch), '有 toWebp 轉換');
const toWebpBody = fetch.slice(fetch.indexOf('function toWebp'), fetch.indexOf('function toWebp') + 1200);
ok(/isWebp[\s\S]*?fs\.copyFileSync\(input, output\)/.test(toWebpBody),
  '已是 WebP 就直接複製（不重新壓縮）');
ok(/lossless/.test(toWebpBody), '非 WebP 時用無損轉檔');

console.log('\n【前端：顯示自動更新狀態】');
const html = read('index.html');
ok(/statusUrl:\s*'oil\/taichung\/status\.json'/.test(html), '前端讀 status.json');
ok(/自動更新/.test(html), '管理後台顯示自動更新狀態');
ok(/上次檢查/.test(html), '顯示上次檢查時間');
ok(/油圖期間/.test(html), '顯示目前油圖期間');

console.log('\n【歷史版本保留】');
ok(/history\.json/.test(html) && /oil\/taichung\/history/.test(html), '前端讀歷史版本索引');
ok(/archiveHistoryVersions/.test(fetch), '抓取腳本會補抓歷史版本');
const historyDir = path.join(ROOT, 'oil', 'taichung', 'history');
if (fs.existsSync(historyDir)) {
  const files = fs.readdirSync(historyDir).filter(f => f.endsWith('.webp'));
  ok(files.length >= 5, `本機已有 ${files.length} 個歷史版本保留`);
} else {
  ok(false, '找不到 oil/taichung/history 目錄');
}

console.log(failed ? `\n❌ ${failed} 項失敗` : '\n✅ 全部通過');
process.exit(failed ? 1 : 0);
