/*! 求神問卜：Pollinations BYOP（使用者授權）規則
 *
 * 為什麼要有這一層：
 *   免鑰端點（text.pollinations.ai）的每日額度是「per network（per IP）」，
 *   不是 per user。保齡球館全館共用一個 WiFi → 30 則是全館共用，
 *   用完之後整館都問不到（看起來就像「每次都是陰」）。
 *   有 key 時額度變成 per account（免費模型 20 RPM / 2000 per 24h），
 *   而且官方明講：BYOP 的每個使用者有自己的一份額度，
 *   「including when the app sends requests from a shared IP」。
 *
 *   但 sk_ 是 secret key，官方文件明令不可放進瀏覽器。
 *   所以合法路徑是 BYOP：使用者自己授權、拿到自己那把 scoped sk_，
 *   只存在他的 sessionStorage（關掉分頁即失效），不落地到本站任何地方。
 *   PKCE 不需要 client secret，所以純靜態站也能做（token endpoint
 *   的 token_endpoint_auth_methods_supported = ["none"]）。
 *
 * 這個檔案只放「純邏輯」：不含網路呼叫，方便測試。
 * 網路呼叫留在 index.html（要處理 sessionStorage、CORS、錯誤訊息）。
 */

/* Pollinations 端點 */
export const POLL_ENTER_URL = 'https://enter.pollinations.ai';
export const POLL_GEN_URL = 'https://gen.pollinations.ai';

/* sessionStorage 的 key（只存使用者自己那把授權來的 key） */
export const POLL_TOKEN_KEY = 'pollinationsByopToken';
export const POLL_VERIFIER_KEY = 'pollinationsByopVerifier';
export const POLL_STATE_KEY = 'pollinationsByopState';

/* 授權來的 key 的有效期限（天）。到期就請使用者重新授權。 */
export const POLL_DEFAULT_EXPIRY_DAYS = 30;

/* 免費模型名單（0 價但需要帳戶有正向餘額）。
   便宜、速度快、適合算籤這種短回應。 */
export const POLL_FREE_TEXT_MODELS = [
  'openai-fast',
  'openai',
];

/* 有 key 時可用的付費模型（依 per 1M token 價格從低到高）。
   餘額不足時可以退到便宜的模型，但別退到貴的。 */
export const POLL_PAID_TEXT_MODELS = [
  'upstage/solar-mini-4-5',
  'qwen/qwen4-35b-a3b',
  'mistralai/mistral-5-nano',
  'deepseek/deepseek-v4.1-flash-1214',
  'openai/gpt-5.4-nano',
];

/* base64url（PKCE 要用；不要 '=' 補位） */
export function base64UrlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/* 產生 PKCE verifier（43~128 字元） */
export function randomVerifier() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/* 產生 CSRF state */
export function randomState() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/* verifier → S256 code_challenge */
export async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

/* 組出 authorize 網址 */
export function buildAuthorizeUrl(opts) {
  const o = opts || {};
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: o.clientId || '',
    redirect_uri: o.redirectUri || '',
    state: o.state || '',
    code_challenge: o.codeChallenge || '',
    code_challenge_method: 'S256',
  });
  if (o.scope) params.set('scope', o.scope);
  if (o.models) params.set('models', o.models);
  if (o.budget) params.set('budget', String(o.budget));
  if (o.expiry) params.set('expiry', String(o.expiry));
  return POLL_ENTER_URL + '/authorize?' + params.toString();
}

/* 檢查 callback 網址上的 code / state */
export function parseCallback(search) {
  const params = new URLSearchParams(search || '');
  const code = params.get('code');
  const state = params.get('state');
  const error = params.get('error');
  return { code: code, state: state, error: error };
}

/* 判斷這把 token 還能不能用
   token = { access_token, expires_at }（expires_at 是毫秒時間戳） */
export function tokenUsable(token, nowMs) {
  if (!token || !token.access_token) return false;
  const now = typeof nowMs === 'number' ? nowMs : Date.now();
  /* 到期前 5 分鐘就當作不可用，避免用剛好失效的 key */
  if (!token.expires_at) return true;
  return Number(token.expires_at) - now > 5 * 60 * 1000;
}

/* 從 token 回應算出到期時間（毫秒）
   expires_in 是秒數；沒有就用 expiryDays 當天數。 */
export function tokenExpiryMs(tokenResp, expiryDays) {
  const days = Number(expiryDays) > 0 ? Number(expiryDays) : POLL_DEFAULT_EXPIRY_DAYS;
  if (tokenResp && Number.isFinite(Number(tokenResp.expires_in)) && Number(tokenResp.expires_in) > 0) {
    return Date.now() + Number(tokenResp.expires_in) * 1000;
  }
  return Date.now() + days * 24 * 60 * 60 * 1000;
}

/* 判斷錯誤是不是「每日額度用完」這類的服務端額度問題。
   這些情況「使用者其實沒問到」，不該扣他的次數。 */
export function isQuotaError(status, errorObj) {
  const code = (errorObj && errorObj.code) || '';
  const msg = (errorObj && errorObj.message) || '';
  /* 免費額度用完（匿名層級：per IP） */
  if (code === 'FREE_LIMIT') return true;
  /* 有 key 時餘額不足 / key 額度用完 → 也是額度問題，不是神明不回應 */
  if (code === 'INSUFFICIENT_BALANCE') return true;
  if (code === 'KEY_BUDGET_EXHAUSTED') return true;
  if (code === 'QUEST_POLLEN_ONLY') return true;
  if (code === 'QUEST_POLLEN_RESTRICTED') return true;
  if (status === 402) return true;
  /* 429 = 這是「太密了」，會自動重試，不是不扣次數的理由 */
  return false;
}

