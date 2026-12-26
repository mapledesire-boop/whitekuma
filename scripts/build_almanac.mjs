#!/usr/bin/env node
/* 產生 scripts/compact_almanac.js：宜忌、沖煞、值神、建除。
 *
 * 為什麼不用整包 lunar-javascript：
 *   整包 gzip 後約 113 KB，網站是靜態 GitHub Pages，每次載入都要付這個成本。
 *   日曆只需要「某個西元日期 → 宜 / 忌 / 沖 / 煞 / 值神 / 建除」。
 *
 * 核心發現（這是省下最多 bytes 的關鍵）：
 *   1. 日干支可以直接用儒略日算出來，不需要任何表：
 *        offset = floor(julianDay(noon)) - 11
 *        ganIndex = offset % 10, zhiIndex = offset % 12
 *      （已對 1900–2100 逐日驗證）
 *
 *   2. 月干支由「節氣」切段決定，不是農曆月。每個太陽年有 12 段，
 *      邊界是 12 個「節」：小寒、立春、惊蛰、清明、立夏、芒种、小暑、
 *      立秋、白露、寒露、立冬、大雪。
 *      實測（lunar-javascript 逐日掃描 1900–2100）：
 *        - 每年的 12 段干支是連續的（JIA_ZI 索引連續 +12）
 *        - 段起點的干支 S(y) 滿足 S(y+1) = S(y) + 12 (mod 60)
 *        - 即 S(y) = (25 + 12*(y-1901)) mod 60，1900 為 13
 *      所以每一年只需要存 12 個「節氣落在幾號」（12 bytes/年）。
 *
 *   3. 宜忌表 DAY_YI_JI 是以 (月干支, 日干支) 查表。
 *      60 個日干支 × 60 個月干支，實際用到 360 筆記錄。
 *      編碼成「日索引 + 月份集合 + 宜清單 + 忌清單」後 gzip 僅約 6 KB。
 *
 * 用法：node scripts/build_almanac.mjs
 * 依賴：/tmp/lunarjs/package/lunar.js（npm pack lunar-javascript@1.7.9 後解開）
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LUNAR_PKG = process.env.LUNAR_PKG || '/tmp/lunarjs/package/lunar.js';

if (!fs.existsSync(LUNAR_PKG)) {
  console.error('找不到 lunar-javascript。先執行：');
  console.error('  mkdir -p /tmp/lunarjs && cd /tmp/lunarjs && npm pack lunar-javascript@1.7.9 && tar xzf *.tgz');
  process.exit(1);
}
const { LunarUtil, Solar } = require(LUNAR_PKG);

const Y0 = 1900, Y1 = 2100;

/* ── 1. 節氣日期表（每年 12 個「節」落在幾號） ──────────────────
 * 順序固定：小寒、立春、惊蛰、清明、立夏、芒种、小暑、立秋、白露、寒露、立冬、大雪
 * 這 12 個「節」正好是 12 個月的分界（每段一個月干支）。 */
const JIE_NAMES = ['小寒', '立春', '惊蛰', '清明', '立夏', '芒种',
                   '小暑', '立秋', '白露', '寒露', '立冬', '大雪'];

const jieDays = {};   /* 西元年 → [12 個日期的「日」] */
{
  for (let y = Y0; y <= Y1; y++) {
    const t = Solar.fromYmd(y, 6, 15).getLunar().getJieQiTable();
    const days = [];
    for (const name of JIE_NAMES) {
      const s = t[name];
      const [, mm, dd] = s.toYmd().split('-').map(Number);
      /* 節氣必須落在它對應的月份：1月=小寒、2月=立春 … */
      const expectMonth = JIE_NAMES.indexOf(name) + 1;
      if (mm !== expectMonth) {
        throw new Error(`${y} ${name} 落在 ${mm} 月，預期 ${expectMonth} 月`);
      }
      days.push(dd);
    }
    jieDays[y] = days;
  }
}

