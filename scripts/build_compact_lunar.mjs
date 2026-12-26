#!/usr/bin/env node
/* 產生 scripts/compact_lunar.js：西元↔農曆換算（只含日曆顯示所需）。
 *
 * 為什麼不用整包 lunar-javascript：
 *   整包 gzip 後約 113 KB。網站是靜態 GitHub Pages，每次載入都要付這個成本，
 *   而日曆只需要「西元日期 → 農曆年月日／生肖／年干支」，
 *   不需要宜忌、方位、胎神那些。
 *
 * 做法（比一般做法單純很多）：
 *   用 lunar-javascript 當標準答案，窮舉每年，抽出兩樣東西：
 *     1. 每個農曆年的「正月初一」對應哪個西元日期（一年一個日期）
 *     2. 該農曆年 12 個月各是大月(30)還是小月(29)、閏月是哪個月
 *   換算時就是純算術：以正月初一為原點，算相差幾天，
 *   再拿天數去一個一個月份扣下去 → 得到農曆月日。
 *   不需要任何搜尋或猜測。
 *
 * 用法：node scripts/build_compact_lunar.mjs
 * 依賴：/tmp/lunarjs/package/lunar.js（npm pack lunar-javascript@1.7.9 後解開）
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LUNAR_PKG = process.env.LUNAR_PKG || '/tmp/lunarjs/package/lunar.js';

if (!fs.existsSync(LUNAR_PKG)) {
  console.error('找不到 lunar-javascript。先執行：');
  console.error('  mkdir -p /tmp/lunarjs && cd /tmp/lunarjs && npm pack lunar-javascript@1.7.9 && tar xzf *.tgz');
  process.exit(1);
}
const { Solar } = require(LUNAR_PKG);

const Y0 = 1900, Y1 = 2100;

/* ── 1. 找出每個農曆年的正月初一 ───────────────────────────── */
const newYear = {};   /* 農曆年 → 'YYYY-MM-DD' */
const months = {};    /* 農曆年 → [{days, leapDays, leap}] × 12
   注意：閏月與它對應的正常月是同一個索引（例如閏十一月與十一月都落在索引 10），
   所以兩者的天數必須分開記，否則會互相覆蓋造成整體錯位一天。 */

/* 逐日掃過整個範圍。
   掃描範圍要比「農曆年範圍」多出前後：
     - 農曆 1900 年的正月初一在 1900-01-31，所以西元掃描要從 1900-01-01 開始
     - 農曆 2100 年的臘月會落到西元 2101 年，所以西元掃描要到 2101-02-28
   否則邊界的農曆年會缺資料、月份長度也會被截斷（少了幾天會讓日數整個錯位）。 */
{
  const dt = new Date(Y0, 0, 1);
  const end = new Date(Y1 + 1, 1, 28);
  while (dt < end) {
    const l = Solar.fromDate(dt).getLunar();
    const ly = l.getYear();
    const lm = l.getMonth();
    const ld = l.getDay();

    if (!months[ly]) months[ly] = new Array(12).fill(null).map(() => ({ days: 0, leapDays: 0, leap: 0 }));
    const mi = Math.abs(lm) - 1;
    if (mi >= 0 && mi <= 11) {
      if (lm < 0) {
        months[ly][mi].leap = 1;
        if (ld > months[ly][mi].leapDays) months[ly][mi].leapDays = ld;
      } else {
        if (ld > months[ly][mi].days) months[ly][mi].days = ld;
      }
    }
    if (lm === 1 && ld === 1) {
      newYear[ly] = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    }
    dt.setDate(dt.getDate() + 1);
  }
}

/* ── 2. 驗算：每個農曆年的天數總和應為 353–356，且 12 個月都有資料 ── */
let problems = 0;
for (let ly = Y0; ly <= Y1; ly++) {
  const ms = months[ly];
  if (!ms || !newYear[ly]) { console.warn(`農曆 ${ly} 缺資料`); problems++; continue; }
  const sum = ms.reduce((s, m) => s + m.days, 0);
  if (sum < 353 || sum > 356) { console.warn(`農曆 ${ly} 天數合計 ${sum}`); problems++; }
  if (ms.some(m => m.days < 29 || m.days > 30)) { console.warn(`農曆 ${ly} 月大小異常`); problems++; }
}

