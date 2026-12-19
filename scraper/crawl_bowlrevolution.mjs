/* 保齡球規格爬蟲（來源 B）：bowlrevolution.com
 *
 * 純 HTML 表格，欄位：Ball / Brand / Cover / Core / RG / Diff / Mass bias / USBC approved
 * 特色：只有「現行在售」的球（149 顆 / 10 品牌），且有 USBC 核准日期
 *       → 用來判斷「哪些是新的」
 *
 * 用法：node scraper/crawl_bowlrevolution.mjs
 * 輸出：scraper/bowlrevolution_balls.json
 */
import fs from 'node:fs';
import path from 'node:path';

const URL = 'https://bowlrevolution.com/equipment/ball-specs/';
const OUT = path.join(process.cwd(), 'scraper', 'bowlrevolution_balls.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

const html = await get(URL);

/* 找主表格：thead 有 Ball / Brand / Cover / Core / RG / Diff */
const tableMatch = html.match(/<table[^>]*>([\s\S]*?)<\/table>/);
if (!tableMatch) throw new Error('找不到表格');
const table = tableMatch[1];

const rows = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(m => m[1]);
const header = [...rows[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => strip(m[1]));
console.log('欄位:', header.join(' | '));

const balls = [];
for (const r of rows.slice(1)) {
  const cells = [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(m => strip(m[1]));
  if (cells.length < header.length) continue;
  const o = {};
  header.forEach((h, i) => { o[h.toLowerCase().replace(/[.\s]+$/, '')] = cells[i] || ''; });
  if (!o.ball) continue;
  balls.push({
    ball: o.ball,
    brand: o.brand || '',
    cover: o.cover || '',
    core: o.core || '',
    rg: o.rg || '',
    diff: o['diff'] || '',
    massBias: o['mass bias'] || '',
    usbcApproved: o['usbc approved'] || '',
  });
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(balls, null, 2), 'utf8');

const withUsbc = balls.filter(b => b.usbcApproved);
const brands = [...new Set(balls.map(b => b.brand))];
console.log(`\n抓到 ${balls.length} 顆 / ${brands.length} 品牌`);
console.log(`有 USBC 核准日期: ${withUsbc.length} 顆`);
console.log(`→ ${OUT}`);

/* 最近核准的 10 顆 = 最新的球 */
const recent = withUsbc
  .filter(b => /^\d{4}-\d{2}-\d{2}$/.test(b.usbcApproved))
  .sort((a, b) => b.usbcApproved.localeCompare(a.usbcApproved))
  .slice(0, 10);
console.log('\n=== 最近核准（最新的球）===');
recent.forEach(b => console.log(`  ${b.usbcApproved}  ${b.brand} ${b.ball}  RG ${b.rg} Diff ${b.diff}`));