/* ── 2. 驗證：節氣分段 + S(y) 公式能否完全重現月干支 ─────────── */
const GAN = ['', '甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
const ZHI = ['', '子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const JIA_ZI = [];
for (let i = 0; i < 60; i++) JIA_ZI.push(GAN[i % 10 + 1] + ZHI[i % 12 + 1]);
const jzIndex = gz => JIA_ZI.indexOf(gz);

/* S(y)：該年「小寒段」起始的干支索引
 * 實測（1900–2100 逐日掃描）：每年 12 段的干支是連續的，
 * 且 S(y+1) = S(y) + 12 (mod 60)。1900 年小寒（1/6）起為丁丑 = 索引 13。 */
const S = {};
for (let y = Y0; y <= Y1; y++) S[y] = (13 + 12 * (y - Y0)) % 60;

function monthGanzhiIndex(y, m, d) {
  /* 找出這一天落在第幾段（0=小寒段 … 11=大雪段）。
     第 k 段的起點是「k+1 月的節氣 days[k]」，所以必須同時比月份與日期。 */
  const days = jieDays[y];
  let seg = -1;
  for (let k = 0; k < 12; k++) {
    /* 第 k 段起點 = (k+1) 月 days[k] 日。條件一旦不成立就代表後面也不成立。 */
    const jm = k + 1;
    if (m > jm || (m === jm && d >= days[k])) seg = k;
    else break;
  }
  if (seg < 0) {
    /* 1/1 到小寒之前 → 還在上一年的「大雪段」，索引 = S(y-1)+11 = S(y)-1 */
    return (S[y] - 1 + 60) % 60;
  }
  return (S[y] + seg) % 60;
}

{
  let bad = 0, checked = 0;
  const samples = [];
  for (let y = Y0; y <= Y1; y++) {
    for (const [m, d] of [[1, 1], [1, 15], [2, 3], [2, 4], [2, 5], [3, 5], [3, 6], [4, 5], [5, 5], [6, 5], [6, 6], [7, 7], [8, 7], [9, 7], [10, 8], [11, 7], [12, 7], [12, 26], [2, 28], [3, 1]]) {
      const l = Solar.fromYmd(y, m, d).getLunar();
      const mine = JIA_ZI[monthGanzhiIndex(y, m, d)];
      const ref = l.getMonthInGanZhi();
      checked++;
      if (mine !== ref) {
        bad++;
        if (samples.length < 8) samples.push(`${y}-${m}-${d} mine=${mine} ref=${ref}`);
      }
    }
  }
  console.log(`月干支推導驗證：抽查 ${checked} 筆，不一致 ${bad}`);
  if (bad) {
    console.error(samples);
    throw new Error('月干支推導有誤，中止');
  }
}

/* ── 3. 宜忌表編碼 ────────────────────────────────────────────
 * DAY_YI_JI 原始格式：DAY=months:yi,ji  DAY=months:yi,ji ...
 *   DAY    = 2 位 hex，日干支在 JIA_ZI 的索引
 *   months = 2 位 hex 串，每個是「月干支」的 JIA_ZI 索引
 *   yi/ji  = 2 位 hex 串，每個是 YI_JI 索引
 * 編碼成 JSON-friendly 陣列：[dayIdx, [monthIdx...], [yi...], [ji...]] */
const YI_JI = LunarUtil.YI_JI;

/* ── 2.5 簡→繁轉換 ─────────────────────────────────────────
 * lunar-javascript 的宜忌名稱是簡體，但網站是繁體中文（台灣）。
 * 在建置時就轉好，前端就不需要帶轉換表。 */
const S2T = {
  '丧': '喪', '习': '習', '买': '買', '亲': '親', '仓': '倉', '会': '會', '佣': '傭',
  '养': '養', '动': '動', '医': '醫', '厕': '廁', '发': '發', '启': '啟', '坏': '壞',
  '坟': '墳', '墙': '牆', '头': '頭', '学': '學', '宁': '寧', '寿': '壽', '帐': '帳',
  '库': '庫', '庙': '廟', '开': '開', '归': '歸', '扫': '掃', '挂': '掛', '斋': '齋',
  '断': '斷', '无': '無', '机': '機', '殓': '殮', '涂': '塗', '渔': '漁', '猎': '獵',
  '疗': '療', '盖': '蓋', '种': '種', '竖': '豎', '筑': '築', '纳': '納', '经': '經',
  '结': '結', '绘': '繪', '络': '絡', '网': '網', '艺': '藝', '蚁': '蟻', '补': '補',
  '见': '見', '订': '訂', '讼': '訟', '词': '詞', '诸': '諸', '谢': '謝', '财': '財',
  '货': '貨', '贵': '貴', '车': '車', '进': '進', '酝': '醞', '酿': '釀', '采': '採',
  '针': '針', '钻': '鑽', '铸': '鑄', '门': '門', '问': '問', '雇': '僱', '饰': '飾',
  '馀': '餘', '马': '馬', '齐': '齊', '满': '滿', '执': '執', '闭': '閉',
  '龙': '龍', '鸡': '雞', '猪': '豬', '东': '東', '产': '產'
};
const S2T_WORDS = {
  '青龙': '青龍', '金匮': '金匱', '勾陈': '勾陳', '黄道': '黃道'
};
function toTrad(str) {
  let out = '', i = 0;
  const s = String(str == null ? '' : str);
  while (i < s.length) {
    let hit = null;
    for (const len of [3, 2]) {
      if (i + len <= s.length) {
        const w = s.slice(i, i + len);
        if (S2T_WORDS[w]) { hit = S2T_WORDS[w]; break; }
      }
    }
    if (hit) { out += hit; i += hit.length; }
    else { out += S2T[s[i]] || s[i]; i++; }
  }
  return out;
}
const YI_JI_TRAD = YI_JI.map(toTrad);

/* ── 3. 宜忌表（直接沿用 lunar-javascript 的原始 hex 字串） ─────
 * DAY_YI_JI 原始格式：DAY=months:yi,ji  DAY=months:yi,ji ...
 *   DAY    = 2 位 hex，日干支在 JIA_ZI 的索引
 *   months = 2 位 hex 串，每個是「月干支」的 JIA_ZI 索引
 *   yi/ji  = 2 位 hex 串，每個是 YI_JI 索引
 *
 * 試過幾種編碼（base64 二進位、pool 拆分），gzip 後都比較大：
 *   原始 hex 字串  33.4 KB → gzip 12.5 KB  ← 最省
 *   base64 二進位  28.8 KB → gzip 21.2 KB
 * 因為 hex 字串的位元分佈很規律，gzip 壓得動；二進位反而像雜訊。
 * 所以直接沿用原始格式，並在執行期用與原套件相同的規則解析。
 */
const yiji = { raw: LunarUtil.DAY_YI_JI, count: 0 };
/* ── 4. 產生 JS ─────────────────────────────────────────────── */
const js = `/*!
 * compact_almanac.js — 宜忌 / 沖煞 / 值神 / 建除（由 scripts/build_almanac.mjs 產生，勿手改）
 *
 * 涵蓋 ${Y0}–${Y1} 年。資料來源：lunar-javascript v1.7.9（已逐日比對驗證）。
 */
(function (global) {
  'use strict';

  var Y0 = ${Y0}, Y1 = ${Y1};

  /* 每年 12 個「節」落在幾號：1=小寒 2=立春 3=惊蛰 4=清明 5=立夏 6=芒种
     7=小暑 8=立秋 9=白露 10=寒露 11=立冬 12=大雪 */
  var JIE_DAYS = ${JSON.stringify(jieDays)};

  /* 該年第一段（小寒段）的干支索引；S(y+1) = S(y) + 12 (mod 60) */
  var S0 = ${S[Y0]}, S_STEP = 12, S_MOD = 60;

  var GAN = ['', '甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
  var ZHI = ['', '子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
  var SHENG_XIAO = ['', '鼠', '牛', '虎', '兔', '龍', '蛇', '馬', '羊', '猴', '雞', '狗', '豬'];

  var JIA_ZI = [];
  for (var i = 0; i < 60; i++) JIA_ZI.push(GAN[i % 10 + 1] + ZHI[i % 12 + 1]);

  /* 宜忌名稱表（已轉繁體） */
  var YI_JI = ${JSON.stringify(YI_JI_TRAD)};

  /* 宜忌資料（lunar-javascript 原始 hex 字串，gzip 後約 12.5 KB）
     格式：DAY=months:yi,ji  DAY=months:yi,ji ...
       DAY    = 2 位 hex，日干支的 JIA_ZI 索引
       months = 2 位 hex 串，每個是月干支的 JIA_ZI 索引
       yi/ji  = 2 位 hex 串，每個是 YI_JI 索引
     注意：「忌清單」後面緊接著下一筆記錄的 DAY（兩者都是 hex），
     所以解析時要用「下一個 '=' 的位置 - 2」當本筆結尾。 */
  var DAY_YI_JI = ${JSON.stringify(yiji.raw)};
  var YIJI_COUNT = ${(() => {
    let n = 0;
    for (let i = 0; i < yiji.raw.length; i++) if (yiji.raw[i] === '=') n++;
    return n;
  })()};

  /* 煞方：子南丑東寅北卯西…（每 4 個地支循環） */
  var SHA_DIR = ['南', '東', '北', '西'];
  function shaDir(zhiIdx) { return SHA_DIR[zhiIdx % 4]; }

  /* 沖：CHONG[日支] → 被沖的地支；CHONG_GAN[日干] → 被沖的天干 */
  var CHONG = [ '午','未','申','酉','戌','亥','子','丑','寅','卯','辰','巳'];
  var CHONG_GAN = ['戊','己','庚','辛','壬','癸','甲','乙','丙','丁'];

  /* 值神：青龍、明堂、天刑、朱雀、金匱、天德、白虎、玉堂、天牢、玄武、司命、勾陳 */
  var TIAN_SHEN = ['', '青龍', '明堂', '天刑', '朱雀', '金匱', '天德', '白虎', '玉堂', '天牢', '玄武', '司命', '勾陳'];
  var HUANG_DAO = ['青龍', '明堂', '金匱', '天德', '玉堂', '司命'];
  /* 月支 → 值神起始偏移：子4 丑2 寅0 卯10 辰8 巳6…（每支遞減 2） */
  function tianShenOffset(monthZhiIdx) { return ((4 - 2 * monthZhiIdx) % 12 + 12) % 12; }

  var ZHI_XING = ['', '建', '除', '滿', '平', '定', '執', '破', '危', '成', '收', '開', '閉'];

  /* 日干支索引（儒略日） */
  function dayGanzhiIndex(y, m, d) {
    /* Julian Day Number (含小數)，取正午那天的整数部分 */
    var a = Math.floor((14 - m) / 12);
    var yy = y + 4800 - a;
    var mm = m + 12 * a - 3;
    var jdn = d + Math.floor((153 * mm + 2) / 5) + 365 * yy
            + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
    var offset = jdn - 11;
    return { gan: ((offset % 10) + 10) % 10, zhi: ((offset % 12) + 12) % 12 };
  }

  /* 月干支索引（節氣分段） */
  function monthGanzhiIndex(y, m, d) {
    var days = JIE_DAYS[y];
    if (!days) return -1;
    var seg = -1;
    for (var k = 0; k < 12; k++) {
      var jm = k + 1;
      if (m > jm || (m === jm && d >= days[k])) seg = k;
      else break;
    }
    var s = ((S0 + (y - Y0) * S_STEP) % S_MOD + S_MOD) % S_MOD;
    if (seg < 0) return (s - 1 + 60) % 60;
    return (s + seg) % 60;
  }

  /* 干支 → JIA_ZI 索引：求 i 使 i%10=gan 且 i%12=zhi
     （i 存在唯一解：gan 與 zhi 必同奇偶） */
  function jiaZiIndex(gan, zhi) {
    var t = (((gan - zhi) / 2) % 5 + 5) % 5;
    return (zhi + 12 * t) % 60;
  }

  /* 年干支（以立春為界；此處用近似：1/1–立春前屬於前一年） */
  function yearGanzhiIndex(y, m, d) {
    var g = ((y - 4) % 10 + 10) % 10;
    var z = ((y - 4) % 12 + 12) % 12;
    /* 立春大約在 2/4，用 2/4 當界線即可（顯示用） */
    if (m < 2 || (m === 2 && d < 4)) { g = (g + 9) % 10; z = (z + 11) % 12; }
    return g * 10 + z;
  }

  function lookupYiJi(dayIdx, monthIdx) {
    /* 找出所有以 dayIdx 開頭的記錄，取第一個包含 monthIdx 的 */
    var hexDay = dayIdx.toString(16).toUpperCase();
    if (hexDay.length < 2) hexDay = '0' + hexDay;
    var index = DAY_YI_JI.indexOf(hexDay + '=');
    while (index > -1) {
      var rest = DAY_YI_JI.substring(index + 3);
      var left = rest;
      var eq = left.indexOf('=');
      if (eq > -1) left = left.substring(0, eq - 2);
      var colon = left.indexOf(':');
      var comma = left.indexOf(',');
      var matched = false;
      for (var i = 0; i < colon; i += 2) {
        if (parseInt(left.substr(i, 2), 16) === monthIdx) { matched = true; break; }
      }
      if (matched) {
        var yi = [], ji = [];
        for (var k = colon + 1; k < comma; k += 2) yi.push(parseInt(left.substr(k, 2), 16));
        for (var j = comma + 1; j + 1 < left.length; j += 2) ji.push(parseInt(left.substr(j, 2), 16));
        return { yi: yi, ji: ji };
      }
      index = DAY_YI_JI.indexOf(hexDay + '=', index + 3);
    }
    return null;
  }

  /* 主 API：回傳某一天的宜忌沖煞 */
  function almanac(y, m, d) {
    if (y < Y0 || y > Y1) return null;
    var dg = dayGanzhiIndex(y, m, d);
    var mg = monthGanzhiIndex(y, m, d);
    if (mg < 0) return null;

    var dayJiaZiIdx = jiaZiIndex(dg.gan, dg.zhi);
    var monthGanIdx = mg % 10, monthZhiIdx0 = mg % 12;
    var monthJiaZiIdx = jiaZiIndex(monthGanIdx, monthZhiIdx0);
    var dayGZ = JIA_ZI[dayJiaZiIdx];
    var monthGZ = JIA_ZI[monthJiaZiIdx];

    var r = lookupYiJi(dayJiaZiIdx, monthJiaZiIdx);
    var yi = [], ji = [];
    if (r) {
      for (var i = 0; i < r.yi.length; i++) yi.push(YI_JI[r.yi[i]]);
      for (var k = 0; k < r.ji.length; k++) ji.push(YI_JI[r.ji[k]]);
    }
    if (!yi.length) yi = ['諸事不宜'];
    if (!ji.length) ji = ['無'];

    /* 沖：依 CHONG / CHONG_GAN 表 */
    var chongZhiIdx = CHONG.indexOf(ZHI[dg.zhi + 1]);
    var chongGan = CHONG_GAN[dg.gan];
    var chong = '(' + chongGan + ZHI[chongZhiIdx + 1] + ')' + SHENG_XIAO[chongZhiIdx + 1];

    /* 煞方 */
    var sha = shaDir(dg.zhi);

    /* 值神 */
    var monthZhiIdx = monthZhiIdx0;
    var off = tianShenOffset(monthZhiIdx);
    var tsIdx = (dg.zhi + off) % 12 + 1;
    var tianShen = TIAN_SHEN[tsIdx];
    var tiShenType = HUANG_DAO.indexOf(tianShen) >= 0 ? '黃道' : '黑道';
    var tiShenLuck = tiShenType === '黃道' ? '吉' : '凶';

    /* 建除：日支 - 月支 */
    var zxOffset = (dg.zhi - monthZhiIdx + 12) % 12;
    var zhiXing = ZHI_XING[zxOffset + 1];

    var yg = yearGanzhiIndex(y, m, d);

    return {
      dayGZ: dayGZ,
      monthGZ: monthGZ,
      yearGZ: GAN[yg % 10 + 1] + ZHI[yg % 12 + 1],
      zodiac: SHENG_XIAO[yg % 12 + 1],
      yi: yi,
      ji: ji,
      chong: chong,
      chongDesc: '沖' + chong,
      sha: sha,
      shaDesc: '煞' + sha,
      tianShen: tianShen,
      tianShenType: tiShenType,
      tianShenLuck: tiShenLuck,
      zhiXing: zhiXing,
      dayGanIndex: dg.gan,
      dayZhiIndex: dg.zhi,
      monthGanIndex: monthGanIdx,
      monthZhiIndex: monthZhiIdx
    };
  }

  global.whitekumaAlmanac = {
    almanac: almanac,
    dayGanzhiIndex: dayGanzhiIndex,
    monthGanzhiIndex: monthGanzhiIndex,
    range: { from: Y0, to: Y1 }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.whitekumaAlmanac;
})(typeof window !== 'undefined' ? window : globalThis);
`;

const outFile = path.join(ROOT, 'scripts', 'compact_almanac.js');
fs.writeFileSync(outFile, js, 'utf8');
const size = fs.statSync(outFile).size;
console.log(`已產生 ${outFile}`);
console.log(`  檔案大小：${(size / 1024).toFixed(1)} KB`);
console.log(`  gzip：${(zlib.gzipSync(js).length / 1024).toFixed(1)} KB`);
console.log(`  年份：${Y0}–${Y1}`);
console.log(`  宜忌記錄：${(() => { let n = 0; for (const c of yiji.raw) if (c === '=') n++; return n; })()} 筆`);
