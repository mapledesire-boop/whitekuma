/* 產生保齡球比較圖（單一 HTML 檔案，可獨立開啟）
 *
 * 資料：scraper/bowling_db.json
 * 輸出：scraper/bowling_compare.html
 *
 * 特色：
 *   - 🔥 新品標記（USBC 核准近 120 天）
 *   - 篩選：品牌 / 外殼類型 / 核心類型 / RG 區間 / Diff 區間 / 只看新品
 *   - 排序：上市日期 / RG / Diff / 品牌
 *   - 可選最多 3 顆並排比較（RG / Diff 雷達式對照）
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const brands = [...new Set(db.map(b => b.brand))].sort();
const coverTypes = [...new Set(db.map(b => b.coverType).filter(Boolean))].sort();

/* 本機核心圖縮圖索引 */
const coreLocal = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, 'ball_core_local.json'), 'utf8')); }
  catch { return {}; }
})();
const frontKey = (brand, model) =>
  String((brand || '') + '|' + (model || '')).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';

/* 外殼／核心類型中文化
 * 對應：Solid→霧面、Pearl→珍珠、Hybrid→混合、Urethane→優利膠
 * 只替換「完整單字」（避免誤傷型號或品牌名） */
const COVER_ZH = {
  Solid: '霧面',
  Pearl: '珍珠',
  Hybrid: '混合',
  Urethane: '優利膠',
  Polyester: '聚酯纖維',
};
const CORE_ZH = {
  Symmetric: '對稱核心',
  Asymmetric: '非對稱核心',
};
/* 把整串翻譯（逐詞替換，保留原文結構） */
const translateWords = (text, map) => String(text || '').split(/([A-Za-z][A-Za-z0-9]*)/)
  .map(w => (map[w] ? map[w] : w)).join('');
const zhCoverType = t => translateWords(t, COVER_ZH) || t;
const zhCoreType = t => CORE_ZH[t] || t;
/* 外殼材質全文（如 "HK22 Hybrid" → "HK22 混合"） */
const zhCoverstock = s => translateWords(s, COVER_ZH);

/* 欄位縮寫以縮小 JSON（2165 顆塞進單一 HTML 檔） */
const payload = JSON.stringify(db.map(b => ({
  b: b.brand, m: b.model, sl: b.slug, rg: b.rg, df: b.differential, id: b.intDiff,
  core: b.core, ct: b.coreType, cs: b.coverstock, cv: b.coverType,
  fin: b.finish, us: b.usbcApproved, im: b.img || '',
  rel: b.released, nw: b.isNew ? 1 : 0,
  /* 分磅數規格：{ "16": {rg,diff,mbDiff}, ... } */
  w: b.weights || null,
  /* 核心圖（原始 URL，實際顯示用本機縮圖） */
  ci: (coreLocal[frontKey(b.brand, b.model)]
    ? '/whitekuma/balls/ballimg/' + coreLocal[frontKey(b.brand, b.model)].file
    : (b.coreImg || '')),
})));

/* 把翻譯函式注入瀏覽器腳本。
 * 注意：必須定義在 html 模板字串「之外」，否則模板字串會吃掉跳脫字元。 */
const CLIENT_ZH = `
const COVER_ZH = ${JSON.stringify(COVER_ZH)};
const CORE_ZH = ${JSON.stringify(CORE_ZH)};
function translateWords(text, map){
  return String(text || '').split(/([A-Za-z][A-Za-z0-9]*)/).map(function(w){
    var zh = map[w];
    return zh ? zh : w;
  }).join('');
}
const zhCoverType = t => translateWords(t, COVER_ZH) || t;
const zhCoreType = t => CORE_ZH[t] || t;
const zhCoverstock = s => translateWords(s, COVER_ZH);
/* 外殼欄位：若 coverstock 文字已含該類型詞，就不再重複掛 badge */
function coverCell(cs, cv){
  const text = zhCoverstock(cs || '');
  const badge = (cv && !new RegExp(cv.replace(/[^A-Za-z]/g,''), 'i').test(cs || ''))
    ? ' <span class="badge">' + esc(zhCoverType(cv)) + '</span>' : '';
  return esc(text) + badge;
}
`;

