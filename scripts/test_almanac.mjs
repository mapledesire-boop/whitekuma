#!/usr/bin/env node
/* 驗證 scripts/compact_almanac.js 與 lunar-javascript v1.7.9 的宜忌沖煞逐日一致。
 * 用法：node scripts/test_almanac.mjs
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LUNAR_PKG = process.env.LUNAR_PKG || '/tmp/lunarjs/package/lunar.js';
const { Solar } = require(LUNAR_PKG);
const almanacMod = require(path.join(ROOT, 'scripts', 'compact_almanac.js'));
const A = almanacMod.whitekumaAlmanac || almanacMod;

/* 參考值是簡體、我們的輸出是繁體 → 比對時先把參考值轉繁體 */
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
const S2T_WORDS = { '青龙': '青龍', '金匮': '金匱', '勾陈': '勾陳', '黄道': '黃道' };
function toTrad(s) {
  let out = '', i = 0;
  const str = String(s == null ? '' : s);
  while (i < str.length) {
    let hit = null;
    for (const len of [3, 2]) {
      if (i + len <= str.length) {
        const w = str.slice(i, i + len);
        if (S2T_WORDS[w]) { hit = S2T_WORDS[w]; break; }
      }
    }
    if (hit) { out += hit; i += hit.length; }
    else { out += S2T[str[i]] || str[i]; i++; }
  }
  return out;
}
const T = arr => arr.map(toTrad).join(',');

const Y0 = 1900, Y1 = 2100;
let checked = 0;
const errors = [];
const mismatchCount = { yi: 0, ji: 0, chong: 0, sha: 0, tianShen: 0, tianShenType: 0, zhiXing: 0, dayGZ: 0, monthGZ: 0 };

function cmp(field, got, want, ctx) {
  checked++;
  if (got !== want) {
    mismatchCount[field]++;
    if (errors.length < 12) errors.push(`${ctx} ${field}: got=${got} want=${want}`);
  }
}

for (let y = Y0; y <= Y1; y++) {
  const daysInYear = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
  for (let m = 1; m <= 12; m++) {
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let d = 1; d <= dim; d++) {
      const l = Solar.fromYmd(y, m, d).getLunar();
      const a = A.almanac(y, m, d);
      if (!a) { errors.push(`${y}-${m}-${d}: almanac returned null`); continue; }
      const ctx = `${y}-${m}-${d}`;

      const refYi = l.getDayYi();
      const refJi = l.getDayJi();
      if (a.yi.join(',') !== T(refYi)) cmp('yi', a.yi.join(','), T(refYi), ctx);
      if (a.ji.join(',') !== T(refJi)) cmp('ji', a.ji.join(','), T(refJi), ctx);

      const refChong = l.getDayChongDesc();
      cmp('chong', a.chong, toTrad(refChong), ctx);

      const refSha = l.getDaySha();
      cmp('sha', a.sha, toTrad(refSha), ctx);

      const refTs = l.getDayTianShen();
      cmp('tianShen', a.tianShen, toTrad(refTs), ctx);
      const refType = l.getDayTianShenType();
      cmp('tianShenType', a.tianShenType, toTrad(refType), ctx);
      const refLuck = l.getDayTianShenLuck();
      cmp('tianShenLuck', a.tianShenLuck, toTrad(refLuck), ctx);

      const refZx = l.getZhiXing();
      cmp('zhiXing', a.zhiXing, toTrad(refZx), ctx);

      cmp('dayGZ', a.dayGZ, l.getDayInGanZhi(), ctx);
      cmp('monthGZ', a.monthGZ, l.getMonthInGanZhi(), ctx);
    }
  }
}

console.log('逐日比對完成');
console.log('  範圍：', Y0, '–', Y1);
console.log('  比對欄位數：', checked);
for (const [k, v] of Object.entries(mismatchCount)) {
  console.log(`  ${k} 不一致：${v}`);
}
if (errors.length) {
  console.log('  範例：');
  errors.forEach(e => console.log('   ', e));
  process.exit(1);
}
console.log('  結果：全部一致 ✓');
