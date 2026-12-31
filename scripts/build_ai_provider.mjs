/**
 * 產生「瀏覽器版 AI provider 鏈規則」（scripts/ai_provider.js）
 *
 * 為什麼要 build：
 *   這份規則同時被前端（index.html）與 Node 測試（scripts/test_ai_provider.mjs）使用。
 *   兩邊各寫一份一定會漂移（尤其「哪種錯誤該換 provider、哪種不該扣次數」這種規則），
 *   所以規則只寫在 ai_provider_src.mjs，前端用這支產生瀏覽器版。
 *
 * 用法：node scripts/build_ai_provider.mjs
 * 輸出：scripts/ai_provider.js（瀏覽器可直接 import 的 ESM）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const srcPath = path.join(__dirname, 'ai_provider_src.mjs');
const src = fs.readFileSync(srcPath, 'utf8');

const banner = `/* 自動產生，勿手改。來源：node scripts/build_ai_provider.mjs（規則源自 ai_provider_src.mjs） */\n`;
const out = banner + src.replace(/^\/\*![\s\S]*?\*\/\n/, '');

const target = path.join(ROOT, 'scripts/ai_provider.js');
fs.writeFileSync(target, out, 'utf8');
console.log('已產生 scripts/ai_provider.js（' + (Buffer.byteLength(out) / 1024).toFixed(1) + ' KB）');
