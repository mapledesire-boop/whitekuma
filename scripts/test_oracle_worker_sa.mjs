/**
 * 驗證 Worker 的 service account（OAuth 路線 B）邏輯：
 *   - 用真的 RSA key 簽出 JWT，確認簽章格式正確
 *   - mock 掉 token 端點，確認送出的請求符合 OAuth 2.0 JWT-bearer flow
 *   - 確認 access token 會被快取（不會每次都重新換）
 *   - 確認 private key 不會出現在任何回應裡
 *
 * 用法：node scripts/test_oracle_worker_sa.mjs
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mod = await import(path.join(__dirname, 'worker', 'oracle-proxy.js'));

let pass = 0, fail = 0;
function ok(cond, label) {
    if (cond) { pass++; console.log('  ✓ ' + label); }
    else { fail++; console.log('  ✗ ' + label); }
}

/* 產生一組真的 RSA key（測試用，不是任何人的憑證） */
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });

const SA_JSON = JSON.stringify({
    type: 'service_account',
    project_id: 'test-project',
    private_key_id: 'test-key-id',
    private_key: privatePem,
    client_email: 'test-sa@test-project.iam.gserviceaccount.com',
    client_id: '1234567890',
    token_uri: 'https://oauth2.googleapis.com/token',
});

/* mock token 端點 */
let tokenCalls = [];
let upstream = [];
globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
        tokenCalls.push({ body: String((opts && opts.body) || '') });
        return new Response(JSON.stringify({
            access_token: 'ya29.test-access-token',
            expires_in: 3600,
            token_type: 'Bearer',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [] }), { status: 200 });
    }
    const next = upstream.shift();
    if (!next) throw new Error('no upstream mock for ' + u);
    return new Response(JSON.stringify(next.body), {
        status: next.status,
        headers: next.headers || { 'content-type': 'application/json' },
    });
};

const ENV = {
    GEMINI_SERVICE_ACCOUNT_JSON: SA_JSON,
    FIREBASE_PROJECT_ID: 'bowling-team',
    ALLOWED_ORIGINS: 'https://mapledesire-boop.github.io',
};

function makeReq(body) {
    return new Request('https://proxy.example.workers.dev/', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'origin': 'https://mapledesire-boop.github.io',
        },
        body: JSON.stringify(body),
    });
}

/* 用真的簽章去驗 token 請求的格式 */
console.log('【1】JWT 簽章格式');
{
    mod.resetSaTokenCache();
    const tok = await mod.geminiAccessToken(ENV);
    ok(tok === 'ya29.test-access-token', '換到 access token');
    ok(tokenCalls.length === 1, '呼叫了 token 端點一次');

    const body = tokenCalls[0] ? tokenCalls[0].body : '';
    ok(body.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer'),
        'grant_type 是 jwt-bearer');
    ok(/assertion=/.test(body), '有送 assertion');

    /* 把 assertion 抽出來驗簽章 */
    const m = /assertion=([^&]+)/.exec(body);
    ok(!!m, 'assertion 抓得到');
    if (m) {
        const assertion = decodeURIComponent(m[1]);
        const parts = assertion.split('.');
        ok(parts.length === 3, 'JWT 是三段');
        const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        const claim = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        ok(header.alg === 'RS256', 'alg 是 RS256');
        ok(header.typ === 'JWT', 'typ 是 JWT');
        ok(claim.iss === 'test-sa@test-project.iam.gserviceaccount.com', 'iss 是 service account 信箱');
        ok(claim.aud === 'https://oauth2.googleapis.com/token', 'aud 是 token 端點');
        ok(claim.scope === 'https://www.googleapis.com/auth/cloud-platform', 'scope 是 cloud-platform');
        ok(typeof claim.exp === 'number' && claim.exp > Math.floor(Date.now() / 1000), 'exp 在未來');
        ok(typeof claim.iat === 'number', '有 iat');

        /* 驗簽章：用對應的 public key 驗 */
        const okSig = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, Buffer.from(parts[2], 'base64url'));
        ok(okSig, '簽章可以用對應的公鑰驗過（JWT 格式正確）');

        /* 換一個不同的 key 應該驗不過 */
        const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
        const badSig = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), other, Buffer.from(parts[2], 'base64url'));
        ok(!badSig, '換一把 key 就驗不過（不是亂簽的）');
    }
}

