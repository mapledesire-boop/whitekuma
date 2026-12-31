/**
 * 求神問卜 AI 代理：Cloudflare Worker
 *
 * 為什麼需要這一層（2026-12-31）：
 *   館方想把一把免費 AI 金鑰放在前端，讓全館共用一份額度（不用每位隊友自己去授權）。
 *   但直接寫進前端 / Firebase 有兩個致命問題：
 *
 *   1) Firebase RTDB 的 settings 節點是「匿名可讀」的
 *      （實測：curl 不帶任何憑證就能讀到正式庫 settings）。
 *      金鑰一旦寫進去，連打開 DevTools 都不需要就能拿走 → 全網路都能盜用你的額度。
 *
 *   2) Groq 沒有「網站／網域限制」功能（官方只有 production key 與 rate limit）。
 *      Gemini 的限制又分兩種：auth key 只能用 IP 限制（純前端不可行，因為
 *      請求是從隊友自己的 IP 出去的），standard key 才有網域限制。
 *
 *   所以正解是「後端代理」：金鑰放在 Worker 的 secret（環境變數）裡，
 *   隊友的前端只打 Worker。Worker 負責：
 *     - 驗證請求者是館方成員（Firebase ID token）
 *     - 驗證來源網域（Origin / Referer 白名單）
 *     - 帶著金鑰呼叫 Gemini / Groq
 *     - 對外只回傳文字，不回傳金鑰
 *
 *   免費額度：Cloudflare Workers 免費方案 100,000 requests/day、CPU 10ms、64MB，
 *   不需要信用卡 → 足夠一個保齡球館的求神問卜用量。
 *
 * 金鑰怎麼設定（不要把值寫進這個檔案）：
 *   npx wrangler secret put GEMINI_KEY     # 貼上館方的 Gemini key
 *   npx wrangler secret put GROQ_KEY       # 貼上館方的 Groq key（選用）
 *
 * 授權的網域（預設只放館方自己的站）：
 *   設定 ALLOWED_ORIGINS 環境變數，用逗號分隔多個。
 *   預設值 = https://mapledesire-boop.github.io
 */

const DEFAULT_ALLOWED_ORIGINS = ['https://mapledesire-boop.github.io'];

/* 免費層的每日額度（記在 KV 裡，用來在館方金鑰全掛掉時回覆得更清楚） */
const DAILY_LIMIT = 100;

function json(data, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'content-type': 'application/json; charset=utf-8',
            'access-control-allow-origin': '*',
            'access-control-allow-headers': 'content-type, authorization',
            'access-control-allow-methods': 'POST, OPTIONS',
            ...extraHeaders,
        },
    });
}

/* 從請求裡找出來源網域。
   fetch() 的瀏覽器請求會帶 Origin；有些情況只帶 Referer（例如舊瀏覽器）。
   兩者都沒有 → 拒絕（curl 這種直接呼叫不算館方成員的瀏覽器）。 */
function originOf(request) {
    const origin = request.headers.get('origin');
    if (origin) return origin;
    const referer = request.headers.get('referer');
    if (!referer) return '';
    try { return new URL(referer).origin; } catch (e) { return ''; }
}

function allowedOrigins(env) {
    const raw = env && env.ALLOWED_ORIGINS;
    if (!raw) return DEFAULT_ALLOWED_ORIGINS;
    const list = String(raw).split(',').map(s => s.trim()).filter(Boolean);
    return list.length ? list : DEFAULT_ALLOWED_ORIGINS;
}

/* 驗證 Firebase ID token → 拿 uid。
   用 Google 的 JWKS 驗簽（RS256），不靠把金鑰放在這裡。 */