const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>🎳 保齡球規格比較</title>
<style>
:root{--bg:#fdf7f8;--card:#fff;--ink:#2b2430;--soft:#7a6f80;--line:#e8dfe4;--accent:#c2185b;--accent2:#7b1fa2;--warn:#e07a00;--ok:#2e7d32;--radius:14px}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;font-family:system-ui,-apple-system,"PingFang TC","Noto Sans TC",sans-serif;background:var(--bg);color:var(--ink);padding:14px;padding-bottom:60px}
h1{font-size:1.25rem;margin:0 0 4px}
.sub{color:var(--soft);font-size:.82rem;margin:0 0 14px}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.bar label{display:flex;flex-direction:column;gap:3px;font-size:.68rem;font-weight:800;color:var(--soft);letter-spacing:.06em}
select,input[type=search]{padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;background:#fff;font-size:.9rem;min-height:42px;color:var(--ink);font-family:inherit}
select:focus,input:focus{outline:2px solid var(--accent2)}
.chk{display:flex;align-items:center;gap:6px;font-size:.82rem;font-weight:700;color:var(--ink);align-self:flex-end;min-height:42px}
.btn{padding:8px 14px;border-radius:10px;border:1.5px solid var(--line);background:#fff;font-weight:800;font-size:.85rem;cursor:pointer;min-height:42px}
.btn.on{background:var(--accent);border-color:var(--accent);color:#fff}
.count{font-size:.82rem;color:var(--soft);margin:10px 0 6px;font-weight:700}
#tblwrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:var(--radius)}
table{width:100%;min-width:680px;border-collapse:collapse;background:var(--card);border-radius:var(--radius);overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.05)}
th,td{padding:9px 8px;text-align:left;border-bottom:1px solid var(--line);font-size:.84rem}
th{background:#f6eef1;font-size:.7rem;letter-spacing:.06em;color:var(--soft);font-weight:800;position:sticky;top:0;z-index:2}
tr.new td{background:#fff7ec}
tr.sel td{background:#f0e6ff}
td.num{font-variant-numeric:tabular-nums;font-family:ui-monospace,Menlo,monospace}
.pick{width:20px;height:20px;accent-color:var(--accent2)}
.badge{display:inline-block;font-size:.66rem;padding:2px 7px;border-radius:9px;background:#eee;color:#555;font-weight:800}
.badge.nw{background:#ffe0b2;color:#b35c00}
.cmp{position:sticky;bottom:0;background:#fff;border-top:2px solid var(--accent2);padding:10px;border-radius:14px 14px 0 0;box-shadow:0 -4px 16px rgba(0,0,0,.12);margin:0 -14px -60px}
.cmp h3{margin:0 0 8px;font-size:.9rem}
.cmpgrid{display:flex;gap:10px;overflow-x:auto}
.cmpcard{flex:1;min-width:130px;border:1.5px solid var(--line);border-radius:12px;padding:8px;font-size:.78rem}
.cmpcard b{display:block;font-size:.85rem;margin-bottom:4px}
.cmpcard .k{color:var(--soft);font-size:.68rem}
.cmpcard .v{font-family:ui-monospace,monospace;font-weight:800}
.empty{text-align:center;padding:40px;color:var(--soft)}
/* 球名連結 */
.ballname{color:var(--accent);text-decoration:underline;text-underline-offset:2px;cursor:pointer;font-weight:600}
/* ===== 分磅數規格（16/15/14/13 磅）=====
   桌機版 .wt-cols：磅數並排成欄
   手機版 .wt-stack：每個磅數一堆一列 */
.wt-cols{display:flex;flex-direction:column;gap:2px;min-width:190px}
.wt-head{display:flex;gap:6px;font-size:.64rem;font-weight:800;color:var(--soft);letter-spacing:.04em;white-space:nowrap}
.wt-head span{flex:1 1 0;min-width:0;text-align:center}
.wt-row{display:flex;gap:6px;align-items:baseline;white-space:nowrap}
.wt-row .wt-lb{flex:none;min-width:30px;font-size:.66rem;font-weight:800;color:var(--soft)}
.wt-row .wt-v{flex:1 1 0;min-width:0;text-align:center;font-variant-numeric:tabular-nums;font-family:ui-monospace,Menlo,monospace}
.wt-row .wt-v.na{color:#c9bcc6}
/* 手機版結構（桌機隱藏） */
.wt-stack{display:none}
.wt-lbcard{background:#f8f4f6;border:1px solid var(--line);border-radius:10px;padding:6px 9px;margin-bottom:6px}
.wt-lbcard-t{font-size:.78rem;font-weight:800;color:var(--ink);margin-bottom:3px}
.wt-lbcard-r{display:flex;justify-content:space-between;align-items:baseline;font-size:.76rem;color:var(--soft);padding:1px 0}
.wt-lbcard-r b{font-family:ui-monospace,Menlo,monospace;font-weight:800;color:var(--ink);font-variant-numeric:tabular-nums}
.wt-lbcard-r b.na{color:#c9bcc6}
/* 核心圖 */
.core-img{display:block;width:100%;max-width:132px;height:auto;aspect-ratio:1/1;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:10px;cursor:zoom-in}
.core-note{font-size:.66rem;color:var(--soft);margin-top:3px}
/* 圖片彈窗（球 + 核心並排） */
.imgpair{display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:start}
.imgpair figure{margin:0}
.imgpair figcaption{font-size:.72rem;color:var(--soft);text-align:center;margin-top:4px;font-weight:700}
@media (max-width:480px){ .imgpair{grid-template-columns:1fr} }
.ballname:hover{opacity:.75}
/* 圖片彈窗 */
.imgov{position:fixed;inset:0;background:rgba(0,0,0,.78);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px}
.imgbox{background:#fff;border-radius:16px;padding:14px;max-width:560px;width:100%;max-height:88vh;overflow:auto;position:relative;display:flex;flex-direction:column}
.imgbox h3{flex:none;margin:0 0 10px;font-size:1rem;padding-right:36px}
.imgbox #imgBig{flex:1 1 auto;min-height:0;object-fit:contain;max-height:70vh}
.imgclose{position:absolute;top:8px;right:8px;width:34px;height:34px;border-radius:50%;border:none;background:#eee;font-size:1.1rem;font-weight:800;cursor:pointer;line-height:1}
.imgclose:hover{background:#ddd}
#imgBig{width:100%;height:auto;border-radius:10px;display:block;background:#f6f6f6}
.imgnf{text-align:center;padding:44px 20px;color:var(--soft)}
.imgnf .big{font-size:2.4rem;display:block;margin-bottom:8px}
.imgnote{font-size:.75rem;color:var(--soft);margin-top:10px;text-align:center}
/* 我的球庫（彈出視窗） */
.my-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;z-index:2200;padding:14px}
.my-modal.open{display:flex}
.my-dialog{background:var(--bg);border-radius:18px;width:min(760px,100%);max-height:88vh;display:flex;flex-direction:column;box-shadow:0 12px 40px rgba(0,0,0,.28);overflow:hidden}
.mybox{background:var(--card);border:2px solid var(--accent2);border-radius:var(--radius);padding:14px 16px;margin:0;box-shadow:0 2px 10px rgba(0,0,0,.05);max-height:78vh;overflow:auto;overscroll-behavior:contain}
.myhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.myhead h2{font-size:1rem;margin:0;flex:1;min-width:120px}
.my-dialog-close{width:44px;height:44px;border-radius:50%;border:none;background:#eee;font-size:1.25rem;font-weight:800;cursor:pointer}
.my-dialog-scroll{overflow:auto;padding:0 12px 14px}
.mychips{display:flex;flex-wrap:wrap;gap:6px}
.mychip{display:inline-flex;align-items:center;gap:5px;padding:6px 10px;border-radius:999px;background:#f3e7ff;color:#5b1e8a;font-size:.8rem;font-weight:700;cursor:pointer;border:1.5px solid #d9b8f5;min-height:36px}
.mychip:active{background:#e6d4ff}
.mychip .x{font-size:.9rem;opacity:.55;font-weight:800}
.myempty{font-size:.82rem;color:var(--soft);padding:4px 0}
.mine-badge{display:inline-block;font-size:.62rem;padding:1px 6px;border-radius:8px;background:#f3e7ff;color:#5b1e8a;font-weight:800;margin-left:4px}
.mystar{border:1.5px solid var(--line);background:#fff;border-radius:8px;width:30px;height:30px;line-height:1;font-size:.95rem;cursor:pointer;font-weight:800;color:var(--soft)}
.mystar.on{background:#f3e7ff;border-color:var(--accent2);color:var(--accent2)}
.loginbtn{width:100%;min-height:42px}
.btn-mine{min-height:32px;padding:4px 10px;font-size:.78rem}
/* 手機版：表格改成卡片式，不用橫向捲動 */
.ball-section{margin:10px 0}
.ball-section-title{display:flex;align-items:center;gap:8px;font-size:.9rem;font-weight:850;margin:10px 2px 7px;color:var(--ink)}
.ball-section-title .dot{width:10px;height:10px;border-radius:50%;background:var(--accent)}
.ball-section.older{border:1.5px dashed var(--line);border-radius:12px;background:rgba(255,255,255,.55);padding:0 10px 10px}
.older-toggle{width:100%;min-height:48px;border:0;background:transparent;color:var(--ink);font:inherit;font-size:.88rem;font-weight:850;display:flex;align-items:center;justify-content:space-between;cursor:pointer;padding:10px 2px}
.older-toggle .arrow{font-size:1.1rem;transition:transform .2s}
.older.open .older-toggle .arrow{transform:rotate(180deg)}
.older-view{display:none}
.older.open .older-view{display:block}
@media (max-width:720px){
  .my-modal{padding:0;align-items:flex-end}
  .my-dialog{width:100%;max-height:92vh;border-radius:18px 18px 0 0}
  .mybox{max-height:84vh}
  .my-dialog-scroll{overscroll-behavior:contain}
  #tblwrap{overflow-x:visible}
  table,thead,tbody,tr,th,td{display:block;width:auto;min-width:0}
  thead{display:none}
  table{box-shadow:none;background:transparent}
  tr{background:var(--card);border:1.5px solid var(--line);border-radius:12px;margin-bottom:8px;padding:8px 10px;box-shadow:0 1px 5px rgba(0,0,0,.05)}
  tr.new td{background:transparent}
  tr.new{border-color:#ffcc80}
  tr.sel td{background:transparent}
  tr.sel{border-color:var(--accent2)}
  td{border:none;padding:3px 0;display:flex;gap:8px;align-items:baseline;font-size:.84rem}
  td::before{content:attr(data-l);flex:none;min-width:58px;color:var(--soft);font-size:.7rem;font-weight:800;letter-spacing:.04em}
  td[data-l=""]::before,td.mine-td::before{display:none}
  td.mine-td{margin-top:6px;padding-top:6px;border-top:1px solid var(--line)}
  td.mine-td .btn-mine{width:100%;min-height:44px;font-size:.9rem}
  td.num{font-size:.84rem}
  /* 分磅數：手機版改成每磅一列 */
  td[data-l="分磅數"]{display:block}
  td[data-l="分磅數"]::before{display:block;margin-bottom:4px}
  .wt-cols{display:none}
  .wt-stack{display:block}
  .core-img{max-width:110px}
}
</style>
</head>
<body>
<h1>🎳 保齡球規格比較</h1>

<div class="bar" style="justify-content:space-between;align-items:center">
  <div class="sub" style="margin:0">依上市時間優先顯示近期、即將上市與半年內球款</div>
  <button type="button" class="btn" id="openmine" style="min-height:44px">🎳 我的球庫 <span id="mycount" style="font-size:.78rem;color:var(--soft);font-weight:700"></span></button>
</div>

<!-- 我的球庫彈出視窗 -->
<div class="my-modal" id="myModal" onclick="if(event.target===this)closeMyBallModal()">
  <div class="my-dialog" role="dialog" aria-modal="true" aria-labelledby="myTitle">
    <div class="mybox">
      <div class="myhead">
        <h2 id="myTitle">🎳 我的球庫 <span id="mycountModal" style="font-size:.78rem;color:var(--soft);font-weight:700"></span></h2>
        <button type="button" class="btn" id="mylogin">🔑 登入以查看我的球</button>
        <button type="button" class="btn" id="mylogout" style="display:none">登出</button>
        <button type="button" class="my-dialog-close" id="closemine" aria-label="關閉我的球庫">✕</button>
      </div>
      <div class="mychips" id="mychips"><div class="myempty">登入後，這裡會顯示你擁有的球；下方表格也能直接加入或移除。</div></div>
    </div>
  </div>
</div>

<div class="bar">
  <label>搜尋<input type="search" id="q" placeholder="型號 / 核心 / 外殼"></label>
  <label>品牌<select id="brand"><option value="">全部</option>${brands.map(b => `<option>${esc(b)}</option>`).join('')}</select></label>
  <label>外殼<select id="cover"><option value="">全部</option>${coverTypes.map(b => `<option value="${esc(b)}">${esc(zhCoverType(b))}</option>`).join('')}</select></label>
  <label>核心<select id="core"><option value="">全部</option><option value="Symmetric">${esc(zhCoreType('Symmetric'))}</option><option value="Asymmetric">${esc(zhCoreType('Asymmetric'))}</option></select></label>
  <label>RG 上限<input type="search" id="rgmax" placeholder="例 2.50" inputmode="decimal"></label>
  <label>Diff 上限<input type="search" id="dfmax" placeholder="例 0.045" inputmode="decimal"></label>
  <label class="chk"><input type="checkbox" id="newonly"> 只看新品</label>
  <label class="chk"><input type="checkbox" id="mineonly"> 只看我的球</label>
  <label class="chk"><button class="btn" id="reset">重置</button></label>
</div>
<div class="bar">
  <label>排序<select id="sort">
    <option value="smart">優先順序（近一個月→即將→半年內）</option>
    <option value="rel">上市日期（新→舊）</option>
    <option value="relAsc">上市日期（舊→新）</option>
    <option value="rg">RG（小→大）</option>
    <option value="rgDesc">RG（大→小）</option>
    <option value="df">Diff（小→大）</option>
    <option value="dfDesc">Diff（大→小）</option>
    <option value="brand">品牌 + 型號</option>
  </select></label>
  <span class="count" id="count"></span>
</div>

<div id="tblwrap"></div>

<!-- 球圖片彈窗 -->
<div class="imgov" id="imgOverlay" onclick="if(event.target===this)closeBallImage()">
  <div class="imgbox">
    <button class="imgclose" onclick="closeBallImage()" aria-label="關閉">✕</button>
    <h3 id="imgTitle">球</h3>
    <img id="imgBig" alt="保齡球圖片">
    <div class="imgnf" id="imgNotFound" style="display:none">
      <span class="big">🖼️</span>
      找不到圖片
      <div class="imgnote">這顆球目前沒有可用的圖片，可以到「我的球庫」上傳一張</div>
    </div>
  </div>
</div>

<!-- 球 + 核心並排彈窗 -->
<div class="imgov" id="coreOverlay" onclick="if(event.target===this)closeCoreModal()">
  <div class="imgbox" style="max-width:760px">
    <button class="imgclose" onclick="closeCoreModal()" aria-label="關閉">✕</button>
    <h3 id="coreTitle">球 + 核心</h3>
    <div class="imgpair">
      <figure><img id="coreBallImg" alt="保齡球圖片" style="width:100%;height:auto;border-radius:10px;background:#f6f6f6"><figcaption>球</figcaption></figure>
      <figure><img id="coreImgBig" alt="核心圖" style="width:100%;height:auto;border-radius:10px;background:#f6f6f6"><figcaption>核心</figcaption></figure>
    </div>
  </div>
</div>

<div class="cmp" id="cmp" style="display:none">
  <h3>⚖️ 並排比較 <button class="btn" id="cmpclear" style="float:right">清除</button></h3>
  <div class="cmpgrid" id="cmpgrid"></div>
</div>

<script>
const DATA = ${payload};
const $ = id => document.getElementById(id);
const picked = new Set();
/* 轉義（Node 端的 esc 不會進到瀏覽器，這裡要自己定義一份） */
const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
${CLIENT_ZH}

function relTs(d){
  if(!d) return 0;
  const t = new Date(d);
  return isNaN(t) ? 0 : t.getTime();
}
/* 日期中文化：
 *   "Jan 2025" → "2025年1月"
 *   "2018"     → "2018年"
 *   "2026-11"  → "2026年11月"
 *   "2026-11-05" → "2026年11月5日"
 */
const ZH_MONTH = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12,
  january:1,february:2,march:3,april:4,june:6,july:7,august:8,september:9,october:10,november:11,december:12};
function zhDate(s){
  const v = String(s||'').trim();
  if(!v) return '';
  /* 2026-11 / 2026-11-05（用 split 而非 regex，避免模板跳脫問題） */
  const p = v.split('-');
  if(p.length>=2 && p[0].length===4 && /^[0-9]+$/.test(p[0]) && /^[0-9]+$/.test(p[1])){
    return p[0]+'年'+(+p[1])+'月'+(p[2] && /^[0-9]+$/.test(p[2]) ? (+p[2])+'日' : '');
  }
  /* Jan 2025 / January 2025（用 split 而非 regex，避免模板跳脫問題） */
  const parts = v.split(' ').filter(Boolean).join(' ').split(/[ ,]+/);
  if(parts.length>=2 && ZH_MONTH[parts[0].toLowerCase()] && /^[0-9]{4}$/.test(parts[1])){
    return parts[1]+'年'+ZH_MONTH[parts[0].toLowerCase()]+'月';
  }
  /* 2018 */
  if(/^[0-9]{4}$/.test(v)) return v+'年';
  return v;
}
function num(v){ return v ? parseFloat(v) : NaN; }
const MONTH_MS = 30 * 86400000;
const HALF_YEAR_MS = 183 * 86400000;
function releaseRank(x){
  const t = relTs(x.rel);
  if(!t) return 3;
  const now = Date.now();
  if(t >= now) return 1;              /* 即將上市 */
  if(now - t <= MONTH_MS) return 0;   /* 一個月內已發售 */
  if(now - t <= HALF_YEAR_MS) return 2;/* 近半年 */
  return 3;                            /* 其他舊球 */
}
function releaseGroupLabel(rank, count){
  if(rank===0) return '🔥 近一個月內發售（'+count+'）';
  if(rank===1) return '⏳ 未來要發售（'+count+'）';
  if(rank===2) return '📅 這半年內的球（'+count+'）';
  return '📦 其他較早球款（'+count+'）';
}

/* ===== 分磅數規格：16 / 15 / 14 / 13 磅各自的 RG / Diff / MB Diff =====
 * 兩套結構、靠 CSS 切換：
 *   .wt-cols  → 桌機版：磅數並排成欄
 *   .wt-stack → 手機版：每個磅數一堆一列（看得到「16 磅」標籤）
 */
const WT_LBS = ['16','15','14','13'];
function weightCell(w){
  if(!w || !Object.keys(w).length) return '<span style="color:var(--soft)">—</span>';
  const lbs = WT_LBS.filter(lb => w[lb]);
  if(!lbs.length) return '<span style="color:var(--soft)">—</span>';
  const rows = [['RG','rg'],['Diff','diff'],['MB','mbDiff']];

  /* --- 桌機版：每行一個指標，欄位對應各磅數 --- */
  let cols = '<div class="wt-cols">';
  cols += '<div class="wt-head"><span class="wt-lb"></span>'
       + lbs.map(lb => '<span>'+lb+' 磅</span>').join('') + '</div>';
  for(const [label, key] of rows){
    cols += '<div class="wt-row"><span class="wt-lb">'+label+'</span>'
         + lbs.map(lb => {
             const v = (w[lb] && w[lb][key]) || '';
             return '<span class="wt-v'+(v?'':' na')+'">'+(v?esc(v):'—')+'</span>';
           }).join('')
         + '</div>';
  }
  cols += '</div>';

  /* --- 手機版：每個磅數一列 --- */
  let stack = '<div class="wt-stack">';
  for(const lb of lbs){
    stack += '<div class="wt-lbcard"><div class="wt-lbcard-t">'+lb+' 磅</div>';
    for(const [label, key] of rows){
      const v = (w[lb] && w[lb][key]) || '';
      stack += '<div class="wt-lbcard-r"><span>'+label+'</span><b class="'+(v?'':'na')+'">'+(v?esc(v):'—')+'</b></div>';
    }
    stack += '</div>';
  }
  stack += '</div>';

  return cols + stack;
}

/* 核心圖（點擊放大） */
function coreCell(src, brand, model){
  if(!src) return '<span style="color:var(--soft)">—</span>';
  return '<img class="core-img" loading="lazy" src="'+esc(src)+'" alt="'+esc(brand+' '+model)+' 核心圖" '
       + 'data-core="'+esc(src)+'" data-cb="'+esc(brand)+'" data-cm="'+esc(model)+'">';
}

/* ==================== 我的球庫（Firebase） ====================
   資料位置：bowlingBalls/<uid>/<ballKey>（與主站 index.html 共用同一套）
   權限規則：登入者可寫自己的；bowladmin / 總管理員可寫所有人的。 */
const FB = {
  apiKey: "AIzaSyCKmizSfVR7fJU4DnCkK51hxkxnCNsHg54",
  authDomain: "bowling-team.firebaseapp.com",
  databaseURL: "https://bowling-team-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bowling-team"
};
let fbApp=null, fbAuth=null, fbDb=null;
let me=null;        // 目前登入者 uid
let myBalls={};     // 我擁有的球 {ballKey: {...}}
let customImgs={};  // 上傳的球圖（公開可讀）

/* 與主站 ballKeyOf() 相同規則 */
function ballKeyOf(brand, model){
  return String(brand+'|'+model).toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g,'_')
    .replace(/^_+|_+$/g,'') || 'ball';
}
let CATALOG=null;
function catalogByKey(){
  const map = new Map();
  for(const x of DATA) map.set(ballKeyOf(x.b, x.m), x);
  return map;
}
function imgUrlFor(brand, model, slug){
  const k = ballKeyOf(brand, model);
  const c = customImgs && customImgs[k];
  if(c && c.url) return c.url;
  /* 資料庫內建的真實球照（優先於 OG 規格卡） */
  const map = CATALOG || (CATALOG = catalogByKey());
  const x = map.get(k);
  if(x && x.im) return x.im;
  return ogUrl(slug);
}

async function initFirebase(){
  try{
    const [{initializeApp, getApps}, authMod, dbMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js')
    ]);
    fbApp = getApps().length ? getApps()[0] : initializeApp(FB);
    fbAuth = authMod.getAuth(fbApp);
    fbDb = dbMod.getDatabase(fbApp);
    /* 球圖片公開可讀，未登入也能看 */
    dbMod.onValue(dbMod.ref(fbDb,'bowlingBallImages'), s=>{
      customImgs = s.val()||{};
      renderMyBalls();
      render();
    });
    authMod.onAuthStateChanged(fbAuth, u=>{
      me = u ? u.uid : null;
      myBalls = {};
      if(me){
        dbMod.onValue(dbMod.ref(fbDb,'bowlingBalls/'+me), s=>{
          myBalls = s.val()||{};
          renderMyBalls();
          render();
        });
      } else {
        renderMyBalls();
      }
      render();
    });
  }catch(e){
    console.error('Firebase 初始化失敗', e);
  }
}

function renderMyBalls(){
  const box = $('mychips');
  const lb = $('mylogin'), lo = $('mylogout');
  if(!box || !lb) return;
  if(!me){
    lb.style.display='';
    if(lo) lo.style.display='none';
    $('mycount').textContent='';
    $('mycountModal').textContent='';
    box.innerHTML='<div class="myempty">登入後，這裡會顯示你擁有的球；下方表格也能直接加入或移除。</div>';
    return;
  }
  lb.style.display='none';
  if(lo) lo.style.display='';
  const keys = Object.keys(myBalls);
  const countText = keys.length ? '（' + keys.length + ' 顆）' : '';
  $('mycount').textContent = countText;
  $('mycountModal').textContent = countText;
  if(!keys.length){
    box.innerHTML='<div class="myempty">還沒有球。到下面搜尋球名，按「＋ 加入我的球」。</div>';
    return;
  }
  const map = CATALOG || (CATALOG = catalogByKey());
  box.innerHTML = keys.map(k=>{
    const v = myBalls[k] || {};
    const c = map.get(k);
    const b = v.brand || (c?c.b:'?');
    const m = v.model || (c?c.m:'?');
    const sl = v.slug || (c?c.sl:'');
    return '<span class="mychip" data-k="'+esc(k)+'" data-slug="'+esc(sl)+'" data-brand="'+esc(b)+'" data-model="'+esc(m)+'">'
      + '<span>'+esc(b)+' '+esc(m)+'</span>'
      + '<span class="x" data-remove="'+esc(k)+'" title="移除">✕</span></span>';
  }).join('');
  box.querySelectorAll('.mychip').forEach(ch=>{
    ch.addEventListener('click', ev=>{
      const rk = ev.target.getAttribute('data-remove');
      if(rk){ ev.stopPropagation(); removeMyBall(rk); return; }
      showBallImage(ch.dataset.brand, ch.dataset.model, ch.dataset.slug, imgUrlFor(ch.dataset.brand, ch.dataset.model, ch.dataset.slug));
    });
  });
}

async function addMyBall(key){
  if(!me){ $('mylogin').click(); return; }
  if(!fbDb) return;
  const map = CATALOG || (CATALOG = catalogByKey());
  const x = map.get(key);
  if(!x) return;
  const { ref, set } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
  try{
    await set(ref(fbDb,'bowlingBalls/'+me+'/'+key), {
      brand:x.b, model:x.m, slug:x.sl||'', rg:x.rg||'', df:x.df||'',
      core:x.core||'', cover:x.cs||'', rel:x.rel||'', addedAt:Date.now()
    });
  }catch(e){ alert('加入失敗：' + (e && e.message || e)); }
}
async function removeMyBall(key){
  if(!me || !fbDb) return;
  const { ref, remove } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
  try{
    await remove(ref(fbDb,'bowlingBalls/'+me+'/'+key));
  }catch(e){ alert('移除失敗：' + (e && e.message || e)); }
}

function filtered(){
  const q = $('q').value.trim().toLowerCase();
  const brand = $('brand').value;
  const cover = $('cover').value;
  const core = $('core').value;
  const rgmax = num($('rgmax').value);
  const dfmax = num($('dfmax').value);
  const newonly = $('newonly').checked;
  const mineonly = $('mineonly').checked;
  let out = DATA.filter(x=>{
    if(q && !((x.b+' '+x.m+' '+x.core+' '+x.cs+' '+(x.ct||'')+' '+zhCoverstock(x.cs||'')+' '+zhCoverType(x.cv||'')+' '+zhCoreType(x.ct||'')).toLowerCase().includes(q.toLowerCase()))) return false;
    if(brand && x.b!==brand) return false;
    if(cover && x.cv!==cover) return false;
    if(core && x.ct!==core) return false;
    if(!isNaN(rgmax) && !(num(x.rg)<=rgmax)) return false;
    if(!isNaN(dfmax) && !(num(x.df)<=dfmax)) return false;
    if(newonly && !x.nw) return false;
    if(mineonly && me && !myBalls[ballKeyOf(x.b,x.m)]) return false;
    return true;
  });
  const s = $('sort').value;
  const cmp = {
    smart:(a,b)=>releaseRank(a)-releaseRank(b) || relTs(b.rel)-relTs(a.rel),
    rel:(a,b)=>relTs(b.rel)-relTs(a.rel),
    relAsc:(a,b)=>relTs(a.rel)-relTs(b.rel),
    rg:(a,b)=>num(a.rg)-num(b.rg),
    rgDesc:(a,b)=>num(b.rg)-num(a.rg),
    df:(a,b)=>num(a.df)-num(b.df),
    dfDesc:(a,b)=>num(b.df)-num(a.df),
    brand:(a,b)=>(a.b+a.m).localeCompare(b.b+b.m),
  }[s];
  out.sort(cmp);
  return out;
}

let shown = 150;   /* 一次只渲染 150 列，避免手機記憶體爆掉 */

/* 球名 → 點擊看圖片
   圖片來源優先序：
     1. 使用者上傳到 RTDB bowlingBallImages 的圖（後台或本人上傳）
     2. ReRack 的規格資訊圖 https://rerackbowling.com/og/ball/<slug>
     3. 都沒有 → 顯示「找不到圖片」 */
function ogUrl(slug){ return slug ? 'https://rerackbowling.com/og/ball/'+encodeURIComponent(slug) : ''; }
function ballLink(x){
  const label = esc(x.m);
  if(!x.sl) return '<span class="ballname">'+label+'</span>';
  return '<a href="#" class="ballname" data-slug="'+esc(x.sl)+'" data-brand="'+esc(x.b)+'" data-model="'+esc(x.m)+'">'+label+'</a>';
}

/* 圖片彈窗 */
function showBallImage(brand, model, slug, customUrl){
  const src = customUrl || ogUrl(slug);
  const ov = document.getElementById('imgOverlay');
  document.getElementById('imgTitle').textContent = brand + ' ' + model;
  const img = document.getElementById('imgBig');
  const nf = document.getElementById('imgNotFound');
  nf.style.display='none';
  img.style.display='block';
  img.style.visibility='hidden';           /* 載入完成前先隱藏，避免殘影 */
  img.classList.remove('imgerr');
  img.onload = ()=>{ nf.style.display='none'; img.style.display='block'; img.style.visibility='visible'; };
  img.onerror = ()=>{
    img.style.display='none'; img.style.visibility='visible';
    /* 本地縮圖壞掉 → 退回來源 URL 再試一次 */
    if(src && !img.dataset.fallbackDone && src.indexOf('/ballimg/')>=0){
      const cat = (DATA.find(x=>x.b===brand && x.m===model)||{});
      if(cat && cat.im && cat.im.indexOf('/ballimg/')<0){
        img.dataset.fallbackDone='1';
        showBallImage(brand, model, slug, cat.im);
        return;
      }
    }
    nf.style.display='block';
  };
  if(!src){
    img.style.display='none';
    nf.style.display='block';
  } else {
    img.src = src;
  }
  ov.style.display='flex';
}
function closeBallImage(){ document.getElementById('imgOverlay').style.display='none'; }

/* 球 + 核心並排彈窗 */
function showCoreModal(brand, model, coreSrc){
  const ov = document.getElementById('coreOverlay');
  document.getElementById('coreTitle').textContent = brand + ' ' + model;
  const cat = DATA.find(x=>x.b===brand && x.m===model) || {};
  const ballSrc = cat.im || ogUrl(cat.sl);
  const bi = document.getElementById('coreBallImg');
  const ci = document.getElementById('coreImgBig');
  bi.src = ballSrc || '';
  bi.style.display = ballSrc ? 'block' : 'none';
  ci.src = coreSrc || '';
  ov.style.display='flex';
}
function closeCoreModal(){ document.getElementById('coreOverlay').style.display='none'; }

function render(){
  const rows = filtered();
  $('count').textContent = rows.length + ' 顆符合';
  if(!rows.length){ $('tblwrap').innerHTML = '<div class="empty">沒有符合的球</div>'; return; }
  const isSmart = $('sort').value === 'smart';
  const view = isSmart ? rows : rows.slice(0, shown);
  const buildTable = (items, cls) => {
    let h = '<table><thead><tr><th></th><th>品牌</th><th>型號</th><th>上市</th><th>RG</th><th>Diff</th><th>核心</th><th>外殼</th><th>Finish</th><th>分磅數規格</th><th>核心圖</th><th>我的球</th></tr></thead><tbody>';
    for(const x of items){
      const key = x.b+'|'+x.m;
      const bkey = ballKeyOf(x.b, x.m);
      const owned = !!(me && myBalls[bkey]);
      h += '<tr class="'+(x.nw?'new ':'')+(picked.has(key)?'sel':'')+'">'
        + '<td data-l=""><input type="checkbox" class="pick" data-k="'+esc(key)+'"'+(picked.has(key)?' checked':'')+'></td>'
        + '<td data-l="品牌">'+esc(x.b)+(x.nw?' <span class="badge nw">🔥 新</span>':'')+'</td>'
        + '<td data-l="型號">'+ballLink(x)+(owned?'<span class="mine-badge">我有</span>':'')+'</td>'
        + '<td class="num" data-l="上市">'+esc(zhDate(x.rel))+'</td>'
        + '<td class="num" data-l="RG">'+esc(x.rg||'')+'</td>'
        + '<td class="num" data-l="Diff">'+esc(x.df||'')+'</td>'
        + '<td data-l="核心">'+esc(x.core||'')+(x.ct?' <span class="badge">'+esc(zhCoreType(x.ct))+'</span>':'')+'</td>'
        + '<td data-l="外殼">'+coverCell(x.cs, x.cv)+'</td>'
        + '<td data-l="Finish">'+esc(x.fin||'')+'</td>'
        + '<td data-l="分磅數">'+weightCell(x.w)+'</td>'
        + '<td data-l="核心圖">'+coreCell(x.ci, x.b, x.m)+'</td>'
        + '<td class="mine-td" data-l=""><button type="button" class="btn btn-mine" style="padding:4px 10px;font-size:.78rem" '
        + 'data-mine="'+esc(bkey)+'" data-owned="'+(owned?'1':'0')+'">'+(owned?'✓ 移除':'＋ 加入')+'</button></td>'
        + '</tr>';
    }
    return h+'</tbody></table>';
  };

  let h = '';
  if(isSmart){
    const groups = [[],[],[],[]];
    view.forEach(x=>groups[releaseRank(x)].push(x));
    for(let rank=0;rank<3;rank++){
      if(!groups[rank].length) continue;
      h += '<section class="ball-section"><div class="ball-section-title"><span class="dot"></span>'+esc(releaseGroupLabel(rank,groups[rank].length))+'</div>'+buildTable(groups[rank])+'</section>';
    }
    if(groups[3].length){
      const olderItems = groups[3].slice(0, 300);
      h += '<section class="ball-section older" id="olderSection"><button type="button" class="older-toggle" id="olderToggle" aria-expanded="false"><span>'+esc(releaseGroupLabel(3,groups[3].length))+'</span><span class="arrow">⌄</span></button><div class="older-view">'+buildTable(olderItems);
      if(groups[3].length > olderItems.length){
        h += '<div style="text-align:center;padding:12px"><button class="btn" id="oldermore">再顯示 '+Math.min(300,groups[3].length-olderItems.length)+' 顆（還有 '+(groups[3].length-olderItems.length)+'）</button></div>';
      }
      h += '</div></section>';
    }
  }else{
    h = buildTable(view);
  }
  if(!isSmart && rows.length > shown){
    h += '<div style="text-align:center;padding:14px"><button class="btn" id="more">再顯示 ' +
         Math.min(300, rows.length - shown) + ' 顆（還有 ' + (rows.length - shown) + '）</button></div>';
  }
  $('tblwrap').innerHTML = h;
  const more = $('more');
  if(more) more.onclick = ()=>{ shown += 300; render(); };
  const olderToggle = $('olderToggle');
  if(olderToggle) olderToggle.onclick = ()=>{
    const sec = $('olderSection');
    const open = sec.classList.toggle('open');
    olderToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  const olderMore = $('oldermore');
  if(olderMore) olderMore.onclick = ()=>{
    const viewBox = document.querySelector('#olderSection .older-view');
    const existing = viewBox.querySelectorAll('table').length;
    const fullGroups = filtered().reduce((acc,x)=>{ const r=releaseRank(x); if(r===3) acc.push(x); return acc; },[]);
    const nextStart = existing ? existing * 300 : 300;
    const next = fullGroups.slice(nextStart, nextStart+300);
    if(next.length) viewBox.insertAdjacentHTML('beforeend', buildTable(next));
    const oldBtn = $('oldermore');
    if(oldBtn){
      const remaining = Math.max(0, fullGroups.length-(nextStart+next.length));
      if(remaining) oldBtn.textContent = '再顯示 '+Math.min(300,remaining)+' 顆（還有 '+remaining+'）';
      else oldBtn.remove();
    }
    bindTableControls();
  };
  bindTableControls();
}

function bindTableControls(){
  document.querySelectorAll('#tblwrap .ballname[data-slug]').forEach(a=>{
    a.onclick = (ev)=>{ ev.preventDefault(); showBallImage(a.dataset.brand, a.dataset.model, a.dataset.slug, imgUrlFor(a.dataset.brand, a.dataset.model, a.dataset.slug)); };
  });
  document.querySelectorAll('#tblwrap .core-img').forEach(im=>{
    im.onclick = ()=>{ showCoreModal(im.dataset.cb, im.dataset.cm, im.dataset.core); };
  });
  document.querySelectorAll('#tblwrap [data-mine]').forEach(btn=>{
    btn.onclick = ()=>{
      const k = btn.dataset.mine;
      if(btn.dataset.owned==='1') removeMyBall(k);
      else addMyBall(k);
    };
  });
  document.querySelectorAll('#tblwrap .pick').forEach(cb=>cb.onchange=()=>{
    const k = cb.dataset.k;
    if(cb.checked){ if(picked.size>=3){ cb.checked=false; alert('最多比較 3 顆'); return; } picked.add(k); }
    else picked.delete(k);
    render();
    renderCmp();
  });
}

function renderCmp(){
  const box = $('cmp');
  if(!picked.size){ box.style.display='none'; return; }
  box.style.display='block';
  const arr = DATA.filter(x=>picked.has(x.b+'|'+x.m));
  $('cmpgrid').innerHTML = arr.map(x=>
    '<div class="cmpcard"><b>'+esc(x.b)+'<br>'+esc(x.m)+'</b>'
    + '<div><span class="k">RG</span> <span class="v">'+esc(x.rg||'—')+'</span></div>'
    + '<div><span class="k">Diff</span> <span class="v">'+esc(x.df||'—')+'</span></div>'
    + '<div><span class="k">Int Diff</span> <span class="v">'+esc(x.id||'—')+'</span></div>'
    + '<div><span class="k">核心</span> '+esc(x.core||'—')+(x.ct?'（'+esc(zhCoreType(x.ct))+'）':'')+'</div>'
    + '<div><span class="k">外殼</span> '+coverCell(x.cs, x.cv)+'</div>'
    + '<div><span class="k">Finish</span> '+esc(x.fin||'—')+'</div>'
    + '<div><span class="k">上市</span> '+esc(zhDate(x.rel)||'—')+'</div>'
    + (x.us?'<div><span class="k">USBC</span> '+esc(x.us)+'</div>':'')
    + (x.w?'<div style="margin-top:6px"><span class="k">分磅數</span>'+weightCell(x.w)+'</div>':'')
    + (x.ci?'<div style="margin-top:6px"><span class="k">核心圖</span><br>'+coreCell(x.ci, x.b, x.m)+'</div>':'')
    + '</div>').join('');
}

document.addEventListener('keydown', e=>{
  if(e.key==='Escape'){ closeBallImage(); closeCoreModal(); }
});

['q','brand','cover','core','rgmax','dfmax','newonly','mineonly','sort'].forEach(id=>{
  const el = $(id);
  el.addEventListener('input',()=>{ shown = 150; render(); });
  el.addEventListener('change',()=>{ shown = 150; render(); });
});
$('reset').onclick = ()=>{
  ['q','rgmax','dfmax'].forEach(i=>$(i).value='');
  ['brand','cover','core'].forEach(i=>$(i).value='');
  $('newonly').checked=false;
  $('mineonly').checked=false;
  render();
};
$('cmpclear').onclick = ()=>{ picked.clear(); render(); renderCmp(); };

/* 我的球庫彈出視窗 */
function openMyBallModal(){
  $('myModal').classList.add('open');
  document.body.style.overflow='hidden';
  $('closemine').focus();
}
function closeMyBallModal(){
  $('myModal').classList.remove('open');
  document.body.style.overflow='';
}
$('openmine').onclick = openMyBallModal;
$('closemine').onclick = closeMyBallModal;

/* 登入／登出 */
$('mylogin').onclick = async ()=>{
  if(!fbAuth){
    alert('登入元件載入中，請稍候再試');
    return;
  }
  const { GoogleAuthProvider, signInWithPopup } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
  try{
    await signInWithPopup(fbAuth, new GoogleAuthProvider());
  }catch(e){
    console.warn('登入未完成', e);
  }
};
$('mylogout').onclick = async ()=>{
  if(!fbAuth) return;
  const { signOut } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
  try{ await signOut(fbAuth); }catch(e){ console.warn(e); }
};

render();
renderCmp();
initFirebase();
</script>
</body>
</html>`;

/* 原子寫入：中途被砍掉時不會留下半截 HTML
 * （balls/index.html 是直接部署到線上的頁面）
 */
const writeAtomic = (file, data) => {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
};

writeAtomic(path.join(DIR, 'bowling_compare.html'), html);
/* 同時輸出一份短網址版本 /balls/index.html（GitHub Pages 友善） */
const shortDir = path.join(DIR, '..', 'balls');
fs.mkdirSync(shortDir, { recursive: true });
writeAtomic(path.join(shortDir, 'index.html'), html);
console.log('✅ 短網址版本 → balls/index.html');
console.log(`✅ 比較圖 → scraper/bowling_compare.html（${db.length} 顆）`);
