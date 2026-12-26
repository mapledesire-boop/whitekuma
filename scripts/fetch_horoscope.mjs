#!/usr/bin/env node
/* 抓取星座屋（xzw.com）的每日／本週／本月星座運勢，輸出 scripts/horoscope.json
 *
 * 為什麼自己抓、不在瀏覽器端呼叫？
 *   xzw.com 沒有 CORS 標頭，瀏覽器直接 fetch 會被擋；
 *   靜態網站也沒有後端 → 改成「這支腳本在 GitHub Actions 每天跑一次，
 *   把結果 commit 成 JSON，前端只讀同源的 JSON」。
 *
 * 輸出格式（scripts/horoscope.json）：
 *   {
 *     "updatedAt": "2026-12-26T01:00:00Z",
 *     "date": "2026-12-26",
 *     "signs": {
 *       "libra": {
 *         "name": "天秤座",
 *         "today":   { "overall": {...}, "love": {...}, ... , "luckyColor": "湖藍", ... },
 *         "tomorrow": { ... },
 *         "week":    { ... },
 *         "month":   { ... }
 *       }, ...
 *     }
 *   }
 *
 * 每個分項的格式：{ "text": "...", "score": 0-5 }
 *   score：0–5 星等，由頁面上的星條寬度換算（一顆星 = 16px）。
 *   頁面上另有「星X座X屋」那種文字，但來源站會塞入隨機字母混淆，不可用。
 *
 * 簡→繁：用 opencc-js（cn → twp）在抓取階段轉好。
 *   為什麼不自己刻對照表？
 *   簡繁的一對多是「片語」決定的（關系→關係、干燥→乾燥），
 *   自己切 n-gram 會誤判（把「爆發式」變成「爆髮式」）。
 *   opencc-js 是成熟套件，建置期轉一次就好，網站端零成本。
 *
 * 用法：node scripts/fetch_horoscope.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildView, parseDateLabel, tradWalk } from './horoscope_parse.mjs';
import { taipeiToday, resolveMonthDay } from './_tz.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'scripts', 'horoscope.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* 星座代號（xzw.com 的 URL 片段）與中文名 */
const SIGNS = [
  ['aries', '牡羊座'], ['taurus', '金牛座'], ['gemini', '雙子座'], ['cancer', '巨蟹座'],
  ['leo', '獅子座'], ['virgo', '處女座'], ['libra', '天秤座'], ['scorpio', '天蠍座'],
  ['sagittarius', '射手座'], ['capricorn', '摩羯座'], ['aquarius', '水瓶座'], ['pisces', '雙魚座']
];