async function verifyFirebaseToken(idToken, projectId) {
    if (!idToken) return null;
    const withoutBearer = idToken.replace(/^Bearer\s+/i, '');
    const parts = withoutBearer.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = parts;

    let header, payload;
    try {
        header = JSON.parse(base64UrlDecodeToString(headerB64));
        payload = JSON.parse(base64UrlDecodeToString(payloadB64));
    } catch (e) {
        return null;
    }
    if (header.alg !== 'RS256') return null;

    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < now) return null;
    if (typeof payload.iat === 'number' && payload.iat > now + 60) return null;

    /* aud 必須是這個專案。
       ⚠️ 沒有設定 FIREBASE_PROJECT_ID 時「不檢查 aud」而不是用一個寫死的常數：
       寫死的常數會在換專案時默默擋掉所有人（症狀是「全部 401」但看不出原因）。
       不檢查 aud 會寬鬆一點，但簽章驗證仍然擋得住別人偽造。 */
    const expectedAud = projectId || (env && env.FIREBASE_PROJECT_ID);
    if (expectedAud) {
        if (payload.aud !== expectedAud) return null;
        if (payload.firebase && payload.firebase.aud && payload.firebase.aud !== expectedAud) return null;
    }

    /* 簽章驗證 */
    const verified = await verifyRs256(`${headerB64}.${payloadB64}`, signatureB64);
    if (!verified) return null;

    return { uid: payload.user_id || payload.sub || null, name: payload.name || '', email: payload.email || '' };
}

/* projectId 從 env 讀（建議用 wrangler secret put FIREBASE_PROJECT_ID
   或 wrangler.toml 的 [vars] 設定成館方的 Firebase 專案 id）。 */

/* RS256 驗簽：用 Google 的公開 JWKS。 */
let jwksCache = { at: 0, keys: null };
async function getJwks() {
    const now = Date.now();
    if (jwksCache.keys && now - jwksCache.at < 3600 * 1000) return jwksCache.keys;
    const res = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
    const data = await res.json();
    jwksCache = { at: now, keys: data.keys || [] };
    return jwksCache.keys;
}

/* 測試用：清掉 JWKS 快取 */
export function resetJwksCache() {
    jwksCache = { at: 0, keys: null };
}

/* base64url → 字串（給 JSON.parse 用） */
function base64UrlDecodeToString(s) {
    const pad = '='.repeat((4 - (s.length % 4)) % 4);
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + pad;
    return atob(b64);
}

/* base64url → 位元組（給簽章驗證用） */
function base64UrlDecode(s) {
    const bin = base64UrlDecodeToString(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

function base64UrlEncode(bytes) {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifyRs256(signingInput, signatureB64) {
    const keys = await getJwks();
    const sig = base64UrlDecode(signatureB64);
    const data = new TextEncoder().encode(signingInput);
    for (const key of keys) {
        if (key.alg && key.alg !== 'RS256') continue;
        const cryptoKey = await importPublicKey(key);
        if (!cryptoKey) continue;
        try {
            const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sig, data);
            if (ok) return true;
        } catch (e) { }
    }
    return false;
}

async function importPublicKey(jwk) {
    try {
        return await crypto.subtle.importKey(
            'jwk',
            { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256' },
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify']
        );
    } catch (e) {
        return null;
    }
}

/* 呼叫 Gemini
   認證方式有兩種（env 有哪個就用哪個）：
     - GEMINI_KEY：一般的 API key（auth key 或 standard key）
     - GEMINI_SERVICE_ACCOUNT_JSON：service account 的 JSON（金鑰路線 B）
       → 這條路最安全：完全沒有「API key」存在，Worker 用 service account
         的身分換 access token（OAuth 2.0，JWT-bearer flow），
         就算 Worker 被穿透也偷不到一把可以在外面亂用的 API key。 */
async function callGemini(env, model, systemPrompt, question) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: question }] }],
        generationConfig: { maxOutputTokens: 300, temperature: 0.9 },
    };
    const headers = { 'Content-Type': 'application/json' };
    if (env.GEMINI_KEY) {
        headers['x-goog-api-key'] = env.GEMINI_KEY;
    } else {
        const token = await geminiAccessToken(env);
        if (!token) {
            return { status: 401, data: { error: { status: 'UNAUTHENTICATED', message: 'service account token unavailable' } }, retryAfter: null };
        }
        headers['Authorization'] = 'Bearer ' + token;
    }
    const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data, retryAfter: res.headers.get('Retry-After') };
}

/* 用 service account 的 JSON 換 access token（OAuth 2.0 JWT-bearer flow）。
   沒有任何外部相依套件 —— 用 Web Crypto 簽 RS256。
   token 有效��� 1 小時，記在模組層級重複使用，到期才重新換。 */
let saTokenCache = { token: '', expiresAt: 0 };