/* 判斷是不是「只是太密、稍後可重試」 */
export function isTransientError(status, errorObj) {
  const code = (errorObj && errorObj.code) || '';
  if (code === 'RATE_LIMIT' || code === 'community_model_rate_limit') return true;
  if (status === 429) return true;
  if (status === 503) return true;
  return false;
}

/* 從錯誤訊息裡抓出要等幾秒
   - 匿名端點舊格式：'Retry after 28s'
   - 429 的 Retry-After header
   - 兩者都沒有 → 用預設值 */
export function parseRetrySeconds(message, headerValue, fallback) {
  const dflt = Number.isFinite(Number(fallback)) && Number(fallback) > 0 ? Number(fallback) : 45;
  if (headerValue) {
    const n = parseInt(headerValue, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const m = /Retry after\s*(\d+)\s*s/i.exec(message || '');
  if (m) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return dflt;
}

/* 從錯誤訊息判斷是不是「每日額度用完（要等隔天）」而不是「只是太密」。
   匿名端點會說 '30 replies a day per network' → 隔天 00:00 UTC 恢復。 */
export function isDailyLimitMessage(message) {
  return /(\d+)\s*repl(?:y|ies)\s*a\s*day/i.test(message || '');
}

/* 這個錯誤要跟使用者說什麼（台灣繁體用語） */
export function quotaMessage(kind, waitSec) {
  if (kind === 'daily') {
    return '神明今天的力氣用完了（免費 AI 每日額度已用完，明天會恢復），今天就不解籤了 🙏';
  }
  if (kind === 'balance') {
    return '神明今天的力氣用完了（Pollinations 帳戶餘額不足），今天就不解籤了 🙏';
  }
  if (kind === 'transient') {
    return '神明正在休息中（AI 額度約每 45 秒恢復一次），' + (waitSec || 45) + ' 秒後會自動再試一次 🙏';
  }
  return '神明沒有回應，請再試一次';
}

/* 依錯誤分類，回傳 { kind, wait, retry, message }
   kind: 'daily' | 'balance' | 'transient' | 'unknown' */
export function classifyError(status, errorObj, headerValue) {
  const msg = (errorObj && errorObj.message) || '';
  if (isDailyLimitMessage(msg)) {
    return { kind: 'daily', wait: 0, retry: false, message: quotaMessage('daily') };
  }
  if (isQuotaError(status, errorObj)) {
    const code = (errorObj && errorObj.code) || '';
    const balance = (code === 'INSUFFICIENT_BALANCE' || code === 'KEY_BUDGET_EXHAUSTED'
      || code === 'QUEST_POLLEN_ONLY' || code === 'QUEST_POLLEN_RESTRICTED');
    return {
      kind: balance ? 'balance' : 'daily',
      wait: 0,
      retry: false,
      message: quotaMessage(balance ? 'balance' : 'daily'),
    };
  }
  if (isTransientError(status, errorObj)) {
    const wait = parseRetrySeconds(msg, headerValue, 45);
    return { kind: 'transient', wait: wait, retry: true, message: quotaMessage('transient', wait) };
  }
  return { kind: 'unknown', wait: 0, retry: false, message: quotaMessage('unknown') };
}

/* redirect_uri 能不能用？
   Pollinations 的規則（shared/auth/redirect-uri.ts）：
     - 沒有 App Key（client_id 空）→ 不做白名單比對，redirect_uri 可自由指定。
       但仍要求 https（loopback http 除外），且不能帶 fragment。
     - 有 App Key → redirect_uri 必須「完全命中」該 App Key 註冊的清單：
       scheme + host + path 完全相同（host 小寫、path 尾斜線可忽略），
       query 在註冊有帶時也要完全相同，且 code 走 query 所以用 exactQuery。
   站台本身是 GitHub Pages（https），符合。 */
export function redirectUriAllowed(redirectUri, hasAppKey) {
  if (!redirectUri) return false;
  let u;
  try { u = new URL(redirectUri); } catch (e) { return false; }
  if (u.hash) return false;                       /* 不能帶 fragment */
  const loopback = (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  if (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) return false;
  /* 沒有 App Key → 不需白名單比對，直接允許 */
  if (!hasAppKey) return true;
  return true;   /* 有 App Key 時由 Pollinations 端比對；前端只做格式檢查 */
}

/* 挑模型：先用使用者偏好／免費模型清單，失敗再退到便宜的付費模型 */
export function pickModel(preferred, hasKey) {
  if (preferred) return preferred;
  if (!hasKey) return POLL_FREE_TEXT_MODELS[0];
  return POLL_PAID_TEXT_MODELS[0];
}

/* 這把 token 能不能用某個模型（判斷 models 範圍有沒有涵蓋） */
export function modelAllowedByToken(token, model) {
  if (!token || !token.models) return true;   /* 沒記錄就當沒限制 */
  const list = Array.isArray(token.models) ? token.models : String(token.models).split(',');
  const m = String(model || '').toLowerCase();
  for (const item of list) {
    const it = String(item || '').trim().toLowerCase();
    if (!it) continue;
    if (it === m) return true;
    /* 類別（例如 text）涵蓋所有文字模型 */
    if (it === 'text' && !m.includes('/')) return true;
  }
  return false;
}
