/* 測試 Pollinations BYOP 規則（不依賴瀏覽器、不呼叫網路） */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.join(__dirname, 'pollinations_byop_src.mjs');
const s = fs.readFileSync(srcPath, 'utf8');

/* 把 src 轉成可 import 的資料 URL（避免 Node 快取舊 module） */
const mod = await import('data:text/javascript;base64,' + Buffer.from(s).toString('base64'));

let pass = 0, fail = 0;
const failures = [];
function eq(actual, expected, name) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; }
  else { fail++; failures.push(name + '\n    期望: ' + e + '\n    實際: ' + a); }
}
function ok(v, name) { eq(!!v, true, name); }

/* ── 常數 ── */
eq(mod.POLL_ENTER_URL, 'https://enter.pollinations.ai', 'ENTER_URL');
eq(mod.POLL_GEN_URL, 'https://gen.pollinations.ai', 'GEN_URL');
ok(mod.POLL_FREE_TEXT_MODELS.length >= 2, '免費模型清單至少兩個');
ok(mod.POLL_PAID_TEXT_MODELS.length >= 3, '付費模型清單至少三個');

/* ── base64url ── */
eq(mod.base64UrlEncode(new Uint8Array([251, 255, 190])), '-_--', 'base64url 換符號並去掉補位');
eq(mod.base64UrlEncode(new Uint8Array([0])), 'AA', 'base64url 去掉 = 補位');

/* ── 授權網址 ── */
{
  const url = mod.buildAuthorizeUrl({
    clientId: 'pk_test',
    redirectUri: 'https://example.com/cb',
    state: 'st4te',
    codeChallenge: 'chal',
    scope: 'profile usage',
    models: 'text',
    budget: 5,
    expiry: 30,
  });
  ok(url.startsWith('https://enter.pollinations.ai/authorize?'), 'authorize 網址基底');
  const u = new URL(url);
  eq(u.searchParams.get('response_type'), 'code', 'response_type=code');
  eq(u.searchParams.get('client_id'), 'pk_test', '帶 client_id');
  eq(u.searchParams.get('redirect_uri'), 'https://example.com/cb', '帶 redirect_uri');
  eq(u.searchParams.get('state'), 'st4te', '帶 state');
  eq(u.searchParams.get('code_challenge'), 'chal', '帶 code_challenge');
  eq(u.searchParams.get('code_challenge_method'), 'S256', 'code_challenge_method=S256');
  eq(u.searchParams.get('scope'), 'profile usage', '帶 scope');
  eq(u.searchParams.get('models'), 'text', '帶 models');
  eq(u.searchParams.get('budget'), '5', '帶 budget');
  eq(u.searchParams.get('expiry'), '30', '帶 expiry');
}

/* ── callback 解析 ── */
eq(mod.parseCallback('?code=abc&state=xyz'), { code: 'abc', state: 'xyz', error: null }, '解析 callback');
eq(mod.parseCallback('?error=access_denied&state=xyz').error, 'access_denied', '解析 callback 錯誤');
eq(mod.parseCallback(''), { code: null, state: null, error: null }, '空 callback');

/* ── token 效期 ── */
const NOW = 1700000000000;
eq(mod.tokenUsable({ access_token: 'sk_a', expires_at: NOW + 3600000 }, NOW), true, '還沒到期 → 可用');
eq(mod.tokenUsable({ access_token: 'sk_a', expires_at: NOW + 1000 }, NOW), false, '快到期 → 不可用（5 分鐘內）');
eq(mod.tokenUsable({ access_token: 'sk_a', expires_at: NOW - 1000 }, NOW), false, '已過期 → 不可用');
eq(mod.tokenUsable({ access_token: 'sk_a' }, NOW), true, '沒記錄到期 → 可用');
eq(mod.tokenUsable(null, NOW), false, '沒有 token → 不可用');
eq(mod.tokenUsable({ expires_at: NOW + 3600000 }, NOW), false, '沒有 access_token → 不可用');

/* 到期時間計算 */
{
  const before = Date.now();
  const t = mod.tokenExpiryMs({ expires_in: 3600 }, 30);
  ok(t >= before + 3600 * 1000 - 50, 'expires_in 換算成毫秒');
  const t2 = mod.tokenExpiryMs({}, 7);
  ok(t2 >= before + 7 * 24 * 3600 * 1000 - 50, '沒有 expires_in 用 expiryDays');
  const t3 = mod.tokenExpiryMs({}, 0);
  ok(t3 >= before + mod.POLL_DEFAULT_EXPIRY_DAYS * 24 * 3600 * 1000 - 50, 'expiryDays 無效時用預設');
}