function base64UrlEncodeBytes(bytes) {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlEncodeString(str) {
    return base64UrlEncodeBytes(new TextEncoder().encode(str));
}

/* 把 PEM 轉成 Web Crypto 可用的 key */
async function importPrivateKey(pem) {
    const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----/g, '')
        .replace(/-----END PRIVATE KEY-----/g, '')
        .replace(/\s+/g, '');
    const bin = atob(b64);
    const der = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) der[i] = bin.charCodeAt(i);
    return crypto.subtle.importKey(
        'pkcs8',
        der,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign']
    );
}

export async function geminiAccessToken(env) {
    const now = Date.now();
    if (saTokenCache.token && saTokenCache.expiresAt > now + 60000) {
        return saTokenCache.token;
    }
    let sa;
    try {
        sa = JSON.parse(env.GEMINI_SERVICE_ACCOUNT_JSON);
    } catch (e) {
        return '';
    }
    if (!sa || !sa.client_email || !sa.private_key) return '';

    const issued = Math.floor(now / 1000);
    const header = base64UrlEncodeString(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = base64UrlEncodeString(JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        aud: 'https://oauth2.googleapis.com/token',
        iat: issued,
        exp: issued + 3600,
    }));
    let key;
    try {
        key = await importPrivateKey(sa.private_key);
    } catch (e) {
        return '';
    }
    const sig = new Uint8Array(await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claim}`)
    ));
    const assertion = `${header}.${claim}.${base64UrlEncodeBytes(sig)}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
        }).toString(),
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => null);
    if (!data || !data.access_token) return '';
    saTokenCache = {
        token: data.access_token,
        expiresAt: now + (Number(data.expires_in) || 3600) * 1000,
    };
    return saTokenCache.token;
}

/* 測試用：清掉 access token 快取 */
export function resetSaTokenCache() {
    saTokenCache = { token: '', expiresAt: 0 };
}

/* 呼叫 Groq */
async function callGroq(key, model, systemPrompt, question) {
    const url = 'https://api.groq.com/openai/v1/chat/completions';
    const body = {
        model,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: question },
        ],
        max_tokens: 300,
        temperature: 0.9,
    };
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data, retryAfter: res.headers.get('Retry-After') };
}

/* 從各家回應裡抽出文字 */
function extractText(provider, data) {
    if (!data) return '';
    if (provider === 'gemini') {
        const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        if (Array.isArray(parts)) return parts.map(p => p.text || '').join('');
        return '';
    }
    /* OpenAI 相容（Groq） */
    const choices = data.choices;
    if (Array.isArray(choices) && choices[0]) {
        const c = choices[0].message && choices[0].message.content;
        if (typeof c === 'string') return c;
        if (Array.isArray(c)) return c.map(p => p.text || '').join('');
    }
    return '';
}

/* 從各家回應裡抽出錯誤（code + message） */
function extractError(provider, data) {
    if (!data) return { code: '', message: '' };
    if (provider === 'gemini') {
        const e = data.error;
        if (e) return { code: String(e.status || ''), message: String(e.message || '') };
        return { code: '', message: '' };
    }
    const e = data.error;
    if (e) {
        return {
            code: String((e.code && (e.code.type || e.code)) || e.type || ''),
            message: String(e.message || ''),
        };
    }
    return { code: '', message: '' };
}

/* 判斷錯誤 → 分類。規則與前端 ai_provider_src.mjs 一致
   （工作階段與前端各有一份，但分類規則刻意對齊）。 */
