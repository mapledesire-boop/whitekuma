/* 共用的測試骨架抽取工具
 *
 * 背景：球庫相關的測試會從 index.html 裡「用文字抓出」需要的函式，
 *       再用 new Function() 組出一個小環境來跑。
 *       這個做法原本有個大坑：index.html 裡新增了新的 helper
 *       （例如 canonicalBallBrand、safeRtdbKey）之後，
 *       測試的抽取清單沒有跟著更新 → 測試直接爆 ReferenceError，
 *       而且是「測試壞掉」而不是「產品壞掉」，很容易被忽略。
 *
 * 解法：把抽取邏輯集中在這裡，並且提供「依賴自動帶入」，
 *       讓新增 helper 時不必手動維護一份清單。
 */
import fs from 'fs';

const HTML_PATH = new URL('../index.html', import.meta.url).pathname;
export const html = fs.readFileSync(HTML_PATH, 'utf8');
export const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

/* 抓出 function 名稱（或 window.x = function 的箭頭式）的原始碼 */
export function grab(name) {
  const idx = mod.indexOf('function ' + name + '(');
  if (idx < 0) throw new Error('nf ' + name);
  let i = mod.indexOf('{', idx), depth = 0, started = false;
  for (let j = i; j < mod.length; j++) {
    const c = mod[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') { depth--; if (started && depth === 0) return mod.slice(idx, j + 1); }
  }
  throw new Error('unbalanced ' + name);
}

/* 抓出 window.name = (async) function 的原始碼，轉回可 new Function 組裝的形式 */
export function grabArrow(name) {
  let marker = 'window.' + name + ' = async function';
  let idx = mod.indexOf(marker);
  let isAsync = false;
  if (idx < 0) { marker = 'window.' + name + ' = function'; idx = mod.indexOf(marker); }
  else isAsync = true;
  if (idx < 0) throw new Error('nf ' + name);
  let i = mod.indexOf('{', idx), depth = 0, started = false;
  for (let j = i; j < mod.length; j++) {
    const c = mod[j];
    if (c === '{') { depth++; started = true; }
    else if (c === '}') {
      depth--;
      if (started && depth === 0) {
        const body = mod.slice(idx + marker.length, j + 1);
        return (isAsync ? 'async function ' : 'function ') + name + body;
      }
    }
  }
  throw new Error('unbalanced ' + name);
}

/* 抓出 const 名稱 = {...}; 或 = [...]; 的原始碼 */
export function grabConst(name) {
  const idx = mod.indexOf('const ' + name);
  if (idx < 0) throw new Error('nc ' + name);
  const eq = mod.indexOf('=', idx + ('const ' + name).length);
  if (eq < 0) throw new Error('no = for ' + name);
  let i = eq + 1;
  while (i < mod.length && /\s/.test(mod[i])) i++;
  const open = mod[i];
  const close = { '{': '}', '[': ']' }[open];
  if (!close) throw new Error('not a literal ' + name);
  let depth = 0;
  for (let j = i; j < mod.length; j++) {
    const c = mod[j];
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return mod.slice(idx, j + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}

/* 依賴清單：這幾個 helper 被球庫的函式直接呼叫，
   測試環境必須一起帶進去，否則會 ReferenceError。
   放在這裡集中管理，新增 helper 時只改這一處。 */
export const BALL_COMMON_DEPS = [
  grabConst('BALL_BRAND_CANONICAL'),
  grab('canonicalBallBrand'),
  grab('safeRtdbKey')
];

/* 組出測試環境：把 parts 陣列組合成一個可呼叫的 api 物件 */
export function buildApi(parts, exportList) {
  const api = new Function(parts.join('\n') +
    '\nreturn {' + exportList.join(',') + '};')();
  for (const k of exportList) global.window[k] = api[k];
  return api;
}
