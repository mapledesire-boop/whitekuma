/**
 * 測試 AI provider 鏈規則（scripts/ai_provider_src.mjs）
 *
 * 測試策略：用 data URL import 避免 Node 快取同一個 URL 拿到舊 module。
 *   （「改了程式碼但測試還是舊結果」的靈異現象就是這樣來的。）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.join(__dirname, 'ai_provider_src.mjs');

/* 用 data URL import（Node 對同一個 data URL 會快取，所以每次帶不同 hash） */
const src = fs.readFileSync(srcPath, 'utf8');
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(src).toString('base64');
const mod = await import(dataUrl + '#' + Date.now());

let pass = 0;
let fail = 0;
const failures = [];

function eq(actual, expected, name) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) { pass++; return; }
    fail++;
    failures.push(name + '\n    期望: ' + e + '\n    實際: ' + a);
}
function ok(cond, name) {
    if (cond) { pass++; return; }
    fail++;
    failures.push(name + '\n    期望: truthy\n    實際: ' + JSON.stringify(cond));
}
function contains(hay, needle, name) {
    if (String(hay).includes(needle)) { pass++; return; }
    fail++;
    failures.push(name + '\n    期望包含: ' + needle + '\n    實際: ' + JSON.stringify(String(hay).slice(0, 200)));
}
function notContains(hay, needle, name) {
    if (!String(hay).includes(needle)) { pass++; return; }
    fail++;
    failures.push(name + '\n    期望不包含: ' + needle + '\n    實際: ' + JSON.stringify(String(hay).slice(0, 200)));
}

/* ---------- key 格式判斷 ---------- */
ok(mod.looksLikeGeminiKey('AIza' + 'FakeTestKey0000000000'), 'Gemini key 格式正確');
ok(!mod.looksLikeGeminiKey('AIza'), 'Gemini key 太短 → 不認');
ok(!mod.looksLikeGeminiKey('gsk_abc'), 'Groq key 不被當成 Gemini key');
ok(!mod.looksLikeGeminiKey(''), '空字串不是 Gemini key');
ok(!mod.looksLikeGeminiKey(null), 'null 不是 Gemini key');
ok(mod.looksLikeGroqKey('gsk_' + 'a'.repeat(30)), 'Groq key 格式正確');
ok(!mod.looksLikeGroqKey('gsk_short'), 'Groq key 太短 → 不認');

/* ---------- provider 鏈順序 ---------- */
{
    const chain = mod.buildProviderChain({});
    eq(chain.length, 1, '沒有任何 key → 只有 Pollinations 免鑰');
    eq(chain[0].provider, 'pollinations', '沒 key 時第一個是 Pollinations');
}
{
    const chain = mod.buildProviderChain({ geminiKey: 'AIzaSyX' });
    eq(chain.length, 2, '有 Gemini key → Gemini + Pollinations');
    eq(chain[0].provider, 'gemini', 'Gemini 在最前面');
    eq(chain[1].provider, 'pollinations', 'Pollinations 在最後（保底）');
}
{
    const chain = mod.buildProviderChain({ geminiKey: 'AIzaSyX', groqKey: 'gsk_x' });
    eq(chain.length, 3, '兩個 key → 三家');
    eq(chain.map(c => c.provider), ['gemini', 'groq', 'pollinations'], '順序：Gemini → Groq → Pollinations');
}
{
    const chain = mod.buildProviderChain({ groqKey: 'gsk_x' });
    eq(chain.map(c => c.provider), ['groq', 'pollinations'], '只有 Groq key → Groq + Pollinations');
}
{
    const chain = mod.buildProviderChain({ geminiKey: '   ' });
    eq(chain.length, 1, '只有空白 → 視為沒有 key');
}
{
    const chain = mod.buildProviderChain({ geminiKey: 'AIzaSyX', geminiModel: 'gemini-2.5-flash' });
    eq(chain[0].model, 'gemini-2.5-flash', '可以指定 Gemini 模型');
}

/* ---------- Worker 代理：正式路線 ---------- */
{
    const chain = mod.buildProviderChain({ workerUrl: 'https://proxy.example.workers.dev' });
    eq(chain.map(c => c.provider), ['worker', 'pollinations'], '有代理 → Worker + Pollinations 保底');
    eq(chain[0].provider, 'worker', 'Worker 在最前面（館方的額度優先）');
}
{
    /* ⚠️ 有了 Worker 就不要再前端直連金鑰：
       金鑰在 Worker 裡，前端不需要也不該知道。 */
    const chain = mod.buildProviderChain({
        workerUrl: 'https://proxy.example.workers.dev',
        geminiKey: 'AIzaSyX',
        groqKey: 'gsk_x',
    });
    eq(chain.map(c => c.provider), ['worker', 'pollinations'],
        '有 Worker 時不再有前端直連金鑰的節點');
}
{
    const chain = mod.buildProviderChain({ workerUrl: '  https://proxy.example.workers.dev  ' });
    eq(chain[0].provider, 'worker', '網址有空白 → 仍算有 Worker');
}
{
    const chain = mod.buildProviderChain({ workerUrl: '' });
    eq(chain.map(c => c.provider), ['pollinations'], '空的 Worker 網址 → 只有免鑰');
}