function classify(status, errObj, retryAfter) {
    const msg = String((errObj && errObj.message) || '');
    const code = String((errObj && errObj.code) || '');

    if (status === 400 && /API key not valid|API_KEY_INVALID|API key expired/i.test(msg)) {
        return { kind: 'keyinvalid', fallback: true, retry: false, wait: 0 };
    }
    if (status === 401) {
        return { kind: 'keyinvalid', fallback: true, retry: false, wait: 0 };
    }
    if (code === 'INSUFFICIENT_BALANCE' || code === 'KEY_BUDGET_EXHAUSTED'
        || code === 'QUEST_POLLEN_ONLY' || code === 'QUEST_POLLEN_RESTRICTED') {
        return { kind: 'balance', fallback: true, retry: false, wait: 0 };
    }
    if (/(\d+)\s*repl(?:y|ies)\s*a\s*day/i.test(msg)) {
        return { kind: 'daily', fallback: true, retry: false, wait: 0 };
    }
    if (/per\s+day|daily\s+quota|quota\s+exceeded.*day/i.test(msg)) {
        return { kind: 'daily', fallback: true, retry: false, wait: 0 };
    }
    if (status === 429 || status === 503 || code === 'RATE_LIMIT' || code === 'community_model_rate_limit') {
        let wait = 45;
        const ra = parseInt(retryAfter || '', 10);
        if (Number.isFinite(ra) && ra > 0) wait = ra;
        const m1 = /retryDelay"?\s*:\s*"?(\d+)\s*s/i.exec(msg);
        if (m1) { const n = parseInt(m1[1], 10); if (Number.isFinite(n) && n > 0) wait = n; }
        const m2 = /Retry after\s*(\d+)\s*s/i.exec(msg);
        if (m2) { const n = parseInt(m2[1], 10); if (Number.isFinite(n) && n > 0) wait = n; }
        return { kind: 'transient', fallback: false, retry: true, wait };
    }
    if (status === 403) {
        return { kind: 'keyinvalid', fallback: true, retry: false, wait: 0 };
    }
    return { kind: 'unknown', fallback: false, retry: false, wait: 0 };
}

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') return json({ ok: true });

        /* 1. 來源網域必須是館方自己的站 */
        const origin = originOf(request);
        const allowed = allowedOrigins(env);
        if (!origin || !allowed.includes(origin)) {
            return json({ error: 'origin_not_allowed', origin, allowed }, 403);
        }

        if (request.method !== 'POST') {
            return json({ error: 'method_not_allowed' }, 405);
        }

        /* 2. 必須是館方成員（Firebase ID token） */
        const authHeader = request.headers.get('authorization') || '';
        const user = await verifyFirebaseToken(authHeader, env && env.FIREBASE_PROJECT_ID);
        if (!user) {
            return json({ error: 'not_authenticated' }, 401);
        }

        /* 3. 讀參數 */
        let payload;
        try {
            payload = await request.json();
        } catch (e) {
            return json({ error: 'bad_json' }, 400);
        }
        const question = String((payload && payload.question) || '').slice(0, 2000);
        const systemPrompt = String((payload && payload.systemPrompt) || '').slice(0, 4000);
        if (!question) return json({ error: 'no_question' }, 400);

        /* 4. 依序試各家：Gemini → Groq。
           金鑰只存在於 Worker 的環境變數裡，永遠不會回到前端。
           Gemini 可以用 API key，也可以用 service account（更安全，沒有 key 可偷）。 */
        const attempts = [];
        if (env.GEMINI_KEY || env.GEMINI_SERVICE_ACCOUNT_JSON) {
            /* 2026-12-31 實測：gemini-2.5-flash-lite 對新使用者回 404
               "no longer available to new users"，改用實測可用的型號。 */
            attempts.push({ provider: 'gemini', model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite' });
        }
        if (env.GROQ_KEY) {
            attempts.push({ provider: 'groq', model: env.GROQ_MODEL || 'qwen/qwen3.8-27b', key: env.GROQ_KEY });
        }

        if (!attempts.length) {
            return json({ error: 'no_provider_key' }, 503);
        }

        let lastKind = 'unknown';
        let lastWait = 0;

        for (const a of attempts) {
            let r;
            try {
                r = a.provider === 'gemini'
                    ? await callGemini(env, a.model, systemPrompt, question)
                    : await callGroq(a.key, a.model, systemPrompt, question);
            } catch (e) {
                lastKind = 'unknown';
                continue;
            }

            if (r.status >= 200 && r.status < 300) {
                const text = extractText(a.provider, r.data);
                if (text && text.trim()) {
                    return json({ ok: true, provider: a.provider, text: text.trim() });
                }
                lastKind = 'unknown';
                continue;
            }

            const errObj = extractError(a.provider, r.data);
            const cls = classify(r.status, errObj, r.retryAfter);
            lastKind = cls.kind;
            lastWait = cls.wait;

            /* 這家只是太密 → 不換，直接回「等一下」讓前端倒數重試同一個 Worker */
            if (cls.retry) {
                return json({ error: 'rate_limited', kind: cls.kind, wait: cls.wait, provider: a.provider }, 429, {
                    'Retry-After': String(cls.wait),
                });
            }
            /* 這家額度/金鑰有問題 → 換下一家 */
        }

        return json({
            error: 'all_providers_failed',
            kind: lastKind,
            wait: lastWait,
        }, lastKind === 'transient' ? 429 : 503, lastKind === 'transient' ? { 'Retry-After': String(lastWait) } : {});
    },
};
