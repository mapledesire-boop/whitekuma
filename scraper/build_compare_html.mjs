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
import { frontKeyOf } from './ball_key.mjs';
import { primaryImg } from './ball_img.mjs';
import { canonicalBrand } from './brand_canonical.mjs';

const DIR = path.join(process.cwd(), 'scraper');
const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* 品牌名一律正規化（DV8 / KR Strikeforce 的唯一寫法）
 * → 品牌下拉選單不會同時出現 "DV8" 與 "Dv8" */
const brands = [...new Set(db.map(b => canonicalBrand(b.brand)))].sort();
const coverTypes = [...new Set(db.map(b => b.coverType).filter(Boolean))].sort();

/* 本機核心圖縮圖索引 */
const coreLocal = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, 'ball_core_local.json'), 'utf8')); }
  catch { return {}; }
})();
const frontKey = frontKeyOf;

/* 外殼／核心類型中文化
 * 對應：Solid→霧面、Pearl→珍珠、Hybrid→混合、Urethane→優利膠
 * 只替換「完整單字」（避免誤傷型號或品牌名） */
const COVER_ZH = {
  Solid: '霧面',
  Pearl: '珍珠',
  Hybrid: '混合',
  Urethane: '優利膠',
  Polyester: '聚酯纖維',
  Polymer: '聚合物',
  Rubber: '橡膠',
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
  b: canonicalBrand(b.brand), m: b.model, sl: b.slug, rg: b.rg, df: b.differential, id: b.intDiff,
  core: b.core, ct: b.coreType, cs: b.coverstock, cv: b.coverType,
  fin: b.finish, us: b.usbcApproved, im: primaryImg(b.img),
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
/* 外殼欄位：材質維持英文原文，只在後面加一個中文小標籤 */
function coverCell(cs, cv){
  const text = cs || '';
  const badge = cv ? ' <span class="badge type">' + esc(zhCoverType(cv)) + '</span>' : '';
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
/* 材質中文加註：淡色小標籤，只作註解不搶原文 */
.badge.type{background:#f3eef7;color:#6b4b8a;border:1px solid #e2d6ee;font-size:.62rem;padding:1px 6px;vertical-align:1px}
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
   一個磅數一列，桌機與手機共用同一套結構 */
.wt-list{display:flex;flex-direction:column;gap:2px;min-width:200px}
.wt-hd,.wt-row{display:flex;gap:6px;align-items:baseline;white-space:nowrap}
.wt-hd{font-size:.62rem;font-weight:800;color:var(--soft);letter-spacing:.04em;margin-bottom:1px}
.wt-hd span,.wt-row .wt-v{flex:1 1 0;min-width:0;text-align:center;font-variant-numeric:tabular-nums;font-family:ui-monospace,Menlo,monospace}
.wt-hd .wt-lb,.wt-row .wt-lb{flex:none;width:42px;text-align:left;font-family:inherit}
.wt-hd span{font-family:inherit}
.wt-row .wt-lb{font-size:.72rem;font-weight:800;color:var(--ink)}
.wt-row .wt-v{font-size:.74rem;font-weight:700}
.wt-row .wt-v.na{color:#c9bcc6;font-weight:400}
/* 沒有各磅數規格的球 → 一列「通用」（不分磅數的頂層值） */
.wt-row.wt-generic .wt-lb{color:var(--soft);font-weight:700;font-style:italic}
/* 圖片輪播（球 + 核心，可滑動切換） */
.car{position:relative;width:100%;overflow:hidden}
.car-track{display:flex;--i:0;transform:translateX(calc(-1 * var(--i) * 100%));transition:transform .3s ease;touch-action:pan-y}
.car-track.drag{transition:none}
.car-slide{flex:0 0 100%;min-width:0;margin:0;display:flex;flex-direction:column;align-items:center;padding:2px 2px 0}
.car-slide img{width:100%;height:auto;max-height:58vh;object-fit:contain;background:#f6f6f6;border-radius:10px}
.car-slide figcaption{font-size:.76rem;color:var(--soft);text-align:center;margin-top:6px;font-weight:700}
.car-nav{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:10px}
.car-btn{width:42px;height:42px;border-radius:50%;border:none;background:#eee;font-size:1.15rem;font-weight:800;cursor:pointer;line-height:1;color:var(--ink)}
.car-btn:active{background:#ddd}
.car-btn[disabled]{opacity:.35}
.car-dots{display:flex;gap:7px;align-items:center}
.car-dot{width:10px;height:10px;border-radius:50%;background:#ddd;border:none;padding:0;cursor:pointer}
.car-dot.on{background:var(--accent)}
.car-hint{font-size:.68rem;color:var(--soft);text-align:center;margin-top:4px}
.ballname:hover{opacity:.75}
/* 圖片彈窗 */
.imgov{position:fixed;inset:0;background:rgba(0,0,0,.78);display:none;align-items:center;justify-content:center;z-index:9999;padding:16px}
.imgbox{background:#fff;border-radius:16px;padding:14px;max-width:560px;width:100%;max-height:88vh;overflow:auto;position:relative;display:flex;flex-direction:column}
.imgbox h3{flex:none;margin:0 0 10px;font-size:1rem;padding-right:36px}
.imgclose{position:absolute;top:8px;right:8px;width:34px;height:34px;border-radius:50%;border:none;background:#eee;font-size:1.1rem;font-weight:800;cursor:pointer;line-height:1}
.imgclose:hover{background:#ddd}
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
/* 加入我的球庫：選磅數 + 球路（單手／雙手／飛碟），與主站「我的球庫」一致 */
.add-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;z-index:2300;padding:14px}
.add-modal.open{display:flex}
.add-dialog{background:var(--bg);border-radius:18px;width:min(520px,100%);max-height:90vh;overflow:auto;box-shadow:0 12px 40px rgba(0,0,0,.28)}
.add-body{padding:14px 16px}
.add-sec{font-size:.88rem;font-weight:800;margin:0 0 8px}
.add-hint{font-size:.76rem;color:var(--soft);margin-top:8px;line-height:1.5}
.add-opts{display:flex;flex-wrap:wrap;gap:8px}
.add-hands{display:flex;gap:10px}
.add-hands .btn{flex:1;min-height:44px}
.add-foot{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}
.mychip .meta{font-weight:600;opacity:.8;font-size:.74rem}
.mychip.on{background:var(--accent);border-color:var(--accent);color:#fff}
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
  /* 分磅數：手機版縮窄欄位，仍是一個磅數一列 */
  td[data-l="分磅數"]{display:block}
  td[data-l="分磅數"]::before{display:block;margin-bottom:4px}
  .wt-list{min-width:0}
  .wt-hd,.wt-row{gap:4px}
  .wt-hd .wt-lb,.wt-row .wt-lb{width:36px;font-size:.68rem}
  /* 手機版欄位標籤已是「分磅數」，表頭就不再重複寫「磅數」 */
  .wt-hd .wt-lb{visibility:hidden}
  .wt-row .wt-v{font-size:.72rem}
  .car-slide img{max-height:46vh}
}

/* ============================================================
   長輩友善模式（與主站 index.html 同一套）
   ------------------------------------------------------------
   版型軸線：html[data-layout="friendly"]
   - 根字級 16px → 20px。這一頁的 rem 只用在字級，
     所以拉高根字級就能一次把全頁（含 inline style）放大。
   - 高對比配色、按鈕與觸控目標加大、表格行距變寬。
   - 開關與綁定完全共用主站那套：
       settings/friendlyModeEnabled（後台開關）
       members/<uid>/friendlyMode（跟登入帳號走）
     → 主站開了，這一頁也一起變；這裡開了，主站也一起變。
   ============================================================ */
html[data-layout="friendly"]{
  font-size:20px;
  --bg:#FFFFFF;--card:#FFFFFF;--ink:#0A0F1A;--soft:#3D4858;
  --line:#C6CFDC;--accent:#A8104A;--accent2:#6A178F;--radius:20px;
}
html[data-layout="friendly"] body{line-height:1.8}
html[data-layout="friendly"] h1{font-size:1.6rem}
html[data-layout="friendly"] .sub{font-size:1.02rem}
html[data-layout="friendly"] .bar label{font-size:.95rem}
html[data-layout="friendly"] select,
html[data-layout="friendly"] input[type=search]{font-size:1.05rem;min-height:52px;padding:10px 12px}
html[data-layout="friendly"] .chk{font-size:1.02rem;min-height:52px}
html[data-layout="friendly"] .btn{font-size:1.05rem;min-height:52px;padding:10px 18px}
html[data-layout="friendly"] .count{font-size:1rem}
html[data-layout="friendly"] th{font-size:.95rem;padding:12px 10px}
html[data-layout="friendly"] td{font-size:1.02rem;padding:12px 10px}
html[data-layout="friendly"] .badge{font-size:.9rem;padding:3px 9px}
html[data-layout="friendly"] .badge.type{font-size:.85rem;padding:2px 8px}
html[data-layout="friendly"] .cmp h3{font-size:1.15rem}
html[data-layout="friendly"] .cmpcard{font-size:1rem;min-width:190px;padding:12px}
html[data-layout="friendly"] .cmpcard b{font-size:1.05rem}
html[data-layout="friendly"] .cmpcard .k{font-size:.9rem}
html[data-layout="friendly"] .wt-hd{font-size:.9rem}
html[data-layout="friendly"] .wt-row .wt-lb{font-size:1rem;width:64px}
html[data-layout="friendly"] .wt-row .wt-v{font-size:1.02rem}
html[data-layout="friendly"] .wt-hd .wt-lb{width:64px}
html[data-layout="friendly"] .pick{width:28px;height:28px}
html[data-layout="friendly"] .car-btn{width:56px;height:56px;font-size:1.5rem}
html[data-layout="friendly"] .car-dot{width:16px;height:16px}
html[data-layout="friendly"] .car-hint{font-size:.92rem}
html[data-layout="friendly"] .car-slide figcaption{font-size:.98rem}
html[data-layout="friendly"] .imgclose{width:44px;height:44px;font-size:1.35rem}
html[data-layout="friendly"] .imgnote{font-size:.95rem}
html[data-layout="friendly"] .myhead h2{font-size:1.25rem}
html[data-layout="friendly"] .mychip{font-size:1rem;min-height:48px;padding:9px 14px}
html[data-layout="friendly"] .mine-badge{font-size:.88rem}
html[data-layout="friendly"] .myempty{font-size:1rem}
html[data-layout="friendly"] .add-sec{font-size:1.05rem}
html[data-layout="friendly"] .add-hint{font-size:.95rem}
html[data-layout="friendly"] .ball-section-title{font-size:1.1rem}
html[data-layout="friendly"] .older-toggle{font-size:1.05rem;min-height:60px}
html[data-layout="friendly"] .btn-mine{font-size:1rem;min-height:48px}
/* 切換卡（頁面最下方） */
.friendly-toggle-card{
  margin:34px 0 8px;padding:20px 18px;text-align:center;
  border:2px dashed var(--line);border-radius:var(--radius);background:#fff;
}
.friendly-toggle-title{font-size:1.05rem;font-weight:900;margin-bottom:4px;display:flex;align-items:center;justify-content:center;gap:7px;flex-wrap:wrap}
.friendly-toggle-desc{font-size:.9rem;color:var(--soft);line-height:1.6;margin-bottom:12px}
.friendly-toggle-btn{
  display:inline-flex;align-items:center;gap:8px;min-height:52px;padding:12px 24px;
  border-radius:14px;border:2px solid var(--accent2);background:var(--accent2);color:#fff;
  font-size:1.05rem;font-weight:800;cursor:pointer;
}
.friendly-toggle-btn:disabled{opacity:.45;cursor:not-allowed}
.friendly-toggle-state{font-size:.9rem;color:var(--soft);margin-top:10px;font-weight:700}
.friendly-toggle-state.on{color:var(--ok)}
.friendly-toggle-locked{display:none;font-size:.95rem;color:var(--soft);margin-top:10px;line-height:1.6}
.friendly-toggle-locked.show{display:block}
@media (max-width:720px){
  html[data-layout="friendly"] .wt-hd .wt-lb,
  html[data-layout="friendly"] .wt-row .wt-lb{width:74px}
  html[data-layout="friendly"] td::before{font-size:.92rem;min-width:92px}
  html[data-layout="friendly"] td.mine-td .btn-mine{width:100%;min-height:52px;font-size:1.05rem}
  html[data-layout="friendly"] .car-slide img{max-height:46vh}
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

<!-- 加入我的球庫：選磅數 + 球路（與主站「我的球庫」一致） -->
<div class="add-modal" id="addModal" onclick="if(event.target===this)closeAddModal()">
  <div class="add-dialog" role="dialog" aria-modal="true" aria-labelledby="addTitle">
    <div class="mybox">
      <div class="myhead">
        <h2 id="addTitle">加入我的球庫</h2>
        <button type="button" class="my-dialog-close" onclick="closeAddModal()" aria-label="關閉">✕</button>
      </div>
      <div class="add-body">
        <div class="add-sec">⚖️ 磅數 <span style="color:var(--soft);font-weight:400;font-size:.78rem;">（必選，不同磅數規格不同）</span></div>
        <div class="add-opts" id="addWeightBox"></div>
        <div class="add-hint" id="addWeightHint"></div>
        <div class="add-sec" style="margin-top:16px;">🖐️ 球路 <span style="color:var(--soft);font-weight:400;font-size:.78rem;">（必選）</span></div>
        <div class="add-hands" id="addHandBox">
          <button type="button" class="btn" data-hand="one" onclick="pickAddHand('one')">✋ 單手</button>
          <button type="button" class="btn" data-hand="two" onclick="pickAddHand('two')">🖐️ 雙手</button>
          <button type="button" class="btn" data-hand="fly" onclick="pickAddHand('fly')">🥏 飛碟</button>
        </div>
        <div class="add-sec" style="margin-top:16px;">📐 自訂參數 <span style="color:var(--soft);font-weight:400;font-size:.78rem;">（選填，留空用官方規格）</span></div>
        <div class="add-opts">
          <input type="text" id="addRgInput" inputmode="decimal" placeholder="RG" style="flex:1;min-width:80px;min-height:42px;padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;font-size:.9rem;">
          <input type="text" id="addDiffInput" inputmode="decimal" placeholder="Diff" style="flex:1;min-width:80px;min-height:42px;padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;font-size:.9rem;">
          <input type="text" id="addMbDiffInput" inputmode="decimal" placeholder="MB Diff" style="flex:1;min-width:80px;min-height:42px;padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;font-size:.9rem;">
        </div>
        <div class="add-sec" style="margin-top:14px;">🏷️ 備註 <span style="color:var(--soft);font-weight:400;font-size:.78rem;">（選填）</span></div>
        <input type="text" id="addNoteInput" placeholder="例：左手用／換過底板" style="width:100%;min-height:42px;padding:8px 10px;border:1.5px solid var(--line);border-radius:10px;font-size:.9rem;">
        <div class="add-hint" id="addDuplicateHint" style="color:#b35c00;display:none;margin-top:10px;"></div>
        <div class="add-foot">
          <button type="button" class="btn" onclick="closeAddModal()">取消</button>
          <button type="button" class="btn btn-primary" id="addConfirmBtn" onclick="confirmAddBall()" disabled>請先選磅數與球路</button>
        </div>
      </div>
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

<!-- 長輩友善模式切換（頁面最下方）
     與主站同一套開關與綁定：
       - settings/friendlyModeEnabled：後台有開放才切得進來
       - members/<uid>/friendlyMode：跟登入帳號走，所有裝置一致
     所以主站開了，這一頁也一起變；這裡開了，主站也一起變。 -->
<div class="friendly-toggle-card" id="friendlyToggleCard">
  <div class="friendly-toggle-title">👓 長輩友善模式</div>
  <div class="friendly-toggle-desc">
    字體放大、對比提高、按鈕加大，專為看不清楚螢幕的使用者設計。<br>
    開啟後會跟著你的登入帳號走，所有裝置都一樣。
  </div>
  <button type="button" class="friendly-toggle-btn" id="friendlyToggleBtn" onclick="toggleFriendlyMode()">
    <span id="friendlyToggleBtnIcon">🔍</span>
    <span id="friendlyToggleBtnText">開啟友善模式</span>
  </button>
  <div class="friendly-toggle-state" id="friendlyToggleState"></div>
  <div class="friendly-toggle-locked" id="friendlyToggleLocked"></div>
</div>

<!-- 球 + 核心 輪播彈窗（可滑動切換） -->
<div class="imgov" id="imgOverlay" onclick="if(event.target===this)closeBallImage()">
  <div class="imgbox" style="max-width:560px">
    <button class="imgclose" onclick="closeBallImage()" aria-label="關閉">✕</button>
    <h3 id="imgTitle">球</h3>
    <div class="car" id="car">
      <div class="car-track" id="carTrack"></div>
    </div>
    <div class="imgnf" id="imgNotFound" style="display:none">
      <span class="big">🖼️</span>
      找不到圖片
      <div class="imgnote">這顆球目前沒有可用的圖片，可以到「我的球庫」上傳一張</div>
    </div>
    <div class="car-nav" id="carNav" style="display:none">
      <button class="car-btn" id="carPrev" aria-label="上一張">‹</button>
      <div class="car-dots" id="carDots"></div>
      <button class="car-btn" id="carNext" aria-label="下一張">›</button>
    </div>
    <div class="car-hint" id="carHint" style="display:none">← 左右滑動切換 →</div>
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
/* ===== 篩選／排序用的 RG 與 Diff =====
 * 表格裡 RG / Diff 只以「各磅數規格」呈現（不再單獨一欄），
 * 所以篩選與排序也要用「看得到的數字」，否則會出現
 * 「篩 2.50 以下 → 結果裡看不到任何 2.50 的數字」的不一致。
 *
 * 優先取 15 磅（主站「我的球庫」的預設磅數），
 * 沒有 15 磅就取其他有值的磅數（取最大的那個），
 * 整顆球都沒有分磅數資料時才退回頂層的 rg / df。
 */
const DISPLAY_WT_ORDER = ['15','16','14','13'];
function displayRg(x){
  const w = (x && x.w) || null;
  if(w){
    for(const lb of DISPLAY_WT_ORDER){
      if(w[lb] && w[lb].rg) return w[lb].rg;
    }
    const ks = Object.keys(w).sort((a,b)=>Number(b)-Number(a));
    for(const lb of ks){ if(w[lb] && w[lb].rg) return w[lb].rg; }
  }
  return (x && x.rg) || '';
}
function displayDf(x){
  const w = (x && x.w) || null;
  if(w){
    for(const lb of DISPLAY_WT_ORDER){
      if(w[lb] && w[lb].diff) return w[lb].diff;
    }
    const ks = Object.keys(w).sort((a,b)=>Number(b)-Number(a));
    for(const lb of ks){ if(w[lb] && w[lb].diff) return w[lb].diff; }
  }
  return (x && x.df) || '';
}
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
 * 一個磅數一列（桌機與手機共用），省水平空間：
 *   16 磅   2.488   0.048   0.017
 *   15 磅   2.501   0.048   0.016
 *   14 磅   2.518   0.048   0.015
 */
const WT_LBS = ['16','15','14','13'];
/* ===== 分磅數規格：RG / Diff / MB Diff 只在這裡出現 =====
 * 需求（使用者）：RG 與 Diff 不再單獨一欄，
 * 只要保留下面「各磅數」的規格就好。
 *
 * 所以表格不再有獨立的 RG / Diff 欄位（避免同一組數字出現兩次、
 * 而且頂層那組通常是 16 磅的數值，跟分磅數表對不上）。
 *
 * ⚠️ 沒有分磅數資料的球（约 983 顆）不能就這樣變成一片空白，
 *   否則那顆球的 RG / Diff / Int Diff 會整組消失。
 *   → 這類球在這裡補一列「通用」，把頂層的值帶進來。
 *     資料上標示是「不分磅數的通用值」，不會跟分磅數的數字混淆。
 */
function weightCell(x){
  const w = (x && x.w) || null;
  const lbs = (w && Object.keys(w).length) ? WT_LBS.filter(lb => w[lb]) : [];
  const rows = [['RG','rg'],['Diff','diff'],['MB','mbDiff']];

  /* 完全沒有任何規格 → 沒有東西可顯示 */
  const hasTop = !!(x && ((x.rg||'') || (x.df||'') || (x.id||'')));
  if(!lbs.length && !hasTop) return '<span style="color:var(--soft)">—</span>';

  let h = '<div class="wt-list">';
  /* 表頭：欄位名（只出現一次） */
  h += '<div class="wt-hd"><span class="wt-lb">磅數</span>'
     + rows.map(r => '<span>'+r[0]+'</span>').join('') + '</div>';

  if(lbs.length){
    /* 每個磅數一列 */
    for(const lb of lbs){
      h += '<div class="wt-row"><span class="wt-lb">'+lb+' 磅</span>';
      for(const [, key] of rows){
        let v = (w[lb] && w[lb][key]) || '';
        /* ⚠️ MB Diff 的退路：
           有 18 顆球（DV8 Diva 系列、Ebonite Choice 系列…）
           頂層有 Int Diff，但各磅數的 mbDiff 全是空的。
           拿掉獨立的 Int Diff 欄位後，這個值就會整組消失 →
           所以這裡用頂層的 Int Diff 補上（該磅數自己沒值時才用）。 */
        if(!v && key === 'mbDiff' && x.id) v = x.id;
        h += '<span class="wt-v'+(v?'':' na')+'">'+(v?esc(v):'—')+'</span>';
      }
      h += '</div>';
    }
  }else{
    /* 沒有分磅數資料 → 一列「通用」，帶入頂層的 RG / Diff / Int Diff */
    h += '<div class="wt-row wt-generic"><span class="wt-lb" title="這顆球沒有各磅數規格，以下是不分磅數的通用值">通用</span>';
    const vals = [(x.rg||''), (x.df||''), (x.id||'')];
    for(const v of vals){
      h += '<span class="wt-v'+(v?'':' na')+'">'+(v?esc(v):'—')+'</span>';
    }
    h += '</div>';
  }
  h += '</div>';
  return h;
}

/* 核心圖縮圖：不再是獨立欄位，改為點球名／球照即可在輪播裡看到核心圖 */
function coreCell(src, brand, model){
  if(!src) return '';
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

/* ============================================================
   長輩友善模式（與主站 index.html 同一套）
   ------------------------------------------------------------
   三層，彼此獨立（與主站的設計完全一致）：
     1. 版型軸線：html[data-layout="friendly"]
        → 只是外觀與字級，功能與資料流不動
     2. 全域開關：settings/friendlyModeEnabled
        → 後台可開可關。關掉時任何人都切不進友善模式
     3. 個人綁定：members/<uid>/friendlyMode
        → 綁在登入帳號上，同一帳號所有裝置一致
   為什麼放 members/<uid> 而不是 settings？
   規則：members/$uid 的 .write 允許 auth.uid === $uid
   （rules 已允許），所以個人狀態不需要改規則就能寫。
   settings/$key 只有管理員能寫 → 適合放全域開關。
   ============================================================ */
const FRIENDLY_KEY = 'friendly';
const FRIENDLY_TOGGLE_KEY = 'friendlyMode';

const friendlyState = {
  enabled:false,   // 後台有沒有開放
  active:false,    // 這個人現在是不是在友善模式
  ready:false,     // 開關狀態載入了沒
  saving:false
};

/* 套用友善版型（只是換掉 html 的 data-layout，不動任何資料流） */
function applyFriendlyMode(on){
  if(on){
    document.documentElement.setAttribute('data-layout','friendly');
    try{ localStorage.setItem('bw-friendly','1'); }catch(e){}
  }else{
    document.documentElement.removeAttribute('data-layout');
    try{ localStorage.setItem('bw-friendly','0'); }catch(e){}
  }
}
function isFriendlyLayout(){
  return document.documentElement.getAttribute('data-layout') === 'friendly';
}

/* 切換鈕的畫面 */
function renderFriendlyToggle(){
  const btn = document.getElementById('friendlyToggleBtn');
  const icon = document.getElementById('friendlyToggleBtnIcon');
  const text = document.getElementById('friendlyToggleBtnText');
  const state = document.getElementById('friendlyToggleState');
  const locked = document.getElementById('friendlyToggleLocked');
  if(!btn) return;

  /* 後台還沒開放 → 說明清楚為什麼不能切 */
  if(!friendlyState.enabled){
    btn.setAttribute('disabled','disabled');
    btn.style.display='none';
    if(locked){
      locked.classList.add('show');
      locked.innerHTML = '👓 長輩友善模式目前<strong>尚未開放</strong>。<br>請聯絡管理員在後台開啟後再使用。';
    }
    if(state){ state.textContent=''; state.classList.remove('on'); }
    return;
  }

  btn.removeAttribute('disabled');
  btn.style.display='';
  if(locked){ locked.classList.remove('show'); locked.innerHTML=''; }

  if(friendlyState.active){
    icon.textContent='👁️';
    text.textContent='關閉友善模式';
    if(state){
      state.textContent='✅ 已開啟友善模式（跟著你的帳號，所有裝置都一樣）';
      state.classList.add('on');
    }
  }else{
    icon.textContent='🔍';
    text.textContent='開啟友善模式';
    if(state){
      state.textContent = friendlyState.ready && !me
        ? '登入後可開啟（狀態會綁在帳號上）'
        : '目前是標準版型';
      state.classList.remove('on');
    }
  }
}

/* 切換友善模式 */
window.toggleFriendlyMode = async function(){
  if(friendlyState.saving) return;
  if(!friendlyState.enabled){
    alert('友善模式尚未開放，請聯絡管理員');
    return;
  }
  if(!me){ $('mylogin').click(); return; }

  friendlyState.saving = true;
  const next = !friendlyState.active;
  try{
    const { ref, set } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
    await set(ref(fbDb, 'members/'+me+'/'+FRIENDLY_TOGGLE_KEY), next);
    friendlyState.active = next;
    applyFriendlyMode(next);
    renderFriendlyToggle();
  }catch(e){
    console.error(e);
    alert('切換失敗：'+(e && e.message || e));
  }finally{
    friendlyState.saving = false;
  }
};

/* 從 RTDB 讀出全域開關 + 個人綁定 */
function onFriendlyEnabledSnap(val){
  friendlyState.enabled = val === true;
  friendlyState.ready = true;
  if(!friendlyState.enabled){
    /* 後台關了 → 這個人當下要退回標準版型，
       但不清掉他的個人綁定（後台再開時會自動恢復）。 */
    friendlyState.active = false;
    applyFriendlyMode(false);
  }else{
    applyFriendlyMode(friendlyState.active);
  }
  renderFriendlyToggle();
}
function onFriendlyBindingSnap(val){
  friendlyState.active = val === true;
  const effective = friendlyState.active && friendlyState.enabled;
  applyFriendlyMode(effective);
  renderFriendlyToggle();
}

/* 啟動時先套用本機記住的（避免閃爍），再由 RTDB 校正 */
(function initFriendlyLocal(){
  let on = false;
  try{ on = localStorage.getItem('bw-friendly') === '1'; }catch(e){}
  if(on) applyFriendlyMode(true);
})();

/* 與主站 ballKeyOf() 相同規則 */
function ballKeyOf(brand, model){
  return String(brand+'|'+model).toLowerCase()
    .replace(/!q/g,'iq')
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
        /* 長輩友善模式的個人綁定：members/<uid>/friendlyMode */
        dbMod.onValue(dbMod.ref(fbDb,'members/'+me+'/'+FRIENDLY_TOGGLE_KEY), s=>{
          onFriendlyBindingSnap(s.val() === true);
        });
      } else {
        renderMyBalls();
        /* 登出 → 退回標準版型（個人綁定還在 RTDB，只是這台目前不套用） */
        onFriendlyBindingSnap(false);
      }
      render();
    });
    /* 長輩友善模式的後台開關：settings/friendlyModeEnabled（公開可讀） */
    dbMod.onValue(dbMod.ref(fbDb,'settings/friendlyModeEnabled'), s=>{
      onFriendlyEnabledSnap(s.val() === true);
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
    const w = Number(v.weight) || BALL_DEFAULT_WEIGHT;
    const inst = myBallInstanceOf(k);
    const meta = w + ' 磅 · ' + handLabel(v.hand) + (inst>1 ? ' · 第 '+inst+' 顆' : '');
    const note = v.note ? ' · '+v.note : '';
    return '<span class="mychip" data-k="'+esc(k)+'" data-slug="'+esc(sl)+'" data-brand="'+esc(b)+'" data-model="'+esc(m)+'">'
      + '<span>'+esc(b)+' '+esc(m)+'</span>'
      + '<span class="meta">'+esc(meta+note)+'</span>'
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

/* ===== 我的球庫：磅數 / 球路（與主站 index.html 同一套規則）=====
   - key 帶磅數：ballKey@weight（同一款球可有多個磅數各自一列）
   - 球路：one（單手）/ two（雙手）/ fly（飛碟）
   - 加入時必須選磅數 + 球路，參數取自該磅數規格 */
const BALL_DEFAULT_WEIGHT = 15;
const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];
const BALL_HAND_OPTIONS = [
  {v:'one', label:'單手', icon:'✋'},
  {v:'two', label:'雙手', icon:'🖐️'},
  {v:'fly', label:'飛碟', icon:'🥏'},
];
function myBallKeyOf(brand, model, weight, instance){
  const base = ballKeyOf(brand, model) + '@' + (Number(weight) || BALL_DEFAULT_WEIGHT);
  const n = Number(instance) || 1;
  /* ⚠️ 分隔符必須是 Firebase RTDB 合法字元（不能有 . # $ [ ] /），用 ~ */
  return n > 1 ? base + '~' + n : base;
}
function myBallBaseKeyOf(key){ return String(key || '').replace(/~\\d+$/, ''); }
/* Firebase RTDB 的 key 不能含 . # $ [ ] / → 寫入前保險處理 */
function safeRtdbKey(key){ return ['.', '#', '$', '[', ']', '/'].reduce(function(acc,c){ return acc.split(c).join('_'); }, String(key || '')); }
function myBallInstanceOf(key){
  const m = String(key || '').match(/~(\\d+)$/);
  return m ? Number(m[1]) : 1;
}
/* 同一型號可重複加入 → 下一個可用序號 */
function myBallNextInstance(brand, model, weight, existing){
  const all = existing || myBalls || {};
  const base = myBallKeyOf(brand, model, weight);
  let max = 0;
  Object.keys(all).forEach(k=>{
    if(myBallBaseKeyOf(k) !== base) return;
    const n = myBallInstanceOf(k);
    if(n > max) max = n;
  });
  return max + 1;
}
function ballAvailableWeights(x){
  const w = (x && x.w) || null;
  if(w && typeof w === 'object'){
    const ks = Object.keys(w).map(Number).filter(n=>n>0).sort((a,b)=>b-a);
    if(ks.length) return ks;
  }
  return [BALL_DEFAULT_WEIGHT];
}
function ballSpecAtWeight(x, weight){
  const w = String(Number(weight) || BALL_DEFAULT_WEIGHT);
  if(x && x.w && x.w[w]) return x.w[w];
  return {rg:(x&&x.rg)||'', diff:(x&&x.df)||'', mbDiff:''};
}
function handLabel(h){
  const o = BALL_HAND_OPTIONS.find(o=>o.v===h);
  return o ? (o.icon+' '+o.label) : '打法未設定';
}
/* 這個型號我是否已經有（同型號任一磅數都算） */
function ownedWeightKeys(bkey){
  return Object.keys(myBalls||{}).filter(k => k === bkey || k.indexOf(bkey+'@') === 0);
}
/* 同型號總顆數（用來提示「你已經有 N 顆」） */
function ownedModelCount(bkey){
  return Object.keys(myBalls||{}).filter(k => String(k).split('@')[0] === bkey).length;
}

async function addMyBall(key){
  if(!me){ $('mylogin').click(); return; }
  if(!fbDb) return;
  const map = CATALOG || (CATALOG = catalogByKey());
  const x = map.get(key);
  if(!x) return;
  /* 第一階段：選磅數 + 球路 */
  const draft = { x:x, key:key, weight:0, hand:'' };
  window._addDraft = draft;
  /* 自訂參數 / 備註清空 */
  ['addRgInput','addDiffInput','addMbDiffInput','addNoteInput'].forEach(id=>{
    const el = $(id); if(el) el.value='';
  });
  syncAddDuplicateHint();
  const t = $('addTitle');
  if(t) t.textContent = '加入：' + x.b + ' ' + x.m;
  const avail = ballAvailableWeights(x);
  const opts = avail.length > 1 ? avail : BALL_WEIGHT_OPTIONS;
  const wBox = $('addWeightBox');
  if(wBox){
    wBox.innerHTML = opts.map(w=>{
      const spec = ballSpecAtWeight(x, w);
      const label = w + ' 磅' + (spec && spec.rg ? '（RG ' + spec.rg + '）' : '');
      return '<button type="button" class="btn" data-weight="'+w+'" onclick="pickAddWeight('+w+')">'+esc(label)+'</button>';
    }).join('');
  }
  const wHint = $('addWeightHint');
  if(wHint){
    wHint.textContent = avail.length > 1
      ? '這款球有 ' + avail.join('/') + ' 磅的不同規格，請選你實際使用的磅數。'
      : '這款球沒有分別的磅數規格資料，將以 15 磅登錄。';
  }
  (document.querySelectorAll('#addHandBox [data-hand]')||[]).forEach(b=>{
    b.style.background=''; b.style.color=''; b.style.fontWeight=''; b.style.borderWidth='';
  });
  const cb = $('addConfirmBtn');
  if(cb){ cb.disabled=true; cb.style.opacity='.5'; cb.textContent='請先選磅數與球路'; }
  $('addModal').classList.add('open');
  document.body.style.overflow='hidden';
}
function syncAddDuplicateHint(){
  const d = window._addDraft;
  const box = $('addDuplicateHint');
  if(!box) return;
  if(!d){ box.style.display='none'; box.textContent=''; return; }
  const n = ownedModelCount(d.key);
  if(n>0){
    box.style.display='block';
    box.textContent = '🔁 你已經有 '+n+' 顆「'+d.x.b+' '+d.x.m+'」，這次會再加入第 '+(n+1)+' 顆（可設不同參數與備註）。';
  }else{
    box.style.display='none'; box.textContent='';
  }
}
function closeAddModal(){
  const m = $('addModal');
  if(m) m.classList.remove('open');
  document.body.style.overflow='';
  window._addDraft = null;
}
function pickAddWeight(w){
  const d = window._addDraft;
  if(!d) return;
  d.weight = Number(w) || BALL_DEFAULT_WEIGHT;
  document.querySelectorAll('#addWeightBox [data-weight]').forEach(b=>{
    const on = Number(b.dataset.weight) === d.weight;
    b.style.background = on ? 'var(--accent)' : '';
    b.style.color = on ? '#fff' : '';
    b.style.fontWeight = on ? '800' : '';
    b.style.borderColor = on ? 'var(--accent)' : '';
  });
  syncAddDuplicateHint();
  syncAddConfirm();
}
function pickAddHand(hand){
  const d = window._addDraft;
  if(!d) return;
  d.hand = (hand==='two'||hand==='fly') ? hand : 'one';
  document.querySelectorAll('#addHandBox [data-hand]').forEach(b=>{
    const on = b.dataset.hand === d.hand;
    b.style.background = on ? 'var(--accent)' : '';
    b.style.color = on ? '#fff' : '';
    b.style.fontWeight = on ? '800' : '';
    b.style.borderWidth = on ? '2px' : '';
  });
  syncAddConfirm();
}
function syncAddConfirm(){
  const d = window._addDraft;
  const cb = $('addConfirmBtn');
  if(!d || !cb) return;
  const ok = !!d.weight && !!d.hand;
  cb.disabled = !ok;
  cb.style.opacity = ok ? '1' : '.5';
  cb.textContent = ok ? '加入球庫' : '請先選磅數與球路';
}
/* 第二階段：確認加入 */
async function confirmAddBall(){
  if(!me){ $('mylogin').click(); return; }
  const d = window._addDraft;
  if(!d || !d.weight || !d.hand){ alert('請先選磅數與球路'); return; }
  const x = d.x;
  const spec = ballSpecAtWeight(x, d.weight);
  /* 同一型號可重複加入 → key 加 #N 序號 */
  const instance = myBallNextInstance(x.b, x.m, d.weight, myBalls||{});
  const key = myBallKeyOf(x.b, x.m, d.weight, instance);
  const rgIn = (($('addRgInput')||{}).value||'').trim();
  const dfIn = (($('addDiffInput')||{}).value||'').trim();
  const mbIn = (($('addMbDiffInput')||{}).value||'').trim();
  const ntIn = (($('addNoteInput')||{}).value||'').trim();
  const { ref, set } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
  try{
    await set(ref(fbDb,'bowlingBalls/'+me+'/'+safeRtdbKey(key)), {
      brand:x.b, model:x.m, slug:x.sl||'',
      weight:d.weight, hand:d.hand,
      rg:rgIn||spec.rg||'', df:dfIn||spec.diff||'', mbDiff:mbIn||spec.mbDiff||'',
      core:x.core||'', cover:x.cs||'', rel:x.rel||'', img:x.im||'',
      instance:instance, note:ntIn,
      addedAt:Date.now()
    });
    closeAddModal();
    render();
  }catch(e){ alert('加入失敗：' + (e && e.message || e)); }
}
async function removeMyBall(key){
  if(!me || !fbDb) return;
  const { ref, remove } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
  try{
    await remove(ref(fbDb,'bowlingBalls/'+me+'/'+safeRtdbKey(key)));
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
    /* 搜尋含中英文材質名（zhCoverstock / zhCoverType / zhCoreType），
       所以打「珍珠」「優利膠」「對稱核心」或英文都找得到 */
    if(q && !((x.b+' '+x.m+' '+x.core+' '+x.cs+' '+(x.ct||'')+' '+zhCoverstock(x.cs||'')+' '+zhCoverType(x.cv||'')+' '+zhCoreType(x.ct||'')).toLowerCase().includes(q.toLowerCase()))) return false;
    if(brand && x.b!==brand) return false;
    if(cover && x.cv!==cover) return false;
    if(core && x.ct!==core) return false;
    if(!isNaN(rgmax) && !(num(displayRg(x))<=rgmax)) return false;
    if(!isNaN(dfmax) && !(num(displayDf(x))<=dfmax)) return false;
    if(newonly && !x.nw) return false;
    if(mineonly && me && ownedWeightKeys(ballKeyOf(x.b,x.m)).length===0) return false;
    return true;
  });
  const s = $('sort').value;
  const cmp = {
    smart:(a,b)=>releaseRank(a)-releaseRank(b) || relTs(b.rel)-relTs(a.rel),
    rel:(a,b)=>relTs(b.rel)-relTs(a.rel),
    relAsc:(a,b)=>relTs(a.rel)-relTs(b.rel),
    rg:(a,b)=>num(displayRg(a))-num(displayRg(b)),
    rgDesc:(a,b)=>num(displayRg(b))-num(displayRg(a)),
    df:(a,b)=>num(displayDf(a))-num(displayDf(b)),
    dfDesc:(a,b)=>num(displayDf(b))-num(displayDf(a)),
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
  if(!x.sl && !x.ci) return '<span class="ballname">'+label+'</span>';
  return '<a href="#" class="ballname" data-slug="'+esc(x.sl||'')+'" data-brand="'+esc(x.b)+'" '
       + 'data-model="'+esc(x.m)+'" data-core="'+esc(x.ci||'')+'">'+label+'</a>';
}

/* ===== 圖片輪播彈窗：球照 + 核心圖 =====
 * 一個彈窗裡放多張：球照（可含使用者上傳圖）、核心圖。
 * 可用左右按鈕、圓點、或手指滑動切換。
 */
let CAR = { slides: [], i: 0 };

function buildCarousel(slides, title){
  const track = document.getElementById('carTrack');
  const nav = document.getElementById('carNav');
  const dots = document.getElementById('carDots');
  const nf = document.getElementById('imgNotFound');
  const hint = document.getElementById('carHint');

  CAR = { slides, i: 0 };
  document.getElementById('imgTitle').textContent = title;

  if(!slides.length){
    track.innerHTML = '';
    nav.style.display='none';
    hint.style.display='none';
    nf.style.display='block';
    return;
  }
  nf.style.display='none';

  track.innerHTML = slides.map((s,idx)=>
    '<figure class="car-slide"><img src="'+esc(s.src)+'" alt="'+esc(s.label)+'" '
    + 'data-ci="'+idx+'"><figcaption>'+esc(s.label)+'</figcaption></figure>'
  ).join('');

  dots.innerHTML = slides.map((s,idx)=>
    '<button class="car-dot'+(idx===0?' on':'')+'" data-i="'+idx+'" aria-label="'+esc(s.label)+'"></button>'
  ).join('');

  const multi = slides.length > 1;
  nav.style.display = multi ? 'flex' : 'none';
  hint.style.display = multi ? 'block' : 'none';

  setCar(0);
}

function setCar(i){
  const slides = CAR.slides;
  if(!slides.length) return;
  CAR.i = (i + slides.length) % slides.length;
  const track = document.getElementById('carTrack');
  track.style.setProperty('--i', CAR.i);
  document.querySelectorAll('#carDots .car-dot').forEach(d=>{
    d.classList.toggle('on', Number(d.dataset.i) === CAR.i);
  });
  document.getElementById('carPrev').disabled = slides.length < 2;
  document.getElementById('carNext').disabled = slides.length < 2;
}

/* 圖片彈窗：球 + 核心 合併成一個輪播 */
function showBallImage(brand, model, slug, customUrl, coreSrc){
  const ov = document.getElementById('imgOverlay');
  const cat = DATA.find(x=>x.b===brand && x.m===model) || {};
  const ballSrc = customUrl || cat.im || ogUrl(slug);
  const slides = [];
  if(ballSrc) slides.push({src: ballSrc, label: '球'});
  if(coreSrc) slides.push({src: coreSrc, label: '核心'});
  buildCarousel(slides, brand + ' ' + model);
  ov.style.display='flex';
}
function closeBallImage(){ document.getElementById('imgOverlay').style.display='none'; }

function render(){
  const rows = filtered();
  $('count').textContent = rows.length + ' 顆符合';
  if(!rows.length){ $('tblwrap').innerHTML = '<div class="empty">沒有符合的球</div>'; return; }
  const isSmart = $('sort').value === 'smart';
  const view = isSmart ? rows : rows.slice(0, shown);
  const buildTable = (items, cls) => {
    /* RG / Diff 不再單獨一欄 → 只留在「分磅數規格」裡 */
    let h = '<table><thead><tr><th></th><th>品牌</th><th>型號</th><th>上市</th><th>核心</th><th>外殼</th><th>Finish</th><th>分磅數規格</th><th>我的球</th></tr></thead><tbody>';
    for(const x of items){
      const key = x.b+'|'+x.m;
      const bkey = ballKeyOf(x.b, x.m);
      const ownedKeys = me ? ownedWeightKeys(bkey) : [];
      const owned = ownedKeys.length > 0;
      const ownedLabel = owned ? '＋ 再加入 ('+ownedKeys.length+')' : '＋ 加入';
      h += '<tr class="'+(x.nw?'new ':'')+(picked.has(key)?'sel':'')+'">'
        + '<td data-l=""><input type="checkbox" class="pick" data-k="'+esc(key)+'"'+(picked.has(key)?' checked':'')+'></td>'
        + '<td data-l="品牌">'+esc(x.b)+(x.nw?' <span class="badge nw">🔥 新</span>':'')+'</td>'
        + '<td data-l="型號">'+ballLink(x)+(owned?'<span class="mine-badge">我有</span>':'')+'</td>'
        + '<td class="num" data-l="上市">'+esc(zhDate(x.rel))+'</td>'
        + '<td data-l="核心">'+esc(x.core||'')+(x.ct?' <span class="badge type">'+esc(zhCoreType(x.ct))+'</span>':'')+'</td>'
        + '<td data-l="外殼">'+coverCell(x.cs, x.cv)+'</td>'
        + '<td data-l="Finish">'+esc(x.fin||'')+'</td>'
        + '<td data-l="分磅數">'+weightCell(x)+'</td>'
        + '<td class="mine-td" data-l=""><button type="button" class="btn btn-mine" style="padding:4px 10px;font-size:.78rem" '
        + 'title="'+(owned?'已擁有，可再加入第 '+(ownedKeys.length+1)+' 顆（自訂參數與備註）':'加入我的球庫（選擇磅數與球路）')+'" '
        + 'data-mine="'+esc(bkey)+'" data-owned="'+(owned?'1':'0')+'">'+ownedLabel+'</button></td>'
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
    a.onclick = (ev)=>{ ev.preventDefault(); showBallImage(a.dataset.brand, a.dataset.model, a.dataset.slug, imgUrlFor(a.dataset.brand, a.dataset.model, a.dataset.slug), a.dataset.core); };
  });
  document.querySelectorAll('#tblwrap [data-mine]').forEach(btn=>{
    btn.onclick = ()=>{
      const k = btn.dataset.mine;
      /* 不論是否已擁有，都走加入流程（可再加入第 2、3 顆） */
      addMyBall(k);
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
    /* RG / Diff / Int Diff 只以「各磅數規格」呈現，與表格一致 */
    + '<div style="margin-top:6px"><span class="k">分磅數規格</span>'+weightCell(x)+'</div>'
    + '<div><span class="k">核心</span> '+esc(x.core||'—')+(x.ct?'（'+esc(zhCoreType(x.ct))+'）':'')+'</div>'
    + '<div><span class="k">外殼</span> '+coverCell(x.cs, x.cv)+'</div>'
    + '<div><span class="k">Finish</span> '+esc(x.fin||'—')+'</div>'
    + '<div><span class="k">上市</span> '+esc(zhDate(x.rel)||'—')+'</div>'
    + (x.us?'<div><span class="k">USBC</span> '+esc(x.us)+'</div>':'')
    + (x.ci?'<div style="margin-top:6px"><span class="k">核心圖</span><br>'
        +'<a href="#" class="core-open" data-b="'+esc(x.b)+'" data-m="'+esc(x.m)+'" data-sl="'+esc(x.sl||'')+'" '
        +'data-core="'+esc(x.ci)+'"><img class="core-img" loading="lazy" src="'+esc(x.ci)+'" '
        +'alt="'+esc(x.b+' '+x.m)+' 核心圖"></a></div>':'')
    + '</div>').join('');
}

document.addEventListener('keydown', e=>{
  if(e.key==='Escape'){ closeBallImage(); }
  else if(e.key==='ArrowLeft'){ setCar(CAR.i-1); }
  else if(e.key==='ArrowRight'){ setCar(CAR.i+1); }
});

/* ===== 輪播互動：按鈕 / 圓點 / 手指滑動 ===== */
$('carPrev').onclick = ()=> setCar(CAR.i-1);
$('carNext').onclick = ()=> setCar(CAR.i+1);
document.getElementById('carDots').addEventListener('click', e=>{
  const d = e.target.closest('.car-dot');
  if(d) setCar(Number(d.dataset.i));
});
(function initSwipe(){
  const car = document.getElementById('car');
  const track = document.getElementById('carTrack');
  let x0 = null, y0 = null, moved = false;
  const onStart = e=>{
    const t = e.touches ? e.touches[0] : e;
    x0 = t.clientX; y0 = t.clientY; moved = false;
    track.classList.add('drag');
  };
  const onMove = e=>{
    if(x0===null) return;
    const t = e.touches ? e.touches[0] : e;
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if(Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)){ moved = true; }
  };
  const onEnd = e=>{
    track.classList.remove('drag');
    if(x0===null) return;
    const t = (e.changedTouches ? e.changedTouches[0] : e);
    const dx = t.clientX - x0;
    if(Math.abs(dx) > 45){
      setCar(CAR.i + (dx < 0 ? 1 : -1));
    }
    x0 = null; y0 = null;
  };
  car.addEventListener('touchstart', onStart, {passive:true});
  car.addEventListener('touchmove', onMove, {passive:true});
  car.addEventListener('touchend', onEnd, {passive:true});
  car.addEventListener('mousedown', onStart);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onEnd);
})();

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

/* 比較卡裡的核心圖：點擊也開輪播 */
document.addEventListener('click', e=>{
  const a = e.target.closest('.core-open');
  if(!a) return;
  e.preventDefault();
  showBallImage(a.dataset.b, a.dataset.m, a.dataset.sl,
    imgUrlFor(a.dataset.b, a.dataset.m, a.dataset.sl), a.dataset.core);
});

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