/* ── 額度錯誤分類（最關鍵：不該扣使用者次數的情況） ── */
{
  /* 匿名每日額度用完 */
  const dailyMsg = 'Free limit reached: 30 replies a day per network. It resets at 00:00 UTC, in 10 hours.';
  const c = mod.classifyError(402, { code: 'FREE_LIMIT', message: dailyMsg }, null);
  eq(c.kind, 'daily', '每日額度用完 → daily');
  eq(c.retry, false, '每日額度用完 → 不自動重試');
  eq(c.wait, 0, '每日額度用完 → 等待 0');
  ok(c.message.includes('力氣用完了'), '每日額度用完 → 講明原因');
  ok(!c.message.includes('休息中'), '每日額度用完 → 不是「休息中」');

  /* 餘額不足（有 key 時） */
  const b = mod.classifyError(402, { code: 'INSUFFICIENT_BALANCE', message: 'no balance' }, null);
  eq(b.kind, 'balance', '餘額不足 → balance');
  eq(b.retry, false, '餘額不足 → 不自動重試');
  ok(b.message.includes('餘額'), '餘額不足 → 提到餘額');

  const kb = mod.classifyError(402, { code: 'KEY_BUDGET_EXHAUSTED', message: 'x' }, null);
  eq(kb.kind, 'balance', 'key 額度用完 → balance');

  /* 太密 → 自動重試 */
  const tr = mod.classifyError(429, { code: 'RATE_LIMIT', message: 'Retry after 28s' }, null);
  eq(tr.kind, 'transient', '429 → transient');
  eq(tr.retry, true, '429 → 自動重試');
  eq(tr.wait, 28, '429 → 抓出等待秒數');
  ok(tr.message.includes('28 秒'), '429 → 訊息含秒數');

  /* Retry-After header 優先 */
  const tr2 = mod.classifyError(429, { code: 'RATE_LIMIT', message: 'Retry after 28s' }, '90');
  eq(tr2.wait, 90, 'Retry-After header 優先於訊息內秒數');

  /* 503 服務端暫時故障 → 自動重試 */
  const s5 = mod.classifyError(503, { code: 'X', message: 'provider' }, null);
  eq(s5.kind, 'transient', '503 → transient');
  eq(s5.retry, true, '503 → 自動重試');

  /* 401 → 不是額度問題（要重新授權） */
  const u4 = mod.classifyError(401, { code: 'UNAUTHORIZED', message: 'bad key' }, null);
  eq(u4.kind, 'unknown', '401 → unknown');
  eq(u4.retry, false, '401 → 不自動重試');

  /* 500 → 未知 */
  const e5 = mod.classifyError(500, { code: 'X', message: 'boom' }, null);
  eq(e5.kind, 'unknown', '500 → unknown');
}

/* ── isDailyLimitMessage ── */
eq(mod.isDailyLimitMessage('Free limit reached: 30 replies a day per network.'), true, '每日額度訊息');
eq(mod.isDailyLimitMessage('1 reply every 45 seconds per network'), false, '太密訊息不是每日額度');
eq(mod.isDailyLimitMessage(''), false, '空訊息');

/* ── parseRetrySeconds ── */
eq(mod.parseRetrySeconds('Retry after 28s', null, 45), 28, '抓 Retry after Ns');
eq(mod.parseRetrySeconds('', '12', 45), 12, 'header 優先');
eq(mod.parseRetrySeconds('nothing', null, 45), 45, '都沒有 → 用預設');
eq(mod.parseRetrySeconds('', null, 0), 45, '預設值無效 → 45');

/* ── 模型挑選 ── */
eq(mod.pickModel('openai-fast', false), 'openai-fast', '指定模型優先');
eq(mod.pickModel(null, false), 'openai-fast', '沒 key → 免費模型');
eq(mod.pickModel(null, true), mod.POLL_PAID_TEXT_MODELS[0], '有 key → 便宜付費模型');

/* ── 模型權限 ── */
eq(mod.modelAllowedByToken({ models: ['text'] }, 'openai-fast'), true, 'text 類別涵蓋文字模型');
eq(mod.modelAllowedByToken({ models: ['image'] }, 'openai-fast'), false, 'image 類別不含文字模型');
eq(mod.modelAllowedByToken({ models: ['openai-fast'] }, 'openai-fast'), true, '明確列出 → 允許');
eq(mod.modelAllowedByToken({ models: ['openai'] }, 'openai-fast'), false, '沒列出的模型 → 不允許');
eq(mod.modelAllowedByToken(null, 'openai-fast'), true, '沒記錄限制 → 允許');

/* ── redirect_uri 檢查 ── */
eq(mod.redirectUriAllowed('https://mapledesire-boop.github.io/whitekuma/', false), true, 'https 正式站允許（無 App Key）');
eq(mod.redirectUriAllowed('http://localhost:3004/index.html', false), true, 'loopback http 允許');
eq(mod.redirectUriAllowed('http://example.com/', false), false, '非 loopback 的 http 不允許');
eq(mod.redirectUriAllowed('https://example.com/#x', false), false, '帶 fragment 不允許');
eq(mod.redirectUriAllowed('', false), false, '空 redirect 不允許');
eq(mod.redirectUriAllowed('not a url', false), false, '不是合法網址不允許');

/* ── 報告 ── */
console.log('通過 ' + pass + ' 項，失敗 ' + fail + ' 項');
if (fail) {
  console.log('\n失敗明細：');
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
