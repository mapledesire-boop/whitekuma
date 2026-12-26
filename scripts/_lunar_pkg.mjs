/*!
 * _lunar_pkg.mjs — 找到 lunar-javascript v1.7.9 的位置
 *
 * 為什麼需要這個：
 *   原本測試直接寫死 /tmp/lunarjs/package/lunar.js，
 *   那只是某台機器上 npm pack 解開的暫存目錄。
 *   換台機器（或 CI）跑就會直接炸：
 *     Error: Cannot find module '/tmp/lunarjs/package/lunar.js'
 *   這是「環境假設」造成的失敗，不是產品有問題 → 容易誤判。
 *
 * 解法：依序嘗試
 *   1. 環境變數 LUNAR_PKG
 *   2. /tmp/lunarjs/package/lunar.js（沿用舊路徑）
 *   3. node_modules/lunar-javascript/lunar.js（npm i 之後）
 *   4. 沒有 → 動 npm pack 解到暫存目錄再用
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const VERSION = '1.7.9';

function tryLoad(p) {
  try {
    if (!p || !fs.existsSync(p)) return null;
    return require(p);
  } catch (e) {
    return null;
  }
}

/* 用 npm pack 抓一份下來（只在需要時做一次） */
function fetchLunarJs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunarjs-'));
  try {
    execFileSync('npm', ['pack', 'lunar-javascript@' + VERSION], {
      cwd: dir, stdio: 'pipe', encoding: 'utf8'
    });
    const tgz = fs.readdirSync(dir).find(f => f.endsWith('.tgz'));
    if (!tgz) return null;
    execFileSync('tar', ['xzf', tgz], { cwd: dir, stdio: 'pipe' });
    const p = path.join(dir, 'package', 'lunar.js');
    return fs.existsSync(p) ? p : null;
  } catch (e) {
    console.error('[lunar] 抓 lunar-javascript 失敗：', (e && e.message) || e);
    return null;
  }
}

let cached = null;

/* 回傳 { Solar, ... }，找不到就丟出可讀的錯誤 */
export function loadLunar() {
  if (cached) return cached;

  const candidates = [
    process.env.LUNAR_PKG,
    '/tmp/lunarjs/package/lunar.js',
    path.join(ROOT, 'node_modules', 'lunar-javascript', 'lunar.js')
  ].filter(Boolean);

  for (const p of candidates) {
    const m = tryLoad(p);
    if (m && m.Solar) { cached = m; return cached; }
  }

  const fetched = fetchLunarJs();
  if (fetched) {
    const m = tryLoad(fetched);
    if (m && m.Solar) { cached = m; return cached; }
  }

  throw new Error(
    '找不到 lunar-javascript v' + VERSION + '。\n' +
    '  解法一：npm i lunar-javascript@' + VERSION + '\n' +
    '  解法二：export LUNAR_PKG=/path/to/lunar.js'
  );
}

export { ROOT, VERSION };
