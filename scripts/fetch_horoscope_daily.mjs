#!/usr/bin/env node
/* 抓取「指定日期」的星座運勢，輸出 scripts/horoscope/daily/YYYY-MM-DD.json
 *
 * 為什麼需要這支（跟 fetch_horoscope.mjs 的差別）：
 *   fetch_horoscope.mjs      抓「今日／明日／本週／本月」四種期間 → scripts/horoscope.json
 *   fetch_horoscope_daily.mjs 抓「某一天的」 daily 運勢              → scripts/horoscope/daily/<date>.json
 *   使用者要的是：在日曆上點選某一天，就看到那一天���星座運勢。
 *
 * 來源站（星座屋 xzw.com）的日期頁格式：
 *   https://www.xzw.com/fortune/<星座代號>/YYYYMMDD.html
 *   實測範圍：過去可回溯到 2015 年以前；未來最多 7 天（再往後是 404）。
 *
 * 為什麼要存成靜態 JSON（而不是前端直接抓）：
 *   xzw.com 沒有 CORS 標頭，瀏覽器直接 fetch 會被擋；
 *   靜態網站也沒有後端 → 只能由排程腳本抓完 commit 成 JSON，前端讀同源檔案。
 *
 * 增量策略：
 *   每個日期一個檔案，已存在就跳過 → 每天只有 8 個左右的新日期要抓（12 星座），
 *   不會每次重抓全部歷史。已存在的日期內容不會變（過去的運勢是定值）→ 檔名固定，
 *   瀏覽器可以直接長期快取。
 *
 * 用法：
 *   node scripts/fetch_horoscope_daily.mjs                     # 抓今天起未來 7 天 + 昨天（維護用）
 *   node scripts/fetch_horoscope_daily.mjs --backfill 365      # 從今天往前補 365 天（缺才抓）
 *   node scripts/fetch_horoscope_daily.mjs --days 30 --start 2026-01-01
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildView, parseDateLabel, tradWalk } from './horoscope_parse.mjs';
import { taipeiToday, addDays, pad2, resolveMonthDay } from './_tz.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'scripts', 'horoscope', 'daily');
const INDEX_FILE = path.join(ROOT, 'scripts', 'horoscope', 'index.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* 星座代號（xzw.com 的 URL 片段）與中文名 */
const SIGNS = [
  ['aries', '牡羊座'], ['taurus', '金牛座'], ['gemini', '雙子座'], ['cancer', '巨蟹座'],
  ['leo', '獅子座'], ['virgo', '處女座'], ['libra', '天秤座'], ['scorpio', '天蠍座'],
  ['sagittarius', '射手座'], ['capricorn', '摩羯座'], ['aquarius', '水瓶座'], ['pisces', '雙魚座']
];

