/**
 * 測試 scripts/whitekuma_calendar.js 與 scripts/whitekuma_horoscope.js 裡的 esc()。
 *
 * 背景：esc() 原本用 String.fromCharCode 拼出 & < > " '，
 * 但 replace 的目標字串寫成 '&lt;' / '<lt;' 這種「把 < 也留進去」的形式，
 * 導致 < 沒有被轉義成 &lt;，原始 HTML 直接進入 innerHTML → XSS。
 * 這支測試確保 esc() 真的會把 < > " ' & 全部轉成 entity。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

function loadEsc(relPath) {
  const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const m = src.match(/function esc\(str\)\s*\{[\s\S]*?\n\}/);
  if (!m) throw new Error(`找不到 esc() 於 ${relPath}`);
  // eslint-disable-next-line no-new-func
  const fn = new Function(`${m[0]}; return esc;`);
  return fn();
}

let pass = 0;
let fail = 0;

function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${extra ? ' → ' + extra : ''}`);
  }
}

const TARGETS = [
  ['scripts/whitekuma_calendar.js', '日曆'],
  ['scripts/whitekuma_horoscope.js', '星座'],
];

for (const [rel, label] of TARGETS) {
  console.log(`\n[${label}] ${rel}`);
  const esc = loadEsc(rel);

  // 核心：< 必須變成 &lt;
  check('esc("<b>") 不含原始 <', !esc('<b>').includes('<'), esc('<b>'));
  check('esc("<b>") 含 &lt;', esc('<b>').includes('&lt;'), esc('<b>'));

  // 其餘字元
  check('esc(">") → &gt;', esc('>') === '&gt;', esc('>'));
  check('esc("\"") → &quot;', esc('"') === '&quot;', esc('"'));
  check("esc(\"'\") → &#39;", esc("'") === '&#39;', esc("'"));
  check('esc("&") → &amp;', esc('&') === '&amp;', esc('&'));

  // 實際攻擊字串：必須沒有任何可執行標籤
  const evil = '<img src=x onerror="alert(1)">';
  const out = esc(evil);
  check('攻擊字串不殘留 <', !out.includes('<'), out);
  check('攻擊字串不殘留 >', !out.includes('>'), out);
  check('攻擊字串不殘留 "', !out.includes('"'), out);

  // & 先轉義，避免二次轉義成 &amp;lt;
  check('esc("&lt;") 不變成 &amp;lt;', esc('&lt;') === '&amp;lt;', esc('&lt;'));

  // null / undefined → 空字串
  check('esc(null) === ""', esc(null) === '', String(esc(null)));
  check('esc(undefined) === ""', esc(undefined) === '', String(esc(undefined)));
  check('esc(0) === "0"', esc(0) === '0', String(esc(0)));

  // 一般文字不受影響
  check('esc("法森 聚餐") 原樣', esc('法森 聚餐') === '法森 聚餐', esc('法森 聚餐'));
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
