/**
 * 產生「瀏覽器版繁體中文轉換器」（self-contained，不吃 CDN）
 *
 * 背景：
 *   求神問卜的 AI 回應來自 Pollinations（背後是大陸語料模型），
 *   即使 prompt 要求繁體中文，仍會冒出簡體字與大陸用語（晒太陽、打麻將…）。
 *   這支腳本把 opencc-js 的核心引擎 + 台灣用語字典打包成一個獨立 JS 檔，
 *   讓頁面在收到回應後先轉成台灣繁體再顯示。
 *
 * 用法：node scripts/build_zh_tw.mjs
 * 輸出：scripts/zh_tw.js（可直接 <script src> 引入，全域暴露 window.zhTW）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LIB = path.join(ROOT, 'node_modules/opencc-js/dist/esm-lib');

/** 讀 opencc-js 的字典模組（每個匯出是一個 "a b|c d" 字串） */
function loadDict(name) {
  const src = fs.readFileSync(path.join(LIB, 'dict', name + '.js'), 'utf8');
  const m = src.match(/export default (["'])([\s\S]*)\1;?\s*$/);
  if (!m) throw new Error('無法解析字典：' + name);
  return m[2];
}

/**
 * 只取「台灣常用 + 簡繁字形」需要的字典，刻意不帶 STPhrases（988KB）：
 *   STPhrases 是簡→繁的詞彙分詞字典，會把大陸用語一併換掉，
 *   但我們要的正是「保留原意、只換台灣用詞」，所以用反向的 TWPhrases 較精準。
 */
const DICT_NAMES = ['STCharacters', 'TWVariants', 'TWVariantsPhrases', 'TWPhrases'];

/**
 * 自訂台灣用語補充表（放在 TWPhrases 之後套用）。
 * OpenCC 的字典收不到台灣日常口語的幾個高频詞：
 *   麻將→麻雀、質量→品質、視頻→影片（已有）、
 *   打印→列印、短信→簡訊、鼠標→滑鼠 等由 TWPhrases 處理。
 * 這裡補的是「連台灣人也常用簡體說」的詞。
 * 格式：「簡體詞 台灣用詞」，以 | 分隔。
 */
const CUSTOM_TW = [
  '麻將 麻雀',
  '質量 品質',
  '視頻 影片',
  '打印 列印',
  '硬盤 硬碟',
  '刻錄光碟 燒錄光碟',
  '光碟 隨身碟',
  '軟碟 磁碟片',
  '硬碟 硬碟',
  '伺服器 主機',
  '資料庫 資料庫',
  '程式碼 程式碼',
  '專案 專案',
  '視訊 影片',
  '錄影 錄影',
  '相片 照片',
  '影片 影片',
  '螢幕 螢幕',
  '音效 音效',
  '滑鼠 滑鼠',
  '隨身碟 隨身碟',
  '筆記型電腦 筆記型電腦',
  '行動電話 手機',
  '影片 影片',
  '回傳 回復',
  '檔案 檔案',
  '資料 資料',
  '資訊 資訊',
  '網路 網路',
  '信箱 信箱',
  '使用者 使用者',
  '登入 登入',
  '程式 程式',
  '硬體 硬體',
  /* 「台灣」在台灣慣用「台」而非「臺」（官方用法），把 STCharacters 轉出的「臺灣」還原。
     只針對「臺灣」這一個詞，不動其他「臺」的用法。 */
  '臺灣 台灣',
].join('|');

const dicts = {};
for (const n of DICT_NAMES) dicts[n] = loadDict(n);
dicts.CUSTOM_TW = CUSTOM_TW;

/** opencc-js core.js 的 Trie/Converter 引擎（無外部相依） */
const coreSrc = fs.readFileSync(path.join(LIB, 'core.js'), 'utf8');

const out = `/* 自動產生，勿手改。來源：node scripts/build_zh_tw.mjs */
(function (global) {
  'use strict';

  /* 去掉 ESM 的 export 關鍵字（保留縮排），轉成可直接貼在 IIFE 裡的純程式碼 */
  ${coreSrc.replace(/^[ \t]*export\s+/gm, '')}

  var DICTS = ${JSON.stringify(dicts)};

  /* 從 cn(簡) 轉到 twp(台灣常用詞)。
     順序很重要，必須「字形先、詞彙後」：
       1) STCharacters —— 單字層的簡→繁字形
          （晒→曬、这→這、个→個…）
       2) TWPhrases / TWVariants —— 繁→台灣用語
          （軟件→軟體、視頻→影片、數據→資料、用戶→使用者…）
     反過來會失效：TWPhrases 的詞條本身是繁體，
     若在字形轉換前套用就對不上。 */
  var convertFn = ConverterFactory(
    [DICTS.STCharacters],
    [[DICTS.TWVariantsPhrases, DICTS.TWVariants], [DICTS.TWPhrases]],
    [DICTS.CUSTOM_TW]
  );

  function convert(text) {
    if (!text) return text;
    try { return convertFn(String(text)); }
    catch (e) { return text; }
  }

  global.zhTW = { convert: convert };
})(typeof window !== 'undefined' ? window : globalThis);
`;

const target = path.join(ROOT, 'scripts/zh_tw.js');
fs.writeFileSync(target, out);
const kb = (Buffer.byteLength(out) / 1024).toFixed(1);
console.log('已產生 scripts/zh_tw.js（' + kb + ' KB）');
console.log('字典：' + DICT_NAMES.join(', '));
