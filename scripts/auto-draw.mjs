/* 截止時間到了就自動抽籤（由排程執行）

   為什麼需要這支：網站是純靜態的，沒有後端。原本的自動抽籤寫在前端
   （maybeAutoDraw），條件是「有抽籤權限的人剛好開著頁面」才會觸發。
   如果截止時沒人開網頁，名單就會卡在那裡，要等有人進來才補抽。

   這支腳本用 Firebase REST API 直接讀 openEvents / registrations，
   跑跟網頁完全相同的配對演算法，把結果寫進 historyRounds，
   然後移除 openEvents / registrations。

   安全設計
   1. 只處理「有設截止日且已過」、「人數足夠」、「尚未有結果」的場次。
   2. 用 ETag compare-and-set 搶 drawLocks，與網頁的 tryClaimDraw 同一把鎖，
      即使管理員同時開著網頁也不會重複抽。
   3. 任何一場失敗都只記錄、不中斷其他場次。
   4. 沒有 service account 時直接跳過，不會誤寫。
   5. 抽籤鎖會保留（見檔案末尾說明），作為「這��已處理」的持久標記。 */
import fs from 'fs';
import crypto from 'crypto';
import { loadDrawPairingAlgorithm } from './extract-algo.mjs';

const DB = process.env.FIREBASE_DB_URL;
const SA_JSON = process.env.FIREBASE_SERVICE_ACCOUNT;
const DRY_RUN = process.env.DRY_RUN === '1';
/* 測試用：直接給 access token，跳過 service account 換權杖的流程。
   正式排程不會設這個變數。 */
const RAW_TOKEN = process.env.FIREBASE_ACCESS_TOKEN;

if (!DB) { console.error('缺少 FIREBASE_DB_URL'); process.exit(2); }
if (!SA_JSON && !RAW_TOKEN) { console.error('缺少 FIREBASE_SERVICE_ACCOUNT（略過）'); process.exit(0); }

/* ---------- 取得存取權杖 ---------- */
function b64url(o) {
    return Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
}

async function getAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = b64url({ alg: 'RS256', typ: 'JWT' }) + '.' + b64url({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
    });
    const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion: unsigned + '.' + sig,
        }),
    });
    const j = await res.json();
    if (!j.access_token) throw new Error('換權杖失敗: ' + JSON.stringify(j).slice(0, 200));
    return j.access_token;
}

/* ---------- REST 基本操作 ---------- */
function api(token) {
    const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    return {
        async get(path) {
            const r = await fetch(`${DB}/${path}.json`, { headers: H });
            if (!r.ok) throw new Error(`GET ${path} -> ${r.status}`);
            return r.json();
        },
        async put(path, val) {
            const r = await fetch(`${DB}/${path}.json`, {
                method: 'PUT', headers: H, body: JSON.stringify(val),
            });
            if (!r.ok) throw new Error(`PUT ${path} -> ${r.status} ${await r.text()}`);
            return r.json();
        },
        async del(path) {
            const r = await fetch(`${DB}/${path}.json`, { method: 'DELETE', headers: H });
            if (!r.ok) throw new Error(`DELETE ${path} -> ${r.status}`);
            return null;
        },
        /* 讀節點並同時取得 ETag（一次請求，避免中間被改） */
        async getWithEtag(path) {
            const r = await fetch(`${DB}/${path}.json`, {
                headers: { ...H, 'X-Firebase-ETag': 'true' },
            });
            if (!r.ok) throw new Error(`GET ${path} -> ${r.status}`);
            return { value: await r.json(), etag: r.headers.get('etag') || 'null_etag' };
        },
        /* 條件寫入：只有 ETag 相符才寫，否則回 412 並回傳 false */
        async putIfMatch(path, val, etag) {
            const r = await fetch(`${DB}/${path}.json`, {
                method: 'PUT',
                headers: { ...H, 'if-match': etag },
                body: JSON.stringify(val),
            });
            if (r.status === 412) return false;          // 別人搶先了
            if (!r.ok) throw new Error(`PUT ${path} -> ${r.status} ${await r.text()}`);
            return true;
        },
    };
}

/* 與網頁 tryClaimDraw 相同的鎖，但用 ETag 做真正的 compare-and-set：
   先讀目前 ETag，再帶 If-Match 寫入。若期間別人已改過，Firebase 會回 412，
   代表鎖被搶走，直接放棄。這樣即使 GitHub Actions 與網頁同時觸發也不會重複抽。 */
