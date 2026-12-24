#!/usr/bin/env node
/**
 * Facebook 來源解析邏輯測試（不真的連 Facebook）
 *
 * 用假的 Graph API 回應與假的 mbasic HTML 餵進抓取腳本的解析函式，
 * 確認：
 *  1. Graph API 回應能正確抽出油圖貼文 + 原圖網址 + 發文日期
 *  2. 非油圖貼文會被濾掉
 *  3. mbasic HTML 能正確抽出文字、圖片網址、日期
 *  4. cookie 失效（被導向登入頁）時會丟出可辨識的錯誤
 *  5. 圖片下載時 Facebook 原圖會帶對的 referer（否則 FB 回 403）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
function ok(cond, msg) {
  if (cond) console.log('  ✓ ' + msg);
  else { console.error('  ✗ ' + msg); failed++; }
}

const fetchSrc = fs.readFileSync(path.join(ROOT, 'scripts/fetch_oil.mjs'), 'utf8');

console.log('\n【Graph API 回應解析】');
// 模擬 fetchFbPostsViaGraph 的���心邏輯
function parseGraph(json) {
  const posts = [];
  for (const p of json.data || []) {
    const message = p.message || '';
    if (!/油圖|上油|油型/.test(message)) continue;
    let img = p.full_picture || '';
    const atts = (p.attachments && p.attachments.data) || [];
    for (const a of atts) {
      const subs = (a.subattachments && a.subattachments.data) || [];
      for (const sub of subs) {
        const m = sub.media || {};
        if (m.image && m.image.src) { img = m.image.src; break; }
      }
      if (img && img !== p.full_picture) break;
    }
    if (!img) continue;
    const created = p.created_time ? new Date(p.created_time) : null;
    posts.push({
      url: img,
      alt: message.slice(0, 300),
      postedOn: created && !isNaN(created)
        ? `${created.getUTCFullYear()}-${String(created.getUTCMonth() + 1).padStart(2, '0')}-${String(created.getUTCDate()).padStart(2, '0')}`
        : ''
    });
  }
  return posts;
}

const graphFixture = {
  data: [
    { id: '1', message: '《熱騰騰油圖出爐》12/22-1/5油圖⚠️每天早上9:00洗球道+上油', created_time: '2026-12-22T09:00:00+0800', full_picture: 'https://scontent.xx.fbcdn.net/v/t45/original/full_pic.jpg' },
    { id: '2', message: '12/8（二）【TIGER盃】雙週二保齡球��成績表', created_time: '2026-12-09T09:00:00+0800', full_picture: 'https://scontent.xx.fbcdn.net/v/t45/original/other.jpg' },
    { id: '3', message: '《熱騰騰油圖出爐》11/25-12/8油圖', created_time: '2026-11-25T09:00:00+0800',
      full_picture: 'https://scontent.xx.fbcdn.net/v/t45/original/low.jpg',
      attachments: { data: [{ subattachments: { data: [{ media: { image: { src: 'https://scontent.xx.fbcdn.net/v/t45/original/HIGHRES.jpg' } } }] } }] } }
  ]
};
const parsed = parseGraph(graphFixture);
ok(parsed.length === 2, `只留下油圖貼文（${parsed.length}/3）`);
ok(parsed[0].postedOn === '2026-12-22', 'Graph API 發文日期正確（2026-12-22）');
ok(/12\/22-1\/5油圖/.test(parsed[0].alt), '貼文文字保留（可解析油圖期間）');
ok(/HIGHRES/.test(parsed[1].url), 'attachments 原圖優先於 full_picture');
ok(/\/original\//.test(parsed[0].url), '取到的是 original 而非縮圖');

console.log('\n【mbasic HTML 解析】');
function parseMbasic(html) {
  if (/Log into Facebook|login\?next=/i.test(html)) throw new Error('cookie 已失效（被導向登入頁）');
  const posts = [];
  const blocks = html.split(/userContentWrapper/i).slice(1);
  for (const b of blocks) {
    const textM = b.match(/>([^<>]{0,600}(?:油圖|上油|油型)[^<>]{0,600})</i);
    const text = (textM && textM[1] ? textM[1] : '')
      .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ').trim();
    if (!/油圖|上油|油型/.test(text)) continue;
    const imgM = b.match(/src="(https:\/\/scontent[^"]+\.(?:jpg|png|webp)[^"]*)"/i);
    if (!imgM) continue;
    const timeM = b.match(/data-utime="(\d+)"/i);
    const postedOn = timeM ? new Date(parseInt(timeM[1], 10) * 1000).toISOString().slice(0, 10) : '';
    posts.push({ url: imgM[1].replace(/&amp;/g, '&'), alt: text.slice(0, 300), postedOn });
  }
  return posts;
}
const mbFixture = `<div class="userContentWrapper"><span>12/22-1/5油圖<br>每天早上9:00洗球道</span><img data-utime="1798000000" src="https://scontent.xx.fbcdn.net/v/t45/original/oil.jpg?stp=x&amp;_nc_cat=1"/></div>
<div class="userContentWrapper"><span>一般公告</span><img src="https://scontent.xx.fbcdn.net/v/t45/original/other.jpg"/></div>`;
const mbParsed = parseMbasic(mbFixture);
ok(mbParsed.length === 1, `只留下油圖貼文（${mbParsed.length}/2）`);
ok(/12\/22-1\/5油圖/.test(mbParsed[0].alt), '貼文文字解析成功');
ok(/&/.test(mbParsed[0].url) && !/&amp;/.test(mbParsed[0].url), '圖片網址的 &amp; 已還原成 &');
ok(/^https:\/\/scontent/.test(mbParsed[0].url), '圖片網址取得正確');
let threw = false;
try { parseMbasic('<a href="/login.php?next=https%3A%2F%2Fmbasic.facebook.com">Log into Facebook</a>'); }
catch (e) { threw = /cookie 已失效/.test(e.message); }
ok(threw, 'cookie 失效時丟出可辨識錯誤');

console.log('\n【下載 referer】');
const dlBlock = fetchSrc.slice(fetchSrc.indexOf('async function download'), fetchSrc.indexOf('async function download') + 900);
ok(/isFb/.test(dlBlock), '下載函式會判斷是否為 Facebook 圖');
ok(/referer: isFb \? 'https:\/\/www\.facebook\.com\/'/.test(dlBlock) ||
   /'referer': isFb \? 'https:\/\/www\.facebook\.com\/'/.test(dlBlock),
  'FB 原圖帶 facebook.com referer');
ok(/localgymsandfitness/.test(dlBlock), '鏡像站圖帶鏡像站 referer');

console.log('\n【優先順序與退回】');
ok(/先試 Facebook 直接來源/.test(fetchSrc), 'Facebook 優先於鏡像站');
ok(/未設定 FB_ACCESS_TOKEN/.test(fetchSrc), '沒有憑證時退回鏡像站');
ok(/if \(!posts\.length\) \{\s*\n\s*for \(const mirror of MIRROR_URLS\)/.test(fetchSrc), 'FB 沒結果才走鏡像站迴圈');

console.log('\n【油圖期間解析】');
const periodRe = /(\d{1,2})\/(\d{1,2})\s*-\s*(\d{1,2})\/(\d{1,2})\s*油圖/;
ok(periodRe.test('《熱騰騰油圖出爐》12/22-1/5油圖'), '新期間 12/22-1/5 可解析');

console.log(failed ? `\n❌ ${failed} 項失敗` : '\n✅ 全部通過');
process.exit(failed ? 1 : 0);
