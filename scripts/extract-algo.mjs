/* 從 index.html 抽出抽籤配對演算法，讓 GitHub Actions 直接用網頁同一份程式碼，
   不會出現「網站改了、排程還在跑舊邏輯」的落差。

   作法是切出 drawPairingAlgorithm 的原始碼字串，再用 new Function 在受控環境執行。
   只把演算法需要的三個依賴（state.historyRounds、state.rookieProtectionGroups、
   getChronologicalHistory）餵進去，其餘一律不給，確保它不會偷偷呼叫網頁的其他東西。 */
import fs from 'fs';

export function loadDrawPairingAlgorithm(htmlPath) {
    const src = fs.readFileSync(htmlPath, 'utf8');
    const start = src.indexOf('function drawPairingAlgorithm(');
    if (start < 0) throw new Error('找不到 drawPairingAlgorithm');

    // 用大括號配對找出函式結尾，避免手動維護行號
    let depth = 0;
    let started = false;
    let i = start;
    for (; i < src.length; i++) {
        const c = src[i];
        if (c === '{') { depth++; started = true; }
        else if (c === '}') {
            depth--;
            if (started && depth === 0) { i++; break; }
        }
    }
    const body = src.slice(start, i);

    // 這個 state 物件會被演算法直接讀取，呼叫端可透過回傳值修改它
    const state = { historyRounds: [], rookieProtectionGroups: [] };
    const getChronologicalHistory = (rounds = state.historyRounds) =>
        rounds.map((round, originalIndex) => ({ ...round, originalIndex }))
              .sort((a, b) => (a.eventDate || '').localeCompare(b.eventDate || ''));

    const factory = new Function('state', 'getChronologicalHistory',
        `${body}\nreturn drawPairingAlgorithm;`);
    const algo = factory(state, getChronologicalHistory);

    return { algo, state };
}
