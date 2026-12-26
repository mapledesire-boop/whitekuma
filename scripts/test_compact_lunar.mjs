#!/usr/bin/env node
/* 驗證 scripts/compact_lunar.js 與 lunar-javascript 完全一致。
 * 逐日比對 1901–2099（避免邊界年），檢查：農曆年、月、日、閏月旗標。
 * 也驗證反查（農曆 → 西元）一致。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LUNAR_PKG = process.env.LUNAR_PKG || '/tmp/lunarjs/package/lunar.js';
const { Solar } = require(LUNAR_PKG);
const compact = require(path.join(ROOT, 'scripts', 'compact_lunar.js'));

let pass = 0, fail = 0;
const failSamples = [];

const dt = new Date(1901, 0, 1);
const end = new Date(2099, 11, 31);
let days = 0;
while (dt <= end) {
  const ref = Solar.fromDate(dt).getLunar();
  const got = compact.solarToLunar(dt);
  days++;
  /* 參考庫用負數月號表示閏月；我們的輸出把「月號」與「是否閏月」分開，
     所以比對時要把參考的負號換算成 isLeap 旗標。 */
  const refMonth = Math.abs(ref.getMonth());
  const refLeap = ref.getMonth() < 0;
  if (!got) {
    fail++;
    if (failSamples.length < 10) failSamples.push(`${dt.toDateString()} → null`);
  } else if (got.year !== ref.getYear() || got.month !== refMonth ||
             got.day !== ref.getDay() || got.isLeap !== refLeap) {
    fail++;
    if (failSamples.length < 10) {
      failSamples.push(
        `${dt.toDateString()} 期望 ${ref.getYear()}/${ref.getMonth()}/${ref.getDay()} ` +
        `得到 ${got.year}/${got.month}${got.isLeap ? '(閏)' : ''}/${got.day}`
      );
    }
  } else {
    pass++;
    /* 反查：農曆 → 西元 也要對 */
    const back = compact.lunarToSolar(ref.getYear(), refMonth, ref.getDay(), refLeap);
    if (!back || back.getFullYear() !== dt.getFullYear() ||
        back.getMonth() !== dt.getMonth() || back.getDate() !== dt.getDate()) {
      fail++;
      if (failSamples.length < 10) {
        failSamples.push(`反查失敗 ${dt.toDateString()} → ${back ? back.toDateString() : 'null'}`);
      }
    }
  }
  dt.setDate(dt.getDate() + 1);
}

console.log(`逐日比對：${days} 天`);
console.log(`  一致：${pass}`);
console.log(`  不一致：${fail}`);
if (failSamples.length) {
  console.log('  範例：');
  failSamples.forEach(s => console.log('    ' + s));
}

/* 邊界抽查 */
console.log('\n邊界抽查：');
for (const s of ['1900-01-31', '2024-02-10', '2025-01-29', '2026-02-17', '2026-12-26', '2099-12-31']) {
  const [y, m, d] = s.split('-').map(Number);
  const ref = Solar.fromDate(new Date(y, m - 1, d)).getLunar();
  const got = compact.solarToLunar(new Date(y, m - 1, d));
  const ok = got && got.year === ref.getYear() && got.month === Math.abs(ref.getMonth()) &&
            got.day === ref.getDay() && got.isLeap === (ref.getMonth() < 0);
  console.log(`  ${s} → ${got ? got.text : 'null'}${got && got.isLeap ? '（閏月）' : ''} ${ok ? '✅' : '❌ (參考 ' + ref.getYear() + '/' + ref.getMonth() + '/' + ref.getDay() + ')'}`);
}

console.log(fail === 0 ? '\n=== 全部一致 ✅ ===' : '\n=== 有不一致 ❌ ===');
process.exit(fail === 0 ? 0 : 1);
