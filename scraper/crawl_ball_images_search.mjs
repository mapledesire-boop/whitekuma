/* 用 Bing/Google 圖片搜尋（Google 被 reCAPTCHA 擋時自動 fallback）補缺圖球的真實球照
 * 輸出：scraper/ball_images_search.json { "brand_model": {url, source, score, candidates} }
 *
 * 嚴格規則（避免抓到錯款 / 非球商品）：
 *  1. 品牌必須出現在圖片 URL 或主頁標題
 *  2. 型號關鍵詞必須出現
 *  3. 若 URL 含同品牌的「其他已知型號」的額外關鍵詞 → 排除（防同系列不同款）
 *  4. 排除 bag / shoe / rack / box / package / coverstock / hold 等非球商品
 *  5. 圖片長邊至少 200px
 */
import fs from 'node:fs';
import path from 'node:path';
import { isLocalThumb } from './ball_img.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'ball_images_search.json');
const CACHE = path.join(DIR, '.search_image_cache.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const STOP = new Set(['bowling', 'ball', 'balls', 'hybrid', 'solid', 'pearl', 'tour', 'pro', 'mix',
  'edition', 'black', 'blue', 'red', 'green', 'gold', 'pink', 'purple', 'white', 'gray', 'grey',
  'orange', 'yellow', 'with', 'and', 'the', 'for', 'inch', 'in', 'of']);

/* 非球商品關鍵字 */
const BAD = /(bag|shoe|shoe|rack|hold|box|package|pkg|coverstock|cover\s+stock|glove|towel|brush|stand|bag|ball\s+bag|kit|sleeve|marker|banner|poster|sticker|balls?\s+?rack|shipping)/i;

const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const tokens = s => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));

function loadJson(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } }
function saveJson(p, o) { fs.writeFileSync(p, JSON.stringify(o, null, 1)); }

async function fetchWithRetry(url, opts = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
      if (r.ok) return r;
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 1200 * (i + 1))); continue; }
      return r;
    } catch { await new Promise(s => setTimeout(s, 1000 * (i + 1))); }
  }
  return null;
}

