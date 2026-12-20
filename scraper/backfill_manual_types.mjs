/* 補齊 coverType / coreType 缺口（人工查證）
 *
 * 背景：enrich_cover_core_types.mjs 的自動來源（ReRack / bowwwl / 123Bowl /
 * PBA / ABS / 品牌官網）都覆蓋不到最後一批冷門／已停產球款：
 *   - Columbia 300 官方站只給 Coverstock 文字，沒有「Cover Type」欄
 *   - bowwwl 沒有 Ebonite／Storm／Track 這幾顆的球頁
 *   - 123Bowl 少數球款頁面存在但 JSON-LD 沒有完整欄位
 * 所以這裡用「人工逐顆查證過的官方／可靠來源」寫入 .manual_types.json，
 * 每筆都附 source 說明依據，方便日後稽核。
 *
 * 產出的 .manual_types.json 會被 enrich_cover_core_types.mjs 讀取，
 * 優先於其他自動來源。
 *
 * 用法：node scraper/backfill_manual_types.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const file = path.join(DIR, '.manual_types.json');

/* ── 已人工查證的覆寫值 ──
 * 每筆：{ coverType?, coreType?, source: '依據' } */
const MANUAL = {
  /* ── Columbia 300 ── */
  'columbia-300-scout': {
    coreType: 'Symmetric',
    source: "Columbia 300 官方頁 Coverstock 'Reactive Pearl'、Core '3-Piece'（3-piece 對稱核心，無質量偏置）",
  },
  'columbia-300-deep-freeze': {
    coverType: 'Pearl',
    coreType: 'Symmetric',
    source: "Columbia 300 官方頁 Coverstock 'New Era Reactive'；bowwwl 球頁 Type 欄 'Pearl Reactive'、Core Type 'Symmetric'、Coverstock 'New Era Pearl Coverstock'",
  },
  'columbia-300-eruption-pro': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Symmetric'、Coverstock 'CR300 (Clean Reaction 300) Coverstock'",
  },
  'columbia-300-burst': {
    coverType: 'Pearl',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Pearl Reactive'、Core Type 'Symmetric'、Coverstock 'New Era Pearl Coverstock'",
  },
  'columbia-300-outburst': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Symmetric'、Coverstock 'New Era Plus Coverstock'",
  },
  'columbia-300-full-swing': {
    coverType: 'Solid',
    coreType: 'Asymmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Asymmetric'、Coverstock 'Full Tilt 5.0 Solid Coverstock'；官方核心 'Mass Bias Full Swing Asymmetric'",
  },
  'columbia-300-sharp-noize': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Symmetric'、Coverstock '300 Reactive Plus Coverstock'",
  },
  'columbia-300-total-bedlam': {
    coverType: 'Solid',
    coreType: 'Asymmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Asymmetric'、Coverstock 'Full Tilt 6.0 Solid Coverstock'；官方內文 'asymmetrical Bedlam Version 2.0 core'",
  },
  'columbia-300-noize': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Symmetric'、Coverstock 'New Era Solid Coverstock'",
  },
  'columbia-300-epx-t1': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "bowwwl 球頁 Type 欄 'Solid Reactive'、Core Type 'Symmetric'、Coverstock 'Catalyst Coverstock'；官方 Coverstock 欄 'Epoxy'",
  },

  /* ── Ebonite ── */
  'ebonite-honor': {
    coverType: 'Hybrid',
    coreType: 'Asymmetric',
    source: "Ebonite 官方頁導言 'Proven Core. Strong Hybrid Cover.'（RCH 5.0 為混合材質）；核心 'CB-2 Asymmetric'、Mass Bias 0.017",
  },
  'ebonite-curve-ball': {
    coverType: 'Solid',
    coreType: 'Symmetric',
    source: "cheapbowlingballs retired-balls/curve-ball.html 'Coverstock: GB 11.7 / Cover Type: Solid Reactive / Core Type: Symmetric'；123Bowl 'Core: 2-piece Symmetrical'",
  },
  'ebonite-hard-ball': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece Symmetrical'、Coverstock GB 10.7；Ebonite 官方頁 Core: Lightbulb",
  },
  'ebonite-game-on': {
    coreType: 'Asymmetric',
    source: "123Bowl 規格表 Core 'EMP-1 Mass Bias Core'（有質量偏置 → 非對稱）",
  },

  'ebonite-game-plan': {
    coreType: 'Asymmetric',
    source: "123Bowl 規格表 Core '2-piece Asymmetrical'、內文 'EMP-1 Mass Bias Core'",
  },
  'ebonite-lane-breaker': {
    coreType: 'Asymmetric',
    source: "123Bowl 規格表 Core '2-piece Asymmetrical'、內文 'all new EMP1 core design'",
  },

  /* ── Track ── */
  /* ── Track（官方 trackbowling.com + 123Bowl / ballreviews） ── */
  'track-desert-heat': {
    coverType: 'Pearl',
    coreType: 'Symmetric',
    source: "Track 官方頁 Coverstock 'Power Plus EX Reactive'；官方內文 'the high-luster polished, pearlized Power Plus EX reactive'；官方 Core 'Modified Tri-Core Technology'（無質量偏置）",
  },
  'track-rule-gp2': {
    coverType: 'Solid',
    coreType: 'Asymmetric',
    source: "Track 官方頁 Coverstock 'Goo Particle'（particle → Solid）、Core 'Morpheus Rev-Lever'；官方內文 'added the high-volume Rev-Lever attachment … for strong mass bias'（有質量偏置 → 非對稱）",
  },
  'track-xception': {
    coverType: 'Solid',
    coreType: 'Asymmetric',
    source: "Track 官方頁 Coverstock 'Goo-LS'；bowwwl Track 材質對照 'Goo-LS → Solid Reactive'；ballreviews 'Morpheus 2.0 rev lever core'（Rev-Lever 有質量偏置 → 非對稱）",
  },
  'track-kinetic-energy': {
    coverType: 'Solid',
    coreType: 'Asymmetric',
    source: "Track 官方頁內文 'wrapped an all new UMP GEN 2 coverstock'（UMP Gen 2 非珍珠版；原版 Kinetic 的 UMP GEN 1 = Reactive Solid）；ballreviews 'Cover Stock: UMP 2 - Reactive'；123Bowl Core '2-piece Asymmetrical'",
  },
  'track-animal': {
    coreType: 'Asymmetric',
    source: "123Bowl 規格表 Core '2-piece Asymmetrical'",
  },
  'track-blue-heat': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'track-xception-5-0': {
    coreType: 'Asymmetric',
    source: "123Bowl 規格表 Core 'Morpheus 2.0 Asymmetrical'",
  },

  /* ── 聚酯（Polyester）透明球 ── */
  'storm-clear-pink-pwba': {
    coverType: 'Polyester',
    source: "Storm 官方頁 / Storm Clear 系列為透明聚酯（Polyester）外殼；coverstock 原文 'Poly Clear'",
  },
  'roto-grip-jester-clear-polyester': {
    coverType: 'Polyester',
    source: "Roto Grip 官方頁 Jester Clear Polyester 為透明聚酯外殼；coverstock 原文 'Clear Poly'",
  },

  /* ── PRO-am（ABS 集團旗下日本品牌，官方站 absbowling.co.jp/product-category/05pro-am/）
   * 官方規格表的 InterDiff 欄寫法是核心對稱性的線索：
   *   「対称コア（0.000）」→ 明確對稱核心
   *   「対象コア（0.000）」→ InterDiff 為 0 → 對稱核心
   *   「12P 0.008」→ InterDiff 非 0 → 核心有質量偏置 → 非對稱
   * ── */
  'pro-am-flex-zone': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 分類頁 'FLEX ZONE' 規格表 InterDiff '対称コア（0.000）'、Core 'Adjust Core'",
  },
  'pro-am-elite-performer': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'ELITE PERFORMER' InterDiff '対称コア（0.000）'、Core 'Innovative Core'",
  },
  'pro-am-majority-ace': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'majority ACE' InterDiff '対象コア（0.000）'、Core 'Ever-true 3.0 Core'",
  },
  'pro-am-super-majority': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'Super majority' InterDiff '対象コア（0.000）'、Core 'Ever-true 3.0 Core'",
  },
  'pro-am-dark-heritage': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'DARK HERITAGE' InterDiff '対象コア（0.000）'、Core 'TWIST High Flare Core'",
  },
  'pro-am-heritage': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'HERITAGE' InterDiff '対象コア（0.000）'、Core 'Modified TWIST High Flare Core'",
  },
  'pro-am-the-emperor-limited': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'THE EMPEROR LIMITED' InterDiff '対象コア（0.000）'、Core 'IMPERIAL MAX Core'",
  },
  'pro-am-the-emperor-gold': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'THE EMPEROR GOLD' InterDiff '対象コア（0.000）'、Core 'Imperial Core'",
  },
  'pro-am-super-volante': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'SUPER VOLANTE' InterDiff '対象コア（0.000）'、Core 'Blaster Core'",
  },
  'pro-am-volante': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'VOLANTE' InterDiff '対象コア（0.000）'、Core 'Blaster Core'",
  },
  'pro-am-invader-phoenix': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'INVADER PHOENIX' InterDiff '対象コア（0.000）'、Core '∞(インフィニティー)2.50'",
  },
  'pro-am-invader-encore': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'INVADER ENCORE' InterDiff '対象コア（0.000）'、Core '∞(インフィニティー)2.50'",
  },
  'pro-am-race-p1000': {
    coreType: 'Symmetric',
    source: "ABS 官方 PRO-am 頁 'Race P1000' InterDiff '対象コア（0.000）'、Core 'Explosion Blast'",
  },

  /* ── Pyramid ── */
  'pyramid-path-rising-pearl': {
    coreType: 'Symmetric',
    source: "Pyramid 官方球頁 Core Name 'New Era 139'、Core Type 'Symmetric'（path-rising-* 系列）；bowwwl 品牌目錄同樣列為 Symmetric",
  },
  'pyramid-path-rising-solid': {
    coreType: 'Symmetric',
    source: "Pyramid 官方球頁 'Path Rising Black Solid' Core Name 'New Era 139'、Core Type 'Symmetric'",
  },
  'pyramid-path': {
    coreType: 'Symmetric',
    source: "bowwwl 品牌目錄 'Pyramid Path (various colors)' 核心 'Pancake Symmetric'（RG 2.680 / Diff 0.006）；零售頁 Core Type: Symmetric",
  },

  /* ── DV8 ── */
  'dv8-polyester': {
    coreType: 'Symmetric',
    source: "BOWLERSMART 'DV8 Polyester' 欄位 Core Shape 'Symmetrical Core'；aboutbowlingballs 'Core Type: Symmetric'；123Bowl Core '3-piece'",
  },

  /* ── Storm（123Bowl 規格表） ── */
  'storm-manic': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core 'N.O.S. Core'；bowwwl Storm 核心總表 'N.O.S. → Symmetric (RG 2.530 / Diff 0.045)'",
  },
  'storm-power-bolt': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-super-fast': {
    coreType: 'Symmetric',
    source: "123Bowl 海外球頁 Super Fast Core 'Turbine Core'（RG 2.550 / Diff 0.038）；bowwwl Storm 核心總表 'Turbine → Symmetric'",
  },
  'storm-erase-it': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-tour-power': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-ultra-hot': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-fire-power': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-hot-shot': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '4-piece'（無 asym 標示 → 對稱）",
  },
  'storm-lightning-flash': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-thunder-flash': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
  'storm-meteor-flash': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '4-piece'（無 asym 標示 → 對稱）",
  },
  'storm-electrical-storm': {
    coreType: 'Symmetric',
    source: "123Bowl 規格表 Core '2-piece'（無 asym 標示 → 對稱）",
  },
};

/* 合併式寫入：保留既有的人工查證值，只覆蓋／新增本檔的項目 */
let existing = {};
try { existing = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { }
const before = Object.keys(existing).length;

const merged = { ...existing };
for (const [slug, v] of Object.entries(MANUAL)) {
  merged[slug] = { ...(merged[slug] || {}), ...v };
}

fs.writeFileSync(file, JSON.stringify(merged, null, 2), 'utf8');
console.log(`→ ${file}`);
console.log(`  人工查證值：${Object.keys(MANUAL).length} 筆新增／���寫，合計 ${Object.keys(merged).length} 筆（原 ${before} 筆）`);
