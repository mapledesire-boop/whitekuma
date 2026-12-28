/*!
 * _event_count_harness.mjs — 抽出「活動開放管理」人數計算需要的函式
 *
 * 目的：能��真實的 RTDB 資料跑一遍，確認畫面上顯示的人數對不對。
 * 這些函式住在 index.html 的 inline module 裡，測試要把它們的文字抽出來跑。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/* 從 index.html 抽出某個函式的原始碼（含前綴空白的整段） */
export function extractFunction(name) {
  const re = new RegExp('^[ \\t]*function[ \\t]+' + name + '\\s*\\(', 'm');
  const m = re.exec(SRC);
  if (!m) throw new Error('index.html 裡找不到函式：' + name);
  const start = m.index;
  let i = SRC.indexOf('{', m.index + m[0].length);
  let depth = 0;
  let inStr = null, inTpl = false, inCmt = false;
  for (; i < SRC.length; i++) {
    const c = SRC[i], p = SRC[i - 1];
    if (inCmt) { if (c === '\n') inCmt = false; continue; }
    if (inStr) {
      if (c === inStr && p !== '\\') inStr = null;
      continue;
    }
    if (inTpl) {
      if (c === '`' && p !== '\\') inTpl = false;
      continue;
    }
    if (c === '/' && SRC[i + 1] === '/') { inCmt = true; continue; }
    if (c === '/' && SRC[i + 1] === '*') { inCmt = true; i++; continue; }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '`') { inTpl = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return SRC.slice(start, i + 1);
    }
  }
  throw new Error('函式 ' + name + ' 的括號沒有閉合');
}

/* 把多個函式組成一個可 import 的模組 */
export function buildModule(funcNames, extra = '') {
  const parts = funcNames.map(n => extractFunction(n));
  return extra + '\n' + parts.join('\n\n') + '\n\nexport { ' + funcNames.join(', ') + ' };\n';
}

export { ROOT, SRC };