/* ---------- Worker 的 request 形狀 ---------- */
{
    const req = mod.buildRequest('worker', 'worker', '你是神明', '我該打幾號球', {
        workerUrl: 'https://proxy.example.workers.dev/',
        idToken: 'tok_abc',
    });
    eq(req.url, 'https://proxy.example.workers.dev', '尾斜線會被去掉');
    eq(req.headers.Authorization, 'Bearer tok_abc', '帶上 Firebase ID token');
    eq(req.body.question, '我該打幾號球', 'body 有問題');
    eq(req.body.systemPrompt, '你是神明', 'body 有系統提示');
}

/* ---------- Worker 的回應解析 ---------- */
{
    ok(mod.extractText('worker', { ok: true, provider: 'gemini', text: ' 籤王在此 ' }) === '籤王在此',
        'Worker 成功回應抽出文字');
    ok(mod.extractText('worker', { ok: false, error: 'x' }) === null, 'Worker 失敗回應 → null');
    ok(mod.extractText('worker', { ok: true, text: '   ' }) === null, 'Worker 空白回應 → null');
}
{
    /* Worker 自己分類好了，前端要沿用它的判斷 */
    const e = mod.extractError('worker', { error: 'all_providers_failed', kind: 'daily', wait: 0 });
    eq(e.code, 'FREE_LIMIT', 'Worker 的 daily → FREE_LIMIT');
    const e2 = mod.extractError('worker', { error: 'all_providers_failed', kind: 'keyinvalid' });
    eq(e2.code, 'API_KEY_INVALID', 'Worker 的 keyinvalid → API_KEY_INVALID');
    const e3 = mod.extractError('worker', { error: 'all_providers_failed', kind: 'transient', wait: 30 });
    eq(e3.code, 'RATE_LIMIT', 'Worker 的 transient → RATE_LIMIT');
    eq(e3.wait, 30, 'Worker 帶回等待秒數');
}
{
    const cls = mod.classifyError(429, mod.extractError('worker', { kind: 'transient', wait: 30 }), null);
    eq(cls.kind, 'transient', 'Worker transient → 分類為 transient');
    ok(cls.retry === true, 'transient 會重試（同一家，不換）');
}
{
    const cls2 = mod.classifyError(503, mod.extractError('worker', { kind: 'daily' }), null);
    eq(cls2.kind, 'daily', 'Worker daily → 分類為 daily');
    ok(cls2.fallback === true, 'daily 會換下一家');
}

/* ---------- shouldFallback：哪些錯誤要換下一家 ---------- */
ok(!mod.shouldFallback(200, { code: '' }), '成功不換');
/* 429 不在 shouldFallback 裡判：Gemini 的 RPM 與 RPD 都用 RESOURCE_EXHAUSTED，
   只有訊息內容能分辨「太密」與「每日額度用完」→ 交給 classifyError。 */
ok(!mod.shouldFallback(429, { code: 'RESOURCE_EXHAUSTED', message: 'Requests per minute' }), '429 不直接判 → 交給 classifyError');
ok(mod.shouldFallback(402, { code: 'FREE_LIMIT' }), '402 → 換下一家');
ok(mod.shouldFallback(400, { code: '', message: 'API key not valid. Please pass a valid API key.' }), 'Gemini key 無效 → 換下一家');
ok(mod.shouldFallback(403, { code: 'PERMISSION_DENIED' }), '403（網域限制擋）→ 換下一家');
ok(mod.shouldFallback(402, { code: 'INSUFFICIENT_BALANCE' }), '餘額不足 → 換下一家');
ok(!mod.shouldFallback(200, { code: '' }), '成功不換');
ok(!mod.shouldFallback(500, { code: 'INTERNAL' }), '伺服器錯誤不換（該重試）');
ok(!mod.shouldFallback(404, { code: 'NOT_FOUND' }), '404 不換');

/* ---------- isTransient：只是太密 → 同家重試 ---------- */
ok(mod.isTransient(429, { code: 'RATE_LIMIT' }), '429 → 太密');
ok(mod.isTransient(503, { code: '' }), '503 → 暫時性');
ok(!mod.isTransient(402, { code: 'FREE_LIMIT' }), '402 不是太密');

