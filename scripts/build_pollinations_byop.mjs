/**
 * 產生「瀏覽器版 Pollinations BYOP 規則」（scripts/pollinations_byop.js）
 *
 * 為什麼要 build：
 *   這份規則同時被前端（index.html）與 Node 測試（scripts/test_pollinations_byop.mjs）使用。
 *   前端要的是可直接 import 的瀏覽器 ESM，測試要的是同樣一份邏輯。
 *   兩邊各寫一份一定會漂移（尤其「哪種錯誤不該扣次數」這種規則），
 *   所以規則只寫在 pollinations_byop_src.mjs，前端用這支產生瀏覽器版。
 *
 * 用法：node scripts/build_pollinations_byop.mjs
 * 輸出：scripts/pollinations_byop.js（瀏覽器可直接 import 的 ESM）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const srcPath = path.join(__dirname, 'pollinations_byop_src.mjs');
const src = fs.readFileSync(srcPath, 'utf8');

/* 瀏覽器 ESM 直接沿用 .mjs 原始碼（本身就是合法的 ESM），
   只換掉檔頭註解的第一行標示，避免看起來像沒 build。 */
const banner = `/* 自動產生，勿手改。來源：node scripts/build_pollinations_byop.mjs（規則源自 pollinations_byop_src.mjs） */\n`;
const out = banner + src.replace(/^\/\*![\s\S]*?\*\/\n/, '');

const target = path.join(ROOT, 'scripts/pollinations_byop.js');
fs.writeFileSync(target, out, 'utf8');
console.log('已產生 scripts/pollinations_byop.js（' + (Buffer.byteLength(out) / 1024).toFixed(1) + ' KB）');
