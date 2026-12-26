/* 星座屋（xzw.com）頁面解析器（共用）
 *
 * 為什麼抽成獨立模組：
 *   兩支抓取腳本都要用同一套解析規則——
 *     fetch_horoscope.mjs      抓「今日／明日／本週／本月」四種期間
 *     fetch_horoscope_daily.mjs 抓「指定日期」（/fortune/<星座>/YYYYMMDD.html）
 *   規則若各寫一份，簡繁轉換、星等換算、欄位名稱很快就會漂移。
 *
 * 星等換算：
 *   來源頁用 <em style="width:64px"></em> 表示星條寬度，一顆星 = 16px。
 *   頁面上另有「星X座X屋」那種文字，但來源站會塞入隨機字母混淆，不可用。
 *
 * 簡→繁：用 opencc-js（cn → twp）在抓取階段轉好。
 *   簡繁的一對多是「片語」決定的（關系→關係、干燥→乾燥），
 *   自己切 n-gram 會誤判（把「爆發式」變成「爆髮式」）。
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let toTrad = (s) => s;
try {
  const opencc = require('opencc-js');
  const conv = opencc.Converter({ from: 'cn', to: 'twp' });
  toTrad = (s) => conv(String(s == null ? '' : s));
} catch (e) {
  console.error('⚠ 找不到 opencc-js，輸出的文字會維持簡體。請執行 npm install');
}

export function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '');
}

export function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

const SECTION_MAP = [
  ['overall', 'p1'], ['love', 'p2'], ['career', 'p3'], ['wealth', 'p4'], ['health', 'p5']
];
const SECTION_LABEL = {
  overall: '综合运势', love: '爱情运势', career: '事业学业',
  wealth: '财富运势', health: '健康运势'
};

/* 取出 <p><strong class="pN">標題</strong><span>內容<small>…</small></span></p> */
export function parseSections(html) {
  const out = {};
  const re = /<strong class="(p\d)">([^<]*)<\/strong>\s*<span>([\s\S]*?)<\/span>\s*<\/p>/g;
  let m;
  while ((m = re.exec(html))) {
    const key = m[1];
    let body = m[3];
    const sm = body.match(/<small>([^<]*)<\/small>/);
    if (sm) body = body.replace(sm[0], '');
    out[key] = { text: decodeEntities(stripTags(body)).replace(/\s+/g, ' ').trim() };
  }
  return out;
}

/* 取出 dl > ul > li 的各項指標
 * 注意：頁面上有多個 <dl>（導覽列的也是），要挑「含運勢指標」的那一個。 */
export function parseMetrics(html) {
  const out = {};
  const blocks = html.match(/<dl>[\s\S]*?<\/dl>/g) || [];
  for (const block of blocks) {
    if (block.indexOf('综合运势') < 0) continue;
    const li = /<li(?: class="([^"]*)")?>\s*<label>([^<]*)<\/label>([\s\S]*?)<\/li>/g;
    let m;
    while ((m = li.exec(block))) {
      const label = decodeEntities(m[2]).replace(/[：:]\s*$/, '').trim();
      const value = decodeEntities(stripTags(m[3])).replace(/\s+/g, ' ').trim();
      const wm = m[3].match(/width:\s*(\d+)px/);
      if (wm) {
        const stars = Math.round(Number(wm[1]) / 16);       /* 一顆星 16px */
        out[label] = { score: Math.max(0, Math.min(5, stars)) };
        continue;
      }
      if (out[label] == null) out[label] = value;
    }
  }
  return out;
}

/* 把一頁解析成一個期間的運勢物件 */
export function buildView(html) {
  const sections = parseSections(html);
  const metrics = parseMetrics(html);
  const view = {};
  SECTION_MAP.forEach(([key, cls]) => {
    const s = sections[cls];
    if (!s) return;
    const m = metrics[SECTION_LABEL[key]];
    view[key] = {
      text: s.text,
      score: (m && typeof m === 'object') ? m.score : null
    };
  });
  const pick = (label) => {
    const v = metrics[label];
    if (v == null) return null;
    if (typeof v === 'object') return v.score;
    return v;
  };
  view.luckyColor = pick('幸运颜色');
  view.luckyNumber = pick('幸运数字');
  view.matchSign = pick('速配星座');
  view.luckySign = pick('幸运星座');
  view.avoidSign = pick('提防星座');
  view.healthIndex = pick('健康指数');
  view.talkIndex = pick('商谈指数');
  view.summary = metrics['短评'] || null;
  return view;
}

/* 頁面上的運勢日期（<small>12月28日</small>） */
export function parseDateLabel(html) {
  const m = html.match(/<h4>[^<]*运势\s*<small>([^<]*)<\/small>/);
  return m ? m[1].trim() : '';
}

/* 遞迴地把所有字串轉成繁體 */
export function tradWalk(o) {
  if (typeof o === 'string') return toTrad(o);
  if (Array.isArray(o)) return o.map(tradWalk);
  if (o && typeof o === 'object') {
    const r = {};
    for (const k of Object.keys(o)) r[k] = tradWalk(o[k]);
    return r;
  }
  return o;
}

export { toTrad };