/* 頁面版本 → 路徑 */
const VIEWS = [
  ['today', ''],
  ['tomorrow', '1.html'],
  ['week', '2.html'],
  ['month', '3.html']
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* 用 curl 抓，不用 fetch / node:https。
 * 原因：
 *   1. 開發環境有 egress proxy，fetch 會走 proxy 而被來源站回 502；
 *   2. www.xzw.com 的 TLS 仍用舊式 renegotiation，Node 的 OpenSSL 直接拒絕
 *      （ERR_SSL_UNSAFE_LEGACY_RENEGOTIATION_DISABLED），curl 沒這個問題。
 *   3. GitHub Actions runner 一定有 curl，行為與本機一致。 */
function curlGet(url) {
  return new Promise((resolve, reject) => {
    const args = [
      '-s', '--noproxy', '*', '--compressed',
      /* ⚠️ 一定要 -4（強制 IPv4）。
         www.xzw.com 有 IPv6 AAAA 記錄，但實際上 IPv6 連過去會失敗
         （curl 回 HTTP 0），GitHub Actions runner 預設會先試 IPv6 →
         全部頁面都抓不到。加 -4 之後就穩了。 */
      '-4',
      '--connect-timeout', '15', '--max-time', '30', '-L',
      '-A', UA,
      '-H', 'Accept-Language: zh-CN,zh;q=0.9',
      '-w', '\n__HTTP_STATUS__%{http_code}',
      url
    ];
    const p = spawn('curl', args);
    const chunks = [];
    let err = '';
    let code = -1;
    p.stdout.on('data', c => chunks.push(c));
    p.stderr.on('data', c => { err += c.toString(); });
    p.on('error', reject);
    p.on('close', (c) => {
      code = c;
      const out = Buffer.concat(chunks).toString('utf8');
      const marker = out.lastIndexOf('__HTTP_STATUS__');
      if (marker < 0) { reject(new Error('curl 未回傳狀態碼：' + url + ' ' + err)); return; }
      const status = Number(out.slice(marker + 15).trim());
      const body = out.slice(0, marker);
      if (status !== 200) {
        /* 把 curl 的 stderr 也帶進去，否則 runner 上只會看到「HTTP 0」而查不出原因 */
        reject(new Error('HTTP ' + status + ' (curl exit ' + code + ') ' + url + ' :: ' + err.trim().slice(0, 300)));
        return;
      }
      resolve(body);
    });
  });
}

async function fetchHtml(url, attempt = 0) {
  try {
    return await curlGet(url);
  } catch (e) {
    /* 星座屋對連續請求偶爾會回 502 → 退避重試（最多 3 次） */
    if (attempt < 3) {
      await sleep(1000 * (attempt + 1) + Math.floor(Math.random() * 600));
      return fetchHtml(url, attempt + 1);
    }
    throw new Error(e.message + ' ' + url);
  }
}

async function main() {
  const out = { updatedAt: new Date().toISOString(), date: '', signs: {} };
  const failed = [];
  for (const [slug, name] of SIGNS) {
    out.signs[slug] = { name, today: null, tomorrow: null, week: null, month: null };
    for (const [view, file] of VIEWS) {
      const url = `https://www.xzw.com/fortune/${slug}/${file}`;
      let html;
      try {
        html = await fetchHtml(url);
      } catch (e) {
        console.error('✗', slug, view, e.message);
        failed.push(slug + '.' + view);
        continue;
      }
      if (!out.date) {
        const raw = parseDateLabel(html);
        if (raw) {
          /* ⚠️ 年份不能直接用 new Date().getFullYear()。
           * 來源站是台北時區，runner 是 UTC → 跨年時會差整整一年。
           * 例：UTC 2026-12-31 23:10 = 台北 2027-01-01，
           *     頁面寫「1月1日」，但 getFullYear() 回 2026 → 組出「2026-01-01」。
           * 改用 resolveMonthDay：從前一年／今年／明年裡選離台北今天最近的那個。 */
          const resolved = resolveMonthDay(raw, taipeiToday());
          out.date = resolved || raw;
        }
      }
      out.signs[slug][view] = buildView(html);
      process.stdout.write('.');
      /* 每抓一頁休息一下，避免被來源站擋 */
      await sleep(600);
    }
  }
  console.log('');

  /* ⚠️ 抓不全就不寫檔。
   * 寫出缺資料的 JSON 會讓網站顯示空白，比舊資料還糟。
   * 所以這裡直接失敗，讓呼叫端保留既有的 scripts/horoscope.json。 */
  if (failed.length) {
    console.error('✗ 有 ' + failed.length + ' 頁抓不到：' + failed.join(' '));
    console.error('  不覆寫既有的 ' + path.relative(ROOT, OUT_FILE) + '（保留舊資料）');
    process.exit(1);
  }
  /* 完整性自我檢查：12 星座 × 4 期間，每一格都要有綜合運勢 */
  for (const [slug] of SIGNS) {
    for (const [view] of VIEWS) {
      const v = out.signs[slug][view];
      if (!v || !v.overall || !v.overall.text || v.overall.text.length < 10) {
        console.error('✗ 資料不完整：' + slug + '.' + view + '（保留舊資料）');
        process.exit(1);
      }
    }
  }

  /* 轉繁體（共用模組的 tradWalk） */
  const trad = tradWalk(out);

  fs.writeFileSync(OUT_FILE, JSON.stringify(trad, null, 1));
  const bytes = fs.statSync(OUT_FILE).size;
  const s = trad.signs.libra && trad.signs.libra.today;
  console.log('✓ 已寫出', path.relative(ROOT, OUT_FILE), bytes, 'bytes');
  console.log('  日期:', trad.date);
  if (s) {
    console.log('  範例 天秤座 綜合:', (s.overall && s.overall.text || '').slice(0, 40));
    console.log('  幸運色:', s.luckyColor, '幸運數字:', s.luckyNumber, '速配:', s.matchSign);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