console.log('\n【2】access token 會被快取');
{
    mod.resetSaTokenCache();
    tokenCalls = [];
    await mod.geminiAccessToken(ENV);
    await mod.geminiAccessToken(ENV);
    await mod.geminiAccessToken(ENV);
    ok(tokenCalls.length === 1, `三次呼叫只換了一次 token（實際 ${tokenCalls.length} 次）`);
}

console.log('\n【3】private key 不會外洩');
{
    mod.resetSaTokenCache();
    tokenCalls = [];
    /* 換一次 token，檢查送出去的內容 */
    await mod.geminiAccessToken(ENV);
    const sent = tokenCalls.map(c => c.body).join('');
    ok(!sent.includes('PRIVATE KEY'), '送往 token 端點的內容不含 private key');
    ok(sent.includes('assertion='), '只送 assertion（簽好的 JWT）');
    ok(!/client_email/.test(sent), '不送 client_email 明文');
}

console.log('\n【3b】Worker 回應不含 private key');
{
    mod.resetSaTokenCache();
    upstream = [{ status: 401, body: { error: { status: 'UNAUTHENTICATED', message: 'x' } } }];
    const res = await mod.default.fetch(makeReq({ question: 'hi', systemPrompt: 's' }), ENV);
    const text = await res.text();
    ok(!text.includes('PRIVATE KEY'), '回應不含 private key');
    ok(!text.includes('BEGIN PRIVATE'), '回應不含 PEM 標頭');
}

console.log('\n【4】service account 壞掉時的行為');
{
    const badEnv = { ...ENV, GEMINI_SERVICE_ACCOUNT_JSON: 'not-json' };
    upstream = [];
    tokenCalls = [];
    const res = await mod.default.fetch(makeReq({ question: 'hi', systemPrompt: 's' }), badEnv);
    ok(res.status >= 400, '壞的 service account → 錯誤回應（不當成功）');
    const text = await res.text();
    ok(!text.includes('not-json'), '壞的 JSON 不會被回出來');
}

console.log('\n【5】呼叫 Gemini 的請求形狀（service account 路線）');
{
    mod.resetSaTokenCache();
    tokenCalls = [];
    let geminiCall = null;

    /* 簽一個「真的」Firebase ID token，並提供對應的 JWKS，
       這樣 Worker 的驗證會真的走過（不是繞過）。 */
    const idKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = idKey.publicKey.export({ format: 'jwk' });
    const now = Math.floor(Date.now() / 1000);
    const idHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-kid' })).toString('base64url');
    const idPayload = Buffer.from(JSON.stringify({
        iss: 'https://securetoken.google.com/bowling-team',
        aud: 'bowling-team',
        sub: 'uid_123',
        user_id: 'uid_123',
        exp: now + 3600,
        iat: now,
        firebase: { aud: 'bowling-team', sign_in_provider: 'google.com' },
    })).toString('base64url');
    const idSig = crypto.sign('RSA-SHA256', Buffer.from(idHeader + '.' + idPayload), idKey.privateKey).toString('base64url');
    const idToken = idHeader + '.' + idPayload + '.' + idSig;

    globalThis.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
            tokenCalls.push({ body: String((opts && opts.body) || '') });
            return new Response(JSON.stringify({ access_token: 'ya29.tok', expires_in: 3600 }), { status: 200 });
        }
        if (u.includes('googleapis.com/service_accounts')) {
            return new Response(JSON.stringify({
                keys: [{ kid: 'test-kid', kty: jwk.kty, alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }],
            }), { status: 200 });
        }
        if (u.includes('generativelanguage.googleapis.com')) {
            geminiCall = { url: u, headers: opts.headers, body: JSON.parse(opts.body) };
            return new Response(JSON.stringify({
                candidates: [{ content: { parts: [{ text: '籤王在此' }] } }],
            }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error('unexpected ' + u);
    };

    const req = new Request('https://proxy.example.workers.dev/', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            'origin': 'https://mapledesire-boop.github.io',
            'authorization': 'Bearer ' + idToken,
        },
        body: JSON.stringify({ question: '我該打幾號球', systemPrompt: '你是神明' }),
    });

    const res = await mod.default.fetch(req, ENV);
    const j = await res.json();
    ok(res.status === 200, '回應 200（真的 Firebase token 過了驗證）');
    ok(j.ok === true && j.text === '籤王在此', '回傳 AI 的文字');
    ok(j.provider === 'gemini', 'provider 是 gemini');

    ok(!!geminiCall, '有呼叫 Gemini');
    if (geminiCall) {
        ok(geminiCall.headers.Authorization === 'Bearer ya29.tok', '用 Bearer access token');
        ok(!geminiCall.headers['x-goog-api-key'], '沒有帶 API key（service account 路線）');
        ok(geminiCall.url.includes('gemini-3.5-flash-lite'), '用預設模型');
        ok(geminiCall.body.contents[0].parts[0].text === '我該打幾號球', 'body 有問題');
        ok(geminiCall.body.system_instruction.parts[0].text === '你是神明', 'body 有系統提示');
    }
}