/* 抓 Bing 圖片搜尋結果；失敗時試 Google（純 html 通常被擋，作為 fallback 嘗試） */
async function searchImages(q) {
  const bing = 'https://www.bing.com/images/search?q=' + encodeURIComponent(q) + '&form=HDRSC2&first=1&count=35';
  const r = await fetchWithRetry(bing, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  if (r) {
    const t = await r.text();
    /* Bing 每個結果是一個 m="{...json...}" 屬性，含 murl / purl / t(title) / desc */
    const out = [];
    for (const m of t.matchAll(/m="(\{&quot;[\s\S]*?\})"(?=[ >])/g)) {
      const raw = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      let o; try { o = JSON.parse(raw); } catch { continue; }
      if (!o.murl) continue;
      out.push({ url: o.murl, page: o.purl || '', title: o.t || '', desc: o.desc || '' });
    }
    if (out.length) return { engine: 'bing', items: out };
  }
  // Google fallback
  const g = 'https://www.google.com/search?udm=2&q=' + encodeURIComponent(q);
  const gr = await fetchWithRetry(g, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  if (gr) {
    const t = await gr.text();
    const raw = [...t.matchAll(/https?:\/\/[^"'\\\s]+?\.(?:jpg|jpeg|png|webp)(?:\?[^"'\\\s]*)?/gi)].map(m => m[0]);
    if (raw.length) return { engine: 'google', items: raw.map(u => ({ url: u, page: '', title: '', desc: '' })) };
  }
  return { engine: '', items: [] };
}

/* 驗證圖片可下載且尺寸合理 */
async function verifyImage(url) {
  try {
    const r = await fetchWithRetry(url, { headers: { Referer: 'https://www.bing.com/' } }, 2);
    if (!r || !r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (!/^image\//.test(ct)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 4000) return null;
    const dim = await imageSize(buf);
    if (!dim) return null;
    if (Math.max(dim.w, dim.h) < 200) return null;
    if (Math.min(dim.w, dim.h) < 100) return null;  // 太扁通常是橫幅/規格卡
    return { bytes: buf.length, w: dim.w, h: dim.h };
  } catch { return null; }
}

/* 解析圖片尺寸（支援 jpg/png/webp/gif） */
function imageSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (buf.slice(0, 3).toString('ascii') === 'GIF') {
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    }
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') {
      if (buf.slice(12, 16).toString('ascii') === 'VP8X') {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { w, h };
      }
      if (buf.slice(12, 16).toString('ascii') === 'VP8 ') {
        return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      }
      if (buf.slice(12, 16).toString('ascii') === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
        }
        if (m === 0xd8 || m === 0xd9) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) return null;
        i += 2 + len;
      }
    }
  } catch { }
  return null;
}

async function main() {
  const db = loadJson(path.join(DIR, 'bowling_db.json'), []);
  const existing = loadJson(path.join(OUT), {});
  const cache = loadJson(CACHE, {});
  const local = loadJson(path.join(DIR, 'ball_images_local.json'), {});

  const missing = db.filter(b => {
    const k = `${b.brand} ${b.model}`.toLowerCase();
    if (local[k]) return false;
    if (isLocalThumb(b.img)) return false;
    if (existing[k]) return false;
    return true;
  });
  console.log('待補:', missing.length, '（已存在結果略過）');

  /* 建立同品牌「其他已知型號」的關鍵詞集合，用於排除同系列不同款 */
  const brandModels = {};
  for (const b of db) {
    (brandModels[b.brand] = brandModels[b.brand] || new Set());
    for (const t of tokens(b.model)) brandModels[b.brand].add(t);
  }

  const result = { ...existing };
  let done = 0, ok = 0, searched = 0;
  const CONC = Number(process.env.CONC || 3);
  let idx = 0;

  async function worker() {
    while (idx < missing.length) {
      const b = missing[idx++];
      const key = `${b.brand} ${b.model}`.toLowerCase();
      const q = `${b.brand} ${b.model} bowling ball`;
      const bn = norm(b.brand);
      const mt = tokens(b.model);
      const others = [...(brandModels[b.brand] || [])].filter(t => !mt.includes(t));

      let items = [];
      if (cache[key]) items = cache[key];
      else {
        const s = await searchImages(q);
        items = s.items;
        cache[key] = items;
        searched++;
      }
      done++;

      // 候選評分
      const scored = [];
      for (const it of items) {
        const u = it.url || '';
        if (!/^https?:/.test(u)) continue;
        if (BAD.test(u)) continue;
        const lu = norm(u);
        const ctx = norm(u + ' ' + (it.page || '') + ' ' + (it.title || '') + ' ' + (it.desc || ''));
        /* 品牌必須在 URL 或標題/主頁脈絡中出現 */
        const hasBrand = lu.includes(bn) || ctx.includes(bn);
        if (!hasBrand) continue;
        /* 型號關鍵詞：至少要命中大部分「實質詞」；數字型號（1 0 / 3）不算 token */
        const hitWords = mt.filter(w => lu.includes(norm(w)) || ctx.includes(norm(w)));
        const need = mt.length >= 2 ? mt.length - 1 : mt.length;
        if (mt.length && hitWords.length < Math.max(1, need)) continue;
        /* 排除同時出現「其他型號」且沒命中本型號核心詞 → 同系列不同款 */
        const coreHit = mt.some(w => norm(it.title + ' ' + it.desc + ' ' + u).includes(norm(w)));
        const clash = others.filter(o => {
          const on = norm(o);
          if (!on || on.length < 4) return false;
          if (lu.includes(on) && !mt.some(m => norm(m).includes(on) || on.includes(norm(m)))) return true;
          return false;
        });
        if (clash.length && !coreHit) continue;
        let score = 40 + hitWords.length * 12 + mt.length * 6;
        if (lu.includes(bn)) score += 10;
        if (ctx.includes(norm(it.title || '')) === false && (it.title || '')) score += 5;
        if ((it.title || '') && norm(it.title).includes(bn)) score += 12;
        if (/product|\/p\//.test(u)) score += 10;
        if (/\.(jpg|jpeg|png|webp)(\?|$)/.test(u)) score += 5;
        scored.push({ ...it, score, hitWords, clash: clash.length });
      }
      scored.sort((a, b) => b.score - a.score);

      // 取前 4 個高分候選驗證；成功即採用
      let picked = null;
      for (const c of scored.slice(0, 4)) {
        const v = await verifyImage(c.url);
        if (v) {
          picked = { url: c.url, source: 'image-search', score: c.score, w: v.w, h: v.h, bytes: v.bytes, page: c.page };
          break;
        }
      }
      if (picked) { result[key] = picked; ok++; }
      if (done % 25 === 0) {
        console.log(`${done}/${missing.length}  找到 ${ok}  搜尋 ${searched}`);
        saveJson(OUT, result); saveJson(CACHE, cache);
      }
    }
  }

  await Promise.all(Array.from({ length: CONC }, worker));
  saveJson(OUT, result); saveJson(CACHE, cache);
  console.log(`\n完成：找到 ${ok} / ${missing.length} 顆的真實球照`);
  const brands = {};
  for (const k of Object.keys(result)) { const b = k.split(' ')[0]; brands[b] = (brands[b] || 0) + 1; }
  console.log('品牌分布:', brands);
}

main().catch(e => { console.error(e); process.exit(1); });