/* 來源站對「未來」的預測只做到 7 天（再往後 404） */
const FUTURE_DAYS = 7;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function ymdCompact(ds) { return ds.replace(/-/g, ''); }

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
      /* 強制 IPv4：xzw.com 的 IPv6 實際連不通，runner 預設先試 IPv6 會全部 HTTP 0 */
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
    p.stdout.on('data', c => chunks.push(c));
    p.stderr.on('data', c => { err += c.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      const out = Buffer.concat(chunks).toString('utf8');
      const marker = out.lastIndexOf('__HTTP_STATUS__');
      if (marker < 0) { reject(new Error('curl 未回傳狀態碼：' + url + ' ' + err)); return; }
      const status = Number(out.slice(marker + 15).trim());
      const body = out.slice(0, marker);
      if (status !== 200) {
        reject(new Error('HTTP ' + status + ' (curl exit ' + code + ') ' + url + ' :: ' + err.trim().slice(0, 200)));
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
    /* 502 是來源站偶發的限流 → 退避重試 */
    if (attempt < 3 && !/HTTP 404/.test(e.message)) {
      await sleep(1000 * (attempt + 1) + Math.floor(Math.random() * 600));
      return fetchHtml(url, attempt + 1);
    }
    throw new Error(e.message + ' ' + url);
  }
}

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

/* 抓某一天的 12 星座 */
async function fetchDay(ds) {
  const compact = ymdCompact(ds);
  const out = { date: ds, signs: {} };
  const today = taipeiToday();
  const results = await Promise.all(SIGNS.map(async ([slug, name]) => {
    const url = `https://www.xzw.com/fortune/${slug}/${compact}.html`;
    try {
      const html = await fetchHtml(url);
      const view = buildView(html);
      if (!view.overall || !view.overall.text || view.overall.text.length < 10) {
        return { slug, name, ok: false, reason: '內容不完整' };
      }
      /* ⚠️ 檢查頁面上的日期真的���我們要的那一天。
       * 來源站有時會對不存在的日期回傳「今日」的頁面（而不是 404），
       * 那時候資料看起來完整、實際上是另一天的運勢，
       * 存進去會讓使用者看到錯的日期。把這種情況當成抓取失敗。 */
      const label = parseDateLabel(html);
      const labelDs = resolveMonthDay(label, today);
      if (labelDs && labelDs !== ds) {
        return { slug, name, ok: false, reason: '日期不符（頁面顯示 ' + label + ' → ' + labelDs + '）' };
      }
      return { slug, name, ok: true, view, label };
    } catch (e) {
      return { slug, name, ok: false, reason: e.message };
    }
  }));
  const failed = [];
  for (const r of results) {
    if (r.ok) out.signs[r.slug] = { name: r.name, ...r.view };
    else failed.push(r.slug + '(' + r.reason + ')');
  }
  if (failed.length) {
    /* 這一天不完整 → 不寫檔（寧可缺一天，也不要顯示半套資料） */
    /* ⚠️ 但要區分「來源站還沒publish」跟「真的抓失敗」：
     *   來源站只預測到未來 7 天，再往後的日期是 HTTP 404（正常的、預期的）。
     *   早期版本沒有區分 → 每天排程都會因為「最後一天 404」而 exit 1，
     *   結果整條更新流程天天都是紅色的（但資料其實有抓到）。
     *   404 → 視為「還沒發布」，不算失敗（其他星座也都是 404 才算）。
     *   其他錯誤（502／內容不完整／日期不符）→ 才是真的失敗。 */
    const all404 = failed.every(f => /HTTP 404/.test(f));
    if (all404) return { ok: false, notPublished: true, failed };
    return { ok: false, failed };
  }
  return { ok: true, data: tradWalk(out) };
}

/* ── 主流程 ───────────────────────────────────────────────────── */
function parseArgs() {
  const a = process.argv.slice(2);
  const get = (k, d) => {
    const i = a.indexOf('--' + k);
    return i >= 0 && a[i + 1] ? a[i + 1] : d;
  };
  return {
    backfill: Number(get('backfill', 0)) || 0,
    days: Number(get('days', 0)) || 0,
    start: get('start', ''),
    force: a.includes('--force'),
    conc: Number(get('conc', 8)) || 8
  };
}

async function main() {
  const opt = parseArgs();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  /* ⚠️ 用台北時間的「今天」，不是 runner 的系統時區。
   * 來源站（星座屋）是台北時區的站點，它頁面上的「今日」＝台北的今天。
   * Actions runner 是 UTC → 16:00 UTC 之後（台北已隔天）會整整差一天，
   * 跨年時更會組出「2026-01-01」這種差一年的日期。 */
  const today = taipeiToday();

  /* 要處理的日期清單 */
  let dates = [];
  if (opt.start && opt.days) {
    for (let i = 0; i < opt.days; i++) dates.push(addDays(opt.start, i));
  } else {
    /* 預設：今天起未來 7 天（來源站只預測到 7 天）+ 昨天 */
    for (let i = -1; i <= FUTURE_DAYS; i++) dates.push(addDays(today, i));
    /* 往前補 opt.backfill 天（缺的才抓） */
    if (opt.backfill > 0) {
      const past = [];
      for (let i = 1; i <= opt.backfill; i++) past.push(addDays(today, -i));
      dates = past.concat(dates);
    }
  }

  /* 已存在且不 force → 跳過
   * ⚠️ 但「未來的日期」要重抓。
   * 原因：來源站會修正未來的預測（今天寫「明日運勢」，明天可能就改掉）。
   * 早期版本是「檔案存在就跳過」→ 一旦寫進去就永遠不會更新，
   * 使用者看到的是幾天前的舊預測，卻以為是新的。
   * 過去的日期是定值 → 不需要重抓（省流量也避免改動歷史資料）。
   */
  const todo = [];
  const refresh = [];
  let skipped = 0;
  for (const ds of dates) {
    const f = path.join(OUT_DIR, ds + '.json');
    if (!opt.force && fs.existsSync(f)) {
      if (ds >= today) refresh.push(ds);   /* 未來 → 重抓以拿到修正版 */
      else { skipped++; continue; }       /* 過去 → 定值，跳過 */
    }
    todo.push(ds);
  }
  todo.push(...refresh);

  console.log(`日期 ${dates.length} 天（過去已定值 ${skipped} 天跳過、未來重抓 ${refresh.length} 天）→ 本次抓 ${todo.length} 天`);

  let done = 0, okCount = 0, failCount = 0, skippedFuture = 0;
  const failures = [];

  async function worker() {
    while (todo.length) {
      const ds = todo.shift();
      if (!ds) return;
      const r = await fetchDay(ds);
      done++;
      if (r.ok) {
        writeAtomic(path.join(OUT_DIR, ds + '.json'), JSON.stringify(r.data, null, 1));
        okCount++;
      } else if (r.notPublished) {
        /* 來源站還沒發布這一天（HTTP 404）→ 正常，不算失敗 */
        skippedFuture++;
        console.log('\n· ' + ds + ' 來源站還沒發布（404），跳過');
      } else {
        failCount++;
        failures.push(ds + ': ' + r.failed.join(','));
        console.error('✗', ds, r.failed.join(','));
      }
      process.stdout.write('.');
      /* 每個日期之間休息一下，避免被來源站擋 */
      await sleep(250);
    }
  }

  await Promise.all(Array.from({ length: Math.min(opt.conc, Math.max(1, todo.length)) }, worker));
  console.log('');

  /* 寫索引（前端要知道有哪些日期可用） */
  const files = fs.readdirSync(OUT_DIR).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));
  const datesAvail = files.map(f => f.replace(/\.json$/, '')).sort();
  const index = {
    updatedAt: new Date().toISOString(),
    count: datesAvail.length,
    first: datesAvail[0] || '',
    last: datesAvail[datesAvail.length - 1] || '',
    dates: datesAvail
  };
  writeAtomic(INDEX_FILE, JSON.stringify(index, null, 1));

  console.log(`✓ 完成：成功 ${okCount} 天、尚未發布 ${skippedFuture} 天、失敗 ${failCount} 天`);
  console.log(`  索引 ${datesAvail.length} 天（${index.first} ～ ${index.last}）→ ${path.relative(ROOT, INDEX_FILE)}`);

  if (failCount) {
    console.error('✗ 失敗日期：');
    failures.slice(0, 20).forEach(f => console.error('   ' + f));
    /* 有失敗就 exit 1 → workflow 保留舊資料、不提交半套結果 */
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