console.log('\n【6】Firebase token 驗證的各種拒絕情況');
{
    /* 每次都要新的 JWKS 快取，所以換一组 key 測 */
    const makeIdToken = (overrides = {}, keyPair) => {
        const now = Math.floor(Date.now() / 1000);
        const payload = Object.assign({
            iss: 'https://securetoken.google.com/bowling-team',
            aud: 'bowling-team',
            sub: 'uid_123',
            user_id: 'uid_123',
            exp: now + 3600,
            iat: now,
            firebase: { aud: 'bowling-team' },
        }, overrides);
        const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })).toString('base64url');
        const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
        const s = crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), keyPair.privateKey).toString('base64url');
        return h + '.' + p + '.' + s;
    };

    const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = kp.publicKey.export({ format: 'jwk' });
    mod.resetJwksCache();
    globalThis.fetch = async (url) => {
        if (String(url).includes('service_accounts')) {
            return new Response(JSON.stringify({
                keys: [{ kid: 'k1', kty: jwk.kty, alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }],
            }), { status: 200 });
        }
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 });
    };

    const env2 = { ...ENV, GEMINI_KEY: 'AIzaTest' };
    const call = async (tok) => {
        const req = new Request('https://proxy.example.workers.dev/', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'origin': 'https://mapledesire-boop.github.io',
                'authorization': 'Bearer ' + tok,
            },
            body: JSON.stringify({ question: 'q', systemPrompt: 's' }),
        });
        const res = await mod.default.fetch(req, env2);
        return res.status;
    };

    ok(await call(makeIdToken({}, kp)) === 200, '有效的 token → 200');
    ok(await call(makeIdToken({ aud: 'other-project' }, kp)) === 401, 'aud 是別的專案 → 401');
    ok(await call(makeIdToken({ firebase: { aud: 'other-project' } }, kp)) === 401, 'firebase.aud 不符 → 401');
    ok(await call(makeIdToken({ exp: Math.floor(Date.now() / 1000) - 10 }, kp)) === 401, '已過期 → 401');
    ok(await call(makeIdToken({ iat: Math.floor(Date.now() / 1000) + 999 }, kp)) === 401, 'iat 在未來 → 401');
    ok(await call('not.a.jwt') === 401, '不是 JWT → 401');
    ok(await call('') === 401, '空 token → 401');

    /* 用別的 key 簽的 → 簽章不過 */
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    ok(await call(makeIdToken({}, other)) === 401, '簽章用別的 key → 401');
}

console.log('\n────────────────────────');
console.log('通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
if (fail > 0) process.exit(1);
