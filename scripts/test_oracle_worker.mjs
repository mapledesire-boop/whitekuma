/**
 * 測試館方 AI 代理（Cloudflare Worker）的邏輯
 * —— 不依賴網路、不依賴 Cloudflare，只驗純邏輯。
 *
 * 為什麼要測：
 *   Worker 是館方金鑰的守門人。邏輯錯了 → 可能是
 *     (a) 沒驗來源網域 → 別人拿你的代理當免費 AI 中轉站
 *     (b) 沒驗身份 → 沒登入的人也能消耗館方額度
 *     (c) 錯誤分類錯了 → 金鑰壞了卻顯示「神明沒回應」，管理者不知道要換金鑰
 *
 * 用法：node scripts/test_oracle_worker.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const workerSrc = fs.readFileSync(path.join(__dirname, 'worker', 'oracle-proxy.js'), 'utf8');

let pass = 0, fail = 0;
function ok(cond, label) {
    if (cond) { pass++; console.log('  ✓ ' + label); }
    else { fail++; console.log('  ✗ ' + label); }
}

console.log('【1】Worker 檔案存在且結構正確');
{
    ok(fs.existsSync(path.join(__dirname, 'worker', 'oracle-proxy.js')), 'worker/oracle-proxy.js 存在');
    ok(/export\s+default\s*\{[\s\S]*async\s+fetch\s*\(request,\s*env\)/.test(workerSrc), '有 default export fetch(request, env)');
    ok(/allowedOrigins\s*\(\s*env\s*\)/.test(workerSrc), '有讀取 ALLOWED_ORIGINS 的函式');
}

console.log('\n【2】金鑰不會外流（最重要）');
{
    /* 金鑰只能從 env 讀（secret），不能出現在回應裡 */
    ok(/env\.GEMINI_KEY/.test(workerSrc), 'Gemini 金鑰從 env（secret）讀');
    ok(/env\.GROQ_KEY/.test(workerSrc), 'Groq 金鑰從 env（secret）讀');
    /* 回應的欄位不能包含 key */
    const responses = workerSrc.match(/return\s+json\s*\(\s*\{[^}]*\}/g) || [];
    const leak = responses.some(r => /key/i.test(r) && !/no_provider_key|provider_key/.test(r));
    ok(!leak, '回應裡不會帶出金鑰');
    /* 金鑰不能出現在前端 */
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    ok(!/oraGeminiKey|oraGroqKey/.test(html), '後台不再有「金鑰輸入欄位」');
    ok(!/settingsState\.geminiKey|settingsState\.groqKey/.test(html), '前端不再持有金鑰');
    ok(/settingsState\.aiWorkerUrl/.test(html), '前端只存代理網址');
    /* 也不能存進 Firebase */
    ok(!/geminiKey\s*:|groqKey\s*:/.test(html), '儲存設定的 payload 裡沒有金鑰');
}

console.log('\n【3】來源網域白名單');
{
    ok(/origin_not_allowed/.test(workerSrc), '不允許的網域會被明確拒絕');
    ok(/if\s*\(!origin\s*\|\|\s*!allowed\.includes\(origin\)\)/.test(workerSrc), '網域不在白名單就拒絕');
    ok(/'https:\/\/mapledesire-boop\.github\.io'/.test(workerSrc), '預設白名單是館方自己的站');
    /* 也要檢查 Referer fallback */
    ok(/referer/.test(workerSrc), '沒有 Origin 時會看 Referer');
}

console.log('\n【4】必須驗身份（館方成員）');
{
    ok(/verifyFirebaseToken/.test(workerSrc), '有驗 Firebase ID token 的函式');
    ok(/not_authenticated/.test(workerSrc), '沒帶有效 token 會被拒絕');
    ok(/securetoken@system\.gserviceaccount\.com/.test(workerSrc), '用 Google 的 JWKS 驗簽');
    ok(/RS256/.test(workerSrc), '驗 RSA-SHA256 簽章');
    ok(/payload\.exp/.test(workerSrc), '檢查 token 過期時間');
    ok(/aud/.test(workerSrc), '檢查 aud（不可用別的專案的 token）');
}

console.log('\n【5】錯誤分類（讓管理者知道要換金鑰）');
{
    const cases = [
        ['API key not valid', 400, 'keyinvalid'],
        ['Invalid API Key', 401, 'keyinvalid'],
    ];
    for (const [msg, status, expect] of cases) {
        ok(new RegExp("status === " + status).test(workerSrc), status + ' 有被分類');
        ok(workerSrc.includes(msg) || workerSrc.includes('API_KEY_INVALID'), '認得「' + msg + '」');
    }
    ok(/kind:\s*'keyinvalid'/.test(workerSrc), '壞金鑰分類為 keyinvalid');
    ok(/kind:\s*'balance'/.test(workerSrc), '餘額不足分類為 balance');
    ok(/kind:\s*'daily'/.test(workerSrc), '每日額度用完分類為 daily');
    ok(/kind:\s*'transient'/.test(workerSrc), '只是太密分類為 transient');
    /* 順序：daily 必須在 transient 之前（429 同時可能是 RPM 與 RPD） */
    const dailyIdx = workerSrc.indexOf('repl(?:y|ies)');
    const transientIdx = workerSrc.indexOf("status === 429 || status === 503");
    ok(dailyIdx > 0 && transientIdx > 0 && dailyIdx < transientIdx,
        '「每日額度」判斷在「只是太密」之前');
}

console.log('\n【6】供應商順序與回退');
{
    const geminiIdx = workerSrc.indexOf("attempts.push({ provider: 'gemini'");
    const groqIdx = workerSrc.indexOf("attempts.push({ provider: 'groq'");
    ok(geminiIdx > 0 && groqIdx > 0 && geminiIdx < groqIdx, '順序是 Gemini → Groq');
    ok(/if\s*\(r\.status\s*>=\s*200\s*&&\s*r\.status\s*<\s*300\)/.test(workerSrc), '2xx 視為成功');
    ok(/cls\.retry/.test(workerSrc), '只是太密時不換家（讓前端倒數重試）');
    ok(/all_providers_failed/.test(workerSrc), '全部失敗時回明確錯誤');
    ok(/retryDelay/.test(workerSrc), '會從 Gemini 回應抓等待秒數');
    ok(/Retry-After/.test(workerSrc), '會用 Retry-After header');
}

console.log('\n【7】前端接線');
{
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    ok(html.includes('oracleIdToken'), '有 oracleIdToken 取身份證明');
    ok(/getIdToken\(\)/.test(html), '用 Firebase 的 getIdToken()');
    ok(/workerUrl:\s*workerUrl/.test(html), 'provider 鏈有帶 workerUrl');
    ok(/idToken:\s*idToken/.test(html), 'request 有帶 idToken');
    ok(/aiWorkerUrl/.test(html), '後台有代理網址欄位');
}

console.log('\n────────────────────────');
console.log('通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
if (fail > 0) process.exit(1);