/* ── 3. 打包 ─────────────────────────────────────────────────
   每年一筆：
     'YYYYMMDD'  該農曆年正月初一的西元日期
     每個月 4 碼：正常月日數(2) + 閏月日數(2，無閏月則 00)
     最後 2 碼：閏月月份（00 = 無）
   例（無閏月）：'20260217' + '30002930302930002930302930002930' + '00' */
const yearsOut = {};
for (let ly = Y0; ly <= Y1; ly++) {
  if (!months[ly] || !newYear[ly]) continue;
  const ms = months[ly];
  const leapIdx = ms.findIndex(m => m.leap);
  const mstr = ms.map(m =>
    String(m.days).padStart(2, '0') + String(m.leap ? m.leapDays : 0).padStart(2, '0')
  ).join('');
  yearsOut[ly] = newYear[ly].replace(/-/g, '') + mstr + (leapIdx >= 0 ? String(leapIdx + 1).padStart(2, '0') : '00');
}

const payload = { y0: Y0, y1: Y1, years: yearsOut };

const js = `/*!
 * compact_lunar.js — 西元↔農曆換算（僅日曆顯示所需）
 * 由 lunar-javascript v1.7.9 的輸出壓縮而成，範圍 ${Y0}–${Y1}。
 * 每年一筆：'YYYYMMDD'（該農曆年正月初一）+ 12 個 2 碼月份天數 + 2 碼閏月月份（00 = 無）。
 * API：
 *   solarToLunar(date) → { year, month, day, isLeap, monthName, dayName, dayShort,
 *                          yearName, zodiac, ganzhi, text } | null
 *   lunarToSolar(year, month, day, isLeap) → Date | null
 *   lunarFestival(month, day, isLeap) → 節日名或空字串
 */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) define(factory);
  else if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else { var o = factory(); for (var i in o) root[i] = o[i]; }
})(this, function () {
  var DATA = ${JSON.stringify(payload)};
  var SHENG_XIAO = ['鼠','牛','虎','兔','龍','蛇','馬','羊','猴','雞','狗','豬'];
  var TIANGAN = '甲乙丙丁戊己庚辛壬癸';
  var DIZHI = '子丑寅卯辰巳午未申酉戌亥';
  var CN_NUM = '〇一二三四五六七八九';
  var CN_MONTH = '正二三四五六七八九十冬腊';
  var DAY_MS = 86400000;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function fromYmd(s) {
    return new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  }

  function cnDayName(d) {
    if (d === 10) return '初十';
    if (d === 20) return '二十';
    if (d === 30) return '三十';
    if (d < 10) return '初' + '一二三四五六七八九'[d - 1];
    if (d < 20) return '十' + '一二三四五六七八九'[d - 11];
    if (d < 30) return '廿' + '一二三四五六七八九'[d - 21];
    return '三十';
  }
  function cnDayShort(d) {
    if (d === 10) return '初十';
    if (d === 20) return '二十';
    if (d === 30) return '三十';
    if (d < 10) return '初' + '一二三四五六七八九'[d - 1];
    if (d < 20) return '十' + '一二三四五六七八九'[d - 11];
    if (d < 30) return '廿' + '一二三四五六七八九'[d - 21];
    return '三十';
  }
  function cnYearName(y) {
    var s = '';
    for (var i = 0; i < String(y).length; i++) s += CN_NUM[Number(String(y)[i])];
    return s;
  }
  function ganZhiYear(lunarYear) {
    var i = ((lunarYear - 4) % 60 + 60) % 60;
    return TIANGAN[i % 10] + DIZHI[i % 12];
  }

  /* 展開某農曆年 */
  function expandYear(ly) {
    var s = DATA.years[ly];
    if (!s) return null;
    var newYearDate = fromYmd(s.slice(0, 8));
    var months = [];
    for (var i = 0; i < 12; i++) {
      var o = 8 + i * 4;
      months.push({
        days: parseInt(s.substr(o, 2), 10),
        leapDays: parseInt(s.substr(o + 2, 2), 10)
      });
    }
    var leapMonth = parseInt(s.substr(56, 2), 10);
    return { newYearDate: newYearDate, months: months, leapMonth: leapMonth };
  }

  /* 農曆年起點的西元日期（快取） */
  var START_CACHE = {};
  function startOf(ly) {
    if (START_CACHE[ly] !== undefined) return START_CACHE[ly];
    var info = expandYear(ly);
    var v = info ? info.newYearDate : null;
    START_CACHE[ly] = v;
    return v;
  }

  /* 天數差 → 農曆月日 */
  function offsetToLunar(ly, diff, info) {
    var rem = diff;
    for (var mi = 0; mi < 12; mi++) {
      var m = info.months[mi];
      var lm = mi + 1;
      if (rem < m.days) return { month: lm, day: rem + 1, leap: false };
      rem -= m.days;
      if (info.leapMonth === lm) {
        if (rem < m.leapDays) return { month: lm, day: rem + 1, leap: true };
        rem -= m.leapDays;
      }
    }
    return null;
  }

  function build(ly, month, day, leap, date) {
    return {
      year: ly,
      month: month,
      day: day,
      isLeap: !!leap,
      monthName: (leap ? '閏' : '') + CN_MONTH[month - 1] + '月',
      dayName: cnDayName(day),
      dayShort: cnDayShort(day),
      yearName: cnYearName(ly),
      zodiac: SHENG_XIAO[((ly - 4) % 12 + 12) % 12],
      ganzhi: ganZhiYear(ly),
      text: cnYearName(ly) + '年' + (leap ? '閏' : '') + CN_MONTH[month - 1] + '月' + cnDayShort(day),
      solarText: ymd(date)
    };
  }

  /* 西元 → 農曆 */
  function solarToLunar(date) {
    var day0 = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var t0 = day0.getTime();
    /* 農曆年在 1/21~2/20 之間換年 → 候選農曆年是西元年或西元年-1 */
    var cands = [date.getFullYear(), date.getFullYear() - 1, date.getFullYear() + 1];
    for (var i = 0; i < cands.length; i++) {
      var ly = cands[i];
      var info = expandYear(ly);
      if (!info) continue;
      var start = info.newYearDate.getTime();
      var diff = Math.round((t0 - start) / DAY_MS);
      if (diff < 0 || diff > 385) continue;
      var r = offsetToLunar(ly, diff, info);
      if (r) return build(ly, r.month, r.day, r.leap, day0);
    }
    return null;
  }

  /* 農曆 → 西元 */
  /* 農曆年的月份順序是：1,2,…,L, 閏L, L+1,…,12
     （閏月排在它對應的正常月「之後」）
     所以：
       - 目標是一般月 M：offset = 月1..M-1 的天數 + 期間經過的閏月天數
       - 目標是閏月 L：offset = 月1..L 的天數（含正常月 L）+ (日-1) */
  function lunarToSolar(lYear, lMonth, lDay, isLeap) {
    var info = expandYear(lYear);
    if (!info) return null;
    var offset = 0;
    for (var mi = 0; mi < lMonth - 1; mi++) {
      offset += info.months[mi].days;
      /* 若閏月落在這個月之後，它排在這個正常月與下一個正常月之間。 */
      if (info.leapMonth === mi + 1) offset += info.months[mi].leapDays;
    }
    if (isLeap) {
      if (info.leapMonth !== lMonth) return null;
      /* 閏月排在正常月 L 之後 → 先跳過正常月 L 的天數，再算閏月內的第幾天 */
      offset += info.months[lMonth - 1].days;
    }
    offset += (lDay - 1);
    return new Date(info.newYearDate.getTime() + offset * DAY_MS);
  }

  var LUNAR_FESTIVALS = {
    '1-1': '春節', '1-15': '元宵節', '2-2': '龍抬頭', '5-5': '端午節',
    '7-7': '七夕', '7-15': '中元節', '8-15': '中秋節', '9-9': '重陽節', '12-8': '臘八節'
  };
  function lunarFestival(month, day, isLeap) {
    if (isLeap) return '';
    return LUNAR_FESTIVALS[month + '-' + day] || '';
  }

  return {
    solarToLunar: solarToLunar,
    lunarToSolar: lunarToSolar,
    lunarFestival: lunarFestival,
    cnDayName: cnDayName,
    cnDayShort: cnDayShort,
    ganZhiYear: ganZhiYear,
    zodiacOf: function (ly) { return SHENG_XIAO[((ly - 4) % 12 + 12) % 12]; },
    range: { from: DATA.y0, to: DATA.y1 },
    _data: DATA
  };
});
`;

const outFile = path.join(ROOT, 'scripts', 'compact_lunar.js');
fs.writeFileSync(outFile, js, 'utf8');
const size = fs.statSync(outFile).size;
console.log(`已產生 ${outFile}`);
console.log(`  檔案大小：${(size / 1024).toFixed(1)} KB（原始 lunar-javascript gzip 約 110 KB）`);
console.log(`  農曆年數：${Object.keys(yearsOut).length}`);
console.log(`  合理性檢查異常數：${problems}`);
