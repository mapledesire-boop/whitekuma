#!/usr/bin/env node
/**
 * pool_reset_job.mjs — 場次池「半年制重置」排程腳本
 *
 * 為什麼需要這支：
 *   網站是純靜態的，前端的每日結算與重置只有「有人開網頁」時才會跑。
 *   但半年制的重置日期一到，應該是全站自動歸零，不管當天有沒有人開網站。
 *   這支腳本用 Firebase REST API 直接讀寫 matchPoolsData，達到重置日就歸零。
 *
 * 規則來源：scripts/pool_reset_src.mjs（與網頁前端共用同一份 → 不會漂移）
 *
 * 安全設計
 * 1. 沒設定重置日 → 直接略過，不寫入（舊資料升級上來不會被意外歸零）。
 * 2. 沒到期 → 直接略過（只在真的要變更時才寫 Firebase）。
 * 3. 用 ETag compare-and-set 寫入：若管理員同時在網頁上改設定，
 *    Firebase 會回 412 → 放棄這次寫入，不會蓋掉管理員的修改。
 * 4. 沒有 service account 時直接跳過，不會誤寫。
 */
import fs from 'fs';
import crypto from 'crypto';
import { applyPoolDailyUpdate, normalizeResetNodes } from './pool_reset_src.mjs';
import { taipeiToday } from './_tz.mjs';

const DB = process.env.FIREBASE_DB_URL;
const SA_JSON = process.env.FIREBASE_SERVICE_ACCOUNT;
const DRY_RUN = process.env.DRY_RUN === '1';
/* 測試用：直接給 access token，跳過 service account 換權杖流程。 */
const RAW_TOKEN = process.env.FIREBASE_ACCESS_TOKEN;
/* 場次池節點路徑（測試時可指向臨時節點，不動正式資料）。 */
const POOL_PATH = process.env.MATCH_POOLS_PATH || 'matchPoolsData';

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

/* ---------- REST 基本操作（含 ETag compare-and-set） ---------- */
function api(token) {
    const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    return {
        async getWithEtag(path) {
            const r = await fetch(`${DB}/${path}.json`, {
                headers: { ...H, 'X-Firebase-ETag': 'true' },
            });
            if (!r.ok) throw new Error(`GET ${path} -> ${r.status}`);
            return { value: await r.json(), etag: r.headers.get('etag') || 'null_etag' };
        },
        async putIfMatch(path, val, etag) {
            const r = await fetch(`${DB}/${path}.json`, {
                method: 'PUT',
                headers: { ...H, 'if-match': etag },
                body: JSON.stringify(val),
            });
            if (r.status === 412) return false;   // 別人搶先了 → 放棄
            if (!r.ok) throw new Error(`PUT ${path} -> ${r.status} ${await r.text()}`);
            return true;
        },
    };
}

async function main() {
    const token = RAW_TOKEN || await getAccessToken(JSON.parse(SA_JSON));
    const db = api(token);

    const snap = await db.getWithEtag(POOL_PATH);
    const data = snap.value;
    if (!data || !Array.isArray(data.pools)) {
        console.log('沒有場次池資料，略過。');
        return;
    }

    const today = taipeiToday();
    const nowIso = new Date().toISOString();

    /* 沒有任何重置節點 → 不做任何事（避免舊資料被意外歸零）。 */
    const nodes = normalizeResetNodes(data);
    if (nodes.length === 0) {
        console.log('尚未設定重置節點，略過。');
        return;
    }

    const res = applyPoolDailyUpdate(data, today, nowIso);
    if (!res.changed) {
        const dates = nodes.map(n => n.date).join('、');
        console.log(`場次池無需變更（重置節點 ${dates}，今天 ${today}）。`);
        return;
    }

    if (DRY_RUN) {
        console.log('[預覽模式] 將寫入：', JSON.stringify(res.data));
        return;
    }

    const ok = await db.putIfMatch(POOL_PATH, res.data, snap.etag);
    if (!ok) {
        console.log('⚠️ 寫入時資料已被其他人修改（412），放棄這次重置，不覆蓋管理員的變更。');
        return;
    }

    const tag = res.reset ? '🔄 已完成場次池重置' : '📈 已完成每日結算';
    console.log(`${tag}`);
    console.log('  場次池：', (res.data.pools || []).map(p => `${p.name}=${p.count}`).join('、'));
    if (res.reset) {
        console.log('  重置紀錄：', JSON.stringify((res.data.resetHistory || []).slice(-1)[0]));
        console.log('  新的節點清單：', (res.data.resetNodes || []).map(n => `${n.date}(${n.repeat})`).join('、'));
    }

    if (process.env.GITHUB_STEP_SUMMARY) {
        const lines = [
            '## 場次池重置結果',
            '',
            `- 今天（台北）：${today}`,
            `- 動作：${tag}`,
            `- 重置節點：${nodes.map(n => `${n.date}（${n.repeat}）`).join('、')}`,
            `- 場次池：${(res.data.pools || []).map(p => `${p.name} = ${p.count}`).join('、')}`,
        ];
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
    }
}

main().catch(e => {
    console.error('執行失敗:', e.message);
    process.exit(1);
});
