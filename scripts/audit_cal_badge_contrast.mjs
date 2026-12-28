#!/usr/bin/env node
/**
 * 稽核「活動日曆」狀態 badge 在所有主題下的對比度。
 *
 * 狀態：可報名(綠) / 已報名(藍) / 待開始(橘) / 已結束(灰) / 標記(紫)
 *
 * 背景：
 *  - 日曆原本只有「可報名」= 綠。新增「已報名」時不能直接沿用 --poke-blue，
 *    因為有些主題的 --poke-blue 其實是綠(milktea/matcha)、灰(mono)
 *    或紫(sakura)，會跟別的 badge 撞色、看不出差別。
 *  - 所以用日曆專屬的 token（--cal-joined-bg / --cal-joined-fg 等），
 *    每個主題各自挑一個真正藍、且對比度達標的色。
 *  - 順帶修正既有「已結束」badge 對比度不足的問題（surface-3 + text-faint）。
 *
 * 跑法：node scripts/audit_cal_badge_contrast.mjs
 * 門檻：文字對背景 ≥ 4.5（badge 字很小，視為 body text 級別）
 */
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname;
const src = readFileSync(ROOT + 'index.html', 'utf8');

/* ── 依大括號配對抓區塊（不能用 regex 貪婪，會把空區塊後面的內容吞掉） ── */
function blockBody(startIdx) {
  const open = src.indexOf('{', startIdx);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return null;
}
function parseVars(block) {
  const out = {};
  const re = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m;
  while ((m = re.exec(block))) out[m[1]] = m[2].trim();
  return out;
}

function parseHex(h) {
  h = String(h || '').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(h);
  if (m) h = '#' + m[1].split('').map(c => c + c).join('');
  m = /^#([0-9a-f]{6})$/i.exec(h);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lum(rgb) {
  const c = rgb.map(v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
/* 色相（0-360）與飽和度，用來確認不同 badge 不撞色 */
function hue(rgb) {
  const [r, g, b] = rgb.map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return -1;
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return h;
}
function hueDist(h1, h2) {
  if (h1 < 0 || h2 < 0) return 999;
  const d = Math.abs(h1 - h2);
  return Math.min(d, 360 - d);
}
function sat(rgb) {
  const [r, g, b] = rgb.map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
}

/* ── 收集各主題變數 ─────────────────────────────────────── */
const rootIdx = src.indexOf(':root');
const rootVars = parseVars(blockBody(rootIdx) || '');

const themeBlocks = {};
/* 只認真的選擇器開頭（行首空白 + html[data-theme=...]），
   註解裡的說明文字不算。 */
const reTheme = /^[ \t]*html\[data-theme="([a-z]+)"\][ \t]*\{/gm;
let tm;
while ((tm = reTheme.exec(src))) {
  themeBlocks[tm[1]] = parseVars(blockBody(tm.index + tm[0].length - 1) || '');
}
delete themeBlocks['classic'];   /* classic 是空區塊，沿用 :root */

function varsFor(theme) {
  return theme ? { ...rootVars, ...(themeBlocks[theme] || {}) } : { ...rootVars };
}

/* ── badge 的 token 組合 ─────────────────────────────────── */
const BADGES = [
  { key: '可報名', bg: 'ok-bg', fg: 'ok-text' },
  { key: '已報名', bg: 'cal-joined-bg', fg: 'cal-joined-fg' },
  { key: '待開始', bg: 'warn-bg', fg: 'warn-text' },
  { key: '已結束', bg: 'cal-past-bg', fg: 'cal-past-fg' },
  { key: '標記', bg: 'poke-purple-light', fg: 'poke-purple' }
];

const THRESHOLD = 4.5;
const MIN_HUE_DIST = 25;   /* 相鄰 badge 的色相隔至少這麼多，避免看起來一樣 */

const themeNames = [null, ...Object.keys(themeBlocks)];
let fails = 0;
const rows = [];

console.log('門檻：對比度 ≥ ' + THRESHOLD + '，相鄰 badge 色相距離 ≥ ' + MIN_HUE_DIST + '°\n');

for (const theme of themeNames) {
  const v = varsFor(theme);
  const label = theme || '（classic / :root）';
  console.log('── ' + label + ' ──');

  const parsed = [];
  for (const b of BADGES) {
    const bg = parseHex(v[b.bg]);
    const fg = parseHex(v[b.fg]);
    if (!bg || !fg) {
      console.log(`  ?? ${b.key}: token 缺失 (${b.bg}=${v[b.bg] || '無'} / ${b.fg}=${v[b.fg] || '無'})`);
      fails++;
      continue;
    }
    const r = ratio(bg, fg);
    const ok = r >= THRESHOLD;
    if (!ok) fails++;
    parsed.push({ key: b.key, r, ok, bg, fg });
    console.log(`  ${ok ? '✅' : '❌'} ${b.key.padEnd(4)} ${r.toFixed(2)}  (bg ${v[b.bg]} / fg ${v[b.fg]})`);
    rows.push({ theme: label, badge: b.key, r, ok });
  }

  /* 撞色檢查：已報名(藍) 不該跟 可報名(綠)/標記(紫) 撞。
     「已結束」是刻意做成低飽和的灰藍（舊 badge 就是灰），
     它的飽和度遠低於已報名，視覺上仍能分辨，所以不比色相。 */
  const joined = parsed.find(p => p.key === '已報名');
  if (joined) {
    for (const other of parsed) {
      if (other.key === '已報名') continue;
      const otherSat = sat(other.fg);
      if (otherSat < 0.25) continue;    /* 低飽和（灰）不參與撞色判定 */
      const d = hueDist(hue(joined.fg), hue(other.fg));
      if (d < MIN_HUE_DIST) {
        console.log(`  ❌ 撞色：已報名 vs ${other.key} 色相差僅 ${d.toFixed(0)}°`);
        fails++;
      }
    }
  }
  console.log('');
}

console.log('── 最低對比度 ──');
rows.sort((a, b) => a.r - b.r);
rows.slice(0, 6).forEach(w => {
  console.log(`  ${w.ok ? '✅' : '❌'} ${w.theme} / ${w.badge}: ${w.r.toFixed(2)}`);
});

console.log(`\n=== ${fails === 0 ? '全部通過' : fails + ' 項未達門檻'} ===`);
process.exit(fails === 0 ? 0 : 1);