/* ---------- parseRetrySeconds ---------- */
eq(mod.parseRetrySeconds('Retry after 28s', '', 45), 28, 'Pollinations 格式 Retry after 28s');
eq(mod.parseRetrySeconds('{"error":{"details":[{"retryDelay":"21s"}]}}', '', 45), 21, 'Gemini retryDelay 格式');
eq(mod.parseRetrySeconds('', '13', 45), 13, 'Retry-After header 優先');
eq(mod.parseRetrySeconds('', 'abc', 45), 45, 'header 不是數字 → 用 fallback');
eq(mod.parseRetrySeconds('沒有秒數', '', 30), 30, '訊息沒數字 → 用 fallback');
eq(mod.parseRetrySeconds('沒有秒數', '', 0), 45, 'fallback 不合法 → 用預設 45');

/* ---------- isDailyLimitMessage ---------- */
ok(mod.isDailyLimitMessage('Free limit reached: 30 replies a day per network.'), 'Pollinations 每日額度訊息');
ok(mod.isDailyLimitMessage('Quota exceeded for quota metric: Requests per day'), 'Gemini 每日額度訊息');
ok(!mod.isDailyLimitMessage('Quota exceeded for quota metric: Requests per minute'), '每分鐘不是每日');

/* ---------- classifyError ---------- */
{
    const r = mod.classifyError(429, { code: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for quota metric: Requests per day' }, '');
    eq(r.kind, 'daily', '每日額度 → kind=daily');
    eq(r.retry, false, '每日額度不重試');
    eq(r.fallback, true, '每日額度要換下一家');
    eq(r.wait, 0, '每日額度不等待');
}
{
    const r = mod.classifyError(429, { code: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for quota metric: Requests per minute' }, '');
    eq(r.kind, 'transient', '每分鐘限制 → transient');
    eq(r.retry, true, 'transient 會重試');
    eq(r.fallback, false, 'transient 不換 provider');
    ok(r.wait > 0, 'transient 有等待秒數');
}
{
    /* Gemini 的 RPD 用完也是 RESOURCE_EXHAUSTED，靠訊息分辨 */
    const r = mod.classifyError(429, { code: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for quota metric: Requests per day' }, '');
    eq(r.kind, 'daily', '每日額度（429 + per day）→ daily');
    eq(r.fallback, true, '每日額度要換下一家');
}
{
    const r = mod.classifyError(402, { code: 'FREE_LIMIT', message: 'Free limit reached: 30 replies a day per network.' }, '');
    eq(r.kind, 'daily', 'Pollinations 402 → daily');
    eq(r.fallback, true, '402 要換下一家');
}
{
    const r = mod.classifyError(400, { code: '', message: 'API key not valid.' }, '');
    eq(r.kind, 'keyinvalid', 'key 無效 → keyinvalid');
    eq(r.fallback, true, 'key 無效要換下一家');
    contains(r.message, '管理者需要更新', 'key 無效要提醒管理者');
}
{
    const r = mod.classifyError(402, { code: 'INSUFFICIENT_BALANCE', message: 'not enough balance' }, '');
    eq(r.kind, 'balance', '餘額不足 → balance');
}
{
    const r = mod.classifyError(500, { code: 'INTERNAL', message: 'boom' }, '');
    eq(r.kind, 'unknown', '其他錯誤 → unknown');
    eq(r.fallback, false, 'unknown 不換 provider');
}
/* ---------- Worker 401 = 「你還沒登入」，不是「金鑰壞了」 ----------
   兩者 HTTP 狀態可能一樣（401），但處理方式完全不同：
   前者要隊友自己去登入，後者要管理者換金鑰。
   實測 bug（2026-12-31）：未登入時隊友看到的是「每日額度用完」，
   誤導成服務端問題；正確訊息要指向「先登入」。 */
{
    const ex = mod.extractError('worker', { error: 'not_authenticated' });
    eq(ex.code, 'NOT_AUTHENTICATED', 'Worker not_authenticated → NOT_AUTHENTICATED');
    const r = mod.classifyError(401, ex, null);
    eq(r.kind, 'login', 'Worker 401 → login（不是 keyinvalid）');
    contains(r.message, '登入', 'login 訊息要提到登入');
    ok(!/金鑰/.test(r.message), 'login 訊息不該提到金鑰失效');
}
{
    const ex2 = mod.extractError('worker', { error: 'not_authenticated' });
    const r2 = mod.classifyError(401, ex2, null);
    ok(r2.kind !== 'keyinvalid', '未登入不可被判成金鑰失效');
}

/* ---------- buildRequest：各家請求形狀 ---------- */
{
    const r = mod.buildRequest('gemini', 'gemini-2.5-flash-lite', '你是土地公', '今天該打球嗎？', { geminiKey: 'AIzaSyX' });
    contains(r.url, 'generativelanguage.googleapis.com/v1beta/models/', 'Gemini 端點正確');
    contains(r.url, ':generateContent', 'Gemini 用 generateContent');
    eq(r.headers['x-goog-api-key'], 'AIzaSyX', 'Gemini key 放 x-goog-api-key header');
    ok(!r.url.includes('AIzaSyX'), 'Gemini key 不放 query（避免出現在網址）');
    eq(r.body.system_instruction.parts[0].text, '你是土地公', 'Gemini system_instruction 正確');
    eq(r.body.contents[0].parts[0].text, '今天該打球嗎？', 'Gemini user content 正確');
}
{
    const r = mod.buildRequest('groq', 'qwen/qwen3.8-27b', '你是濟公', '我會贏嗎？', { groqKey: 'gsk_x' });
    contains(r.url, 'api.groq.com/openai/v1/chat/completions', 'Groq 端點正確');
    eq(r.headers['Authorization'], 'Bearer gsk_x', 'Groq 用 Bearer');
    eq(r.body.messages[0].role, 'system', 'Groq system message');
    eq(r.body.messages[1].content, '我會贏嗎？', 'Groq user message');
}
{
    const r = mod.buildRequest('pollinations', 'openai-fast', '你是石頭公', '吃什麼？', { referrer: 'https://mapledesire-boop.github.io/whitekuma/' });
    contains(r.url, 'text.pollinations.ai/openai-fast', 'Pollinations 端點正確');
    ok(!r.headers.Authorization, 'Pollinations 免鑰沒有 Authorization');
    eq(r.body.private, true, 'Pollinations 免鑰要帶 private');
    eq(r.body.referrer, 'https://mapledesire-boop.github.io/whitekuma/', 'Pollinations 免鑰要帶 referrer');
}
{
    const r = mod.buildRequest('gemini', 'gemini-2.5-flash', 'x', 'y', { geminiKey: 'AIzaSyX' });
    ok(!('private' in r.body), 'Gemini 路徑不帶 private');
    ok(!('referrer' in r.body), 'Gemini 路徑不帶 referrer');
}

/* ---------- extractText ---------- */
{
    const t = mod.extractText('gemini', { candidates: [{ content: { parts: [{ text: '宜打球' }] } }] });
    eq(t, '宜打球', 'Gemini 取文字');
}
{
    const t = mod.extractText('gemini', { candidates: [{ content: { parts: [{ text: '宜' }, { text: '打球' }] } }] });
    eq(t, '宜打球', 'Gemini 多個 part 串起來');
}
{
    const t = mod.extractText('groq', { choices: [{ message: { content: '阿彌陀佛' } }] });
    eq(t, '阿彌陀佛', 'Groq 取文字');
}
{
    const t = mod.extractText('pollinations', { choices: [{ message: { content: '隨緣' } }] });
    eq(t, '隨緣', 'Pollinations 取文字');
}
eq(mod.extractText('gemini', { candidates: [] }), null, '沒有候選 → null');
eq(mod.extractText('gemini', { candidates: [{ content: { parts: [] } }] }), null, '沒有 part → null');
eq(mod.extractText('groq', { choices: [] }), null, '沒有 choices → null');
eq(mod.extractText('groq', null), null, 'null 回應 → null');
eq(mod.extractText('gemini', { candidates: [{ content: { parts: [{ text: '   ' }] } }] }), null, '空白文字 → null');

/* ---------- extractError ---------- */
{
    const e = mod.extractError('gemini', { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } });
    eq(e.code, 'RESOURCE_EXHAUSTED', 'Gemini 錯誤 code 取 status');
    eq(e.message, 'quota', 'Gemini 錯誤訊息');
}
{
    const e = mod.extractError('pollinations', { error: { code: 'FREE_LIMIT', message: 'limit reached' } });
    eq(e.code, 'FREE_LIMIT', 'Pollinations 錯誤 code');
}
{
    const e = mod.extractError('groq', null);
    eq(e.code, '', 'null 回應 → 空 code');
    eq(e.message, '', 'null 回應 → 空 message');
}

/* ---------- 訊息用語（台灣繁體） ---------- */
{
    const m = mod.quotaMessage('daily');
    contains(m, '力氣用完了', '每日額度訊息用白話');
    contains(m, '明天會恢復', '每日額度要說明恢復時間');
    contains(m, '不解籤', '每日額度要明講不解籤');
    ok(!m.includes('简'), '訊息不含簡體字');
}
{
    const m = mod.quotaMessage('transient', 30);
    contains(m, '30 秒', 'transient 訊息要帶秒數');
    contains(m, '自動再試', 'transient 訊息要說會自動重試');
}

/* ---------- 輸出 ---------- */
console.log('─'.repeat(46));
if (fail === 0) {
    console.log('✅ 通過 ' + pass + ' 項，失敗 0 項');
} else {
    console.log('❌ 通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
    console.log('');
    for (const f of failures) console.log('  ✗ ' + f);
    process.exitCode = 1;
}
