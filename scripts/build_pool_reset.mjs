/**
 * 產生「瀏覽器版場次池重置規則」（scripts/pool_reset.js）
 *
 * 為什麼要 build：
 *   規則要同時在兩個地方跑：
 *     1. 網頁前端（有人開網站時 → 立刻反映並寫回 Firebase）
 *     2. 排程腳本（沒人開網站時 → 到期當天自動歸零）
 *   兩邊各寫一份一定會漂移（尤其「歸零當天就要算當天每日增加」這種細節），
 *   所以規則只寫在 pool_reset_src.mjs，前端用這支產生瀏覽器版 ESM。
 *
 * 用法：node scripts/build_pool_reset.mjs
 * 輸出：scripts/pool_reset.js（瀏覽器可直接 import 的 ESM）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const srcPath = path.join(__dirname, 'pool_reset_src.mjs');
const src = fs.readFileSync(srcPath, 'utf8');

/* 瀏覽器 ESM 直接沿用 .mjs 原始碼（本身就是合法的 ESM），
   只換掉檔頭註解的第一行標示，避免看起來像沒 build。 */
const banner = `/* 自動產生，勿手改。來源：node scripts/build_pool_reset.mjs（規則源自 pool_reset_src.mjs） */\n`;
const out = banner + src.replace(/^\/\*![\s\S]*?\*\/\n/, '');

const target = path.join(ROOT, 'scripts/pool_reset.js');
fs.writeFileSync(target, out, 'utf8');
console.log('已產生 scripts/pool_reset.js（' + (Buffer.byteLength(out) / 1024).toFixed(1) + ' KB）');