async function tryClaimDraw(db, key, openedAt) {
    const safe = key.replace(/[.#$/\[\]]/g, '_');
    const path = `drawLocks/${safe}`;

    const cur = await db.get(path);
    if (cur && Number(cur.openedAt) === Number(openedAt)) return false;   // 這場已被處理
    if (DRY_RUN) return true;

    /* 一次請求取得目前值與 ETag，再帶 If-Match 寫入：
       若期間別人已寫入，Firebase 回 412，代表鎖被搶走。 */
    const snap = await db.getWithEtag(path);
    if (snap.value && Number(snap.value.openedAt) === Number(openedAt)) return false;

    const ok = await db.putIfMatch(path, {
        openedAt: Number(openedAt), at: Date.now(), by: 'github-actions',
    }, snap.etag);
    return ok;
}

/* ---------- 與網頁一致的輔助函式 ---------- */
function baseNamesOf(ev) {
    const b = (ev || {}).baseMembers;
    if (!b) return [];
    if (Array.isArray(b)) return b.filter(Boolean).map(String);
    return Object.keys(b).filter(k => b[k]).map(String);
}

function playersForEvent(ev, regsForEvent) {
    const base = baseNamesOf(ev);
    const regs = Object.values(regsForEvent || {})
        .map(r => String((r && r.name) || '').trim())
        .filter(Boolean);
    return Array.from(new Set([...base, ...regs]));
}

function extractPlaceNameFromUrl(url) {
    try {
        const d = decodeURIComponent(url);
        const m = d.match(/\/place\/([^\/@\?]+)/);
        if (m && m[1]) return m[1].replace(/\+/g, ' ');
        const q = d.match(/[?&]query=([^&]+)/);
        if (q && q[1]) return q[1].replace(/\+/g, ' ').replace(/ 台灣$/, '');
    } catch (e) { /* 忽略 */ }
    return 'Google 地圖連結';
}

function parseRestaurantInput(inputVal) {
    if (!inputVal) return { name: '', url: '' };
    if (/^https?:\/\//.test(inputVal)) {
        return { name: extractPlaceNameFromUrl(inputVal), url: inputVal };
    }
    const urlMatch = inputVal.match(/(https?:\/\/[^\s]+)/);
    if (urlMatch) {
        const url = urlMatch[1];
        const namePart = inputVal.replace(url, '').trim();
        return { name: namePart || extractPlaceNameFromUrl(url), url };
    }
    return {
        name: inputVal,
        url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(inputVal + ' 台灣')}`,
    };
}

/* 與網頁 mergeRoundIntoHistory 相同：同一場一律取代，不留第二筆 */
function mergeRoundIntoHistory(rounds, newRound) {
    const src = Number(newRound.sourceOpenedAt || 0);
    const idx = rounds.findIndex(r => {
        if (r.eventDate !== newRound.eventDate) return false;
        const rsrc = Number(r.sourceOpenedAt || 0);
        if (src > 0 && rsrc > 0) return rsrc === src;
        return true;
    });
    if (idx >= 0) rounds[idx] = newRound;
    else rounds.push(newRound);
    return rounds;
}

function getTodayDateString(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function fmtEventKey(key) {
    if (!key) return '未定';
    const [d, t] = key.split('T');
    const dt = new Date(`${d}T${t || '00:00'}`);
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    return `${d} (${days[dt.getDay()]}) ${t || ''}`.trim();
}

/* ---------- 主流程 ---------- */
async function main() {
    const token = RAW_TOKEN || await getAccessToken(JSON.parse(SA_JSON));
    const db = api(token);

    const [openEvents, registrations, historyRounds] = await Promise.all([
        db.get('openEvents'),
        db.get('registrations'),
        db.get('historyRounds'),
    ]);

    const open = openEvents || {};
    const regsAll = registrations || {};
    let history = Array.isArray(historyRounds) ? [...historyRounds] : [];
    const nowMs = Date.now();

    const { algo: drawPairingAlgorithm, state } = loadDrawPairingAlgorithm('index.html');
    state.historyRounds = history;   // 交手次數、輪空次數都靠它

    const pending = Object.keys(open).filter(key => {
        const ev = open[key] || {};
        const dl = Number(ev.drawDeadline || 0);
        if (!(dl > 0 && nowMs >= dl)) return false;                 // 沒截止或還沒到
        // 已經有結果就跳過，判斷方式與網頁 roundBelongsToEvent 相同
        const evOpened = Number(ev.openedAt || 0);
        const already = history.some(r => {
            if (!r || r.eventDate !== key) return false;
            const src = Number(r.sourceOpenedAt || 0);
            if (src > 0 && evOpened > 0) return src === evOpened;
            if (src === 0 && evOpened > 0) return false;
            return true;
        });
        return !already;
    });

    if (!pending.length) {
        console.log('沒有需要自動抽籤的場次');
        return;
    }

    console.log(`待抽籤場次 ${pending.length} 場：${pending.map(fmtEventKey).join('、')}`);

    const results = [];
    for (const key of pending) {
        const ev = open[key] || {};
        const players = playersForEvent(ev, regsAll[key]);
        const teamSize = Number(ev.teamSize) || 2;

        if (players.length < teamSize) {
            console.log(`  ✗ ${fmtEventKey(key)}：只有 ${players.length} 人，不足 ${teamSize} 人，跳過`);
            results.push({ key, ok: false, reason: `人數不足 (${players.length}/${teamSize})` });
            continue;
        }

        const claimed = await tryClaimDraw(db, key, ev.openedAt);
        if (!claimed) {
            console.log(`  - ${fmtEventKey(key)}：已被搶先處理，跳過`);
            results.push({ key, ok: false, reason: '已被處理' });
            continue;
        }

        /* 搶到鎖後重讀歷史再確認一次：可能在我們讀取與搶鎖之間，
           網頁或其他執行已寫入結果。 */
        if (!DRY_RUN) {
            const fresh = await db.get('historyRounds');
            const evOpened = Number(ev.openedAt || 0);
            const done = (Array.isArray(fresh) ? fresh : []).some(r => {
                if (!r || r.eventDate !== key) return false;
                const src = Number(r.sourceOpenedAt || 0);
                if (src > 0 && evOpened > 0) return src === evOpened;
                if (src === 0 && evOpened > 0) return false;
                return true;
            });
            if (done) {
                console.log(`  - ${fmtEventKey(key)}：已有結果，跳過`);
                results.push({ key, ok: false, reason: '已有結果' });
                continue;
            }
        }

        const pairingRes = drawPairingAlgorithm(players, teamSize, key);
        const rd = ev.restaurant
            ? parseRestaurantInput(String(ev.restaurant).trim())
            : { name: '', url: '' };

        const newRound = {
            eventDate: key,
            sourceOpenedAt: Number(ev.openedAt || 0),
            restaurantName: rd.name,
            mapUrl: rd.url,
            mealTime: ev.mealTime || '',
            teams: pairingRes.teams,
            bye: pairingRes.bye,
            usedMatchesCount: 0,
            matchUsageText: '0 場',
            baseCount: 0, bonusCount: 0, encoreCount: 0, beavoCount: 0,
            baseDeductions: [], bonusDeductions: [], encoreDeductions: [], beavoDeductions: [],
        };

        history = mergeRoundIntoHistory(history, newRound);
        state.historyRounds = history;

        if (!DRY_RUN) {
            // 保留 100 筆歷史（與網頁 saveHistoryWithLimit 相同）
            const today = getTodayDateString();
            let past = history.filter(r => (r.eventDate || '').split('T')[0] < today);
            const upcoming = history.filter(r => (r.eventDate || '').split('T')[0] >= today);
            past.sort((a, b) => (a.eventDate || '').localeCompare(b.eventDate || ''));
            if (past.length > 100) past = past.slice(past.length - 100);

            await db.put('historyRounds', [...past, ...upcoming]);
            await db.del(`openEvents/${key}`);
            await db.del(`registrations/${key}`);
            /* 抽籤鎖刻意保留：它是「這場已處理」的持久標記。
               若刪掉，另一個同時執行的程序（已讀到舊的 openEvents）
               會搶到空鎖再抽一次。保留後，它看到 openedAt 相同就會跳過。 */
        }

        console.log(`  ✓ ${fmtEventKey(key)}：${pairingRes.teams.length} 隊，輪空 ${pairingRes.bye || '無'}`);
        results.push({ key, ok: true, teams: pairingRes.teams.length, bye: pairingRes.bye || '' });
    }

    const done = results.filter(r => r.ok).length;
    console.log(`\n完成 ${done} / ${pending.length} 場${DRY_RUN ? '（預覽模式，未寫入）' : ''}`);

    // 摘要寫進 GitHub Actions 頁面，方便事後查
    if (process.env.GITHUB_STEP_SUMMARY) {
        const lines = [
            '## 自動抽籤結果',
            '',
            `| 場次 | 結果 |`,
            `|---|---|`,
            ...results.map(r => `| ${fmtEventKey(r.key)} | ${r.ok ? `✓ ${r.teams} 隊${r.bye ? `，輪空 ${r.bye}` : ''}` : r.reason} |`),
        ];
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
    }
}

main().catch(e => {
    console.error('執行失敗:', e.message);
    process.exit(1);
});
