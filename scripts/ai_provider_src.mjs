/*! 求神問卜：AI 供應商（provider）鏈規則
 *
 * 為什麼要有這一層：
 *   場館裡面所有隊友共用同一個 WiFi → 所有人的請求都從同一個 IP 出去。
 *   免鑰端點（text.pollinations.ai）的每日額度是 per IP，
 *   所以 30 則是「全館共用」，用完後整館都問不到，
 *   看起來就像「每次都是陰」。
 *
 *   解法不是讓隊友各自去註冊帳號（那是 BYOP，只適合個人工具，
 *   不適合館內共用裝置），而是「館方一把免費 key，全館共用」。
 *
 *   ⚠️ 但金鑰**不能**放在前端或 Firebase（2026-12-31 實測）：
 *   Firebase RTDB 的 settings 節點是「匿名可讀」的
 *   （curl 不帶任何憑證就能讀到正式庫的 settings），
 *   金鑰一旦寫進去，人人不需登入就能拿走並盜用館方的額度。
 *   而 Groq 也沒有「限制網域」功能（只有 production key 與 rate limit），
 *   Gemini 的 auth key 又只能用 IP 限制（純前端不可行，
 *   因為請求是從隊友自己的 IP 出去的）。
 *
 *   正解是「館方自建的後端代理」（Cloudflare Worker）：
 *   金鑰放在 Worker 的加密變數（secret）裡，
 *   前端只打 Worker，並帶上自己的 Firebase ID token 當身份證明。
 *   Worker 會驗「是館方成員」+「來自館方網域」，才願意用自己的金鑰。
 *   Worker 的程式碼：worker/oracle-proxy.js
 *
 *   目前各家的免費額度（2026-12-31 實測／查官方文件）：
 *     - Gemini  免費層：RPM 30 / RPD 300 / TPM 100,000（整個專案共用）
 *     - Groq    免費層：RPM 10 / RPD 100（每個模型各自一份）
 *     - Pollinations 免鑰：30 則/天（per IP，全館共用）
 *
 *   所以順序是 BYOP（使用者自己那份）→ 館方代理 → Pollinations：
 *   館方的額度有 400 則/天，最後一張是免鑰保底。
 *
 * 這個檔案只放「純邏輯」：不含網路呼叫，方便測試。
 * 網路呼叫留在 index.html。
 */

/* 各 provider 的端點 */
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const GROQ_BASE = 'https://api.groq.com/openai/v1';
export const POLL_TEXT_BASE = 'https://text.pollinations.ai';
export const POLL_GEN_URL = 'https://gen.pollinations.ai';

/* Gemini 免費層可用的模型（依官方 models 文件，取最快的 flash 家族）
   籤詩只要短回應，flash-lite 夠用且額度最寬鬆。

   ⚠️ 2026-12-31 實測：gemini-2.5-flash-lite 對「新使用者」回
   404 "no longer available to new users"，所以舊清單整組失效。
   改用實測回 200 的 gemini-3.5-flash-lite / gemini-3.1-flash-lite，
   並保留 gemini-flash-lite-latest 作為指向最新 lite 的自動別名。 */
export const GEMINI_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
];

/* Groq 免費層的模型（官方 rate-limits 表列出 RPD 100 的）
   中文回應品質比英文模型好，用 qwen3.8-27b 當主力。 */
export const GROQ_MODELS = [
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-20b',
];

/* Pollinations 免鑰可用的模型（0 價、免帳戶） */
export const POLL_KEYLESS_MODELS = [
    'openai-fast',
    'openai',
];

/* provider 的識別碼 */
export const PROVIDER_GEMINI = 'gemini';
export const PROVIDER_GROQ = 'groq';
export const PROVIDER_POLLINATIONS = 'pollinations';
export const PROVIDER_WORKER = 'worker';

/* provider 的顯示名稱（給後台除錯用） */
export const PROVIDER_LABELS = {
    gemini: 'Google Gemini',
    groq: 'Groq',
    pollinations: 'Pollinations（免鑰）',
    worker: '館方 AI 代理（Worker）',
};

/* 判斷某個 key 看起來像不像 Gemini 的 key（AIza 開頭）。
   用來擋掉「把別的服務的 key 貼錯欄位」。 */
export function looksLikeGeminiKey(key) {
    return /^AIza[0-9A-Za-z_-]{10,}$/.test(String(key || '').trim());
}

/* 判斷某個 key 看起來像不像 Groq 的 key（gsk_ 開頭） */
export function looksLikeGroqKey(key) {
    return /^gsk_[0-9A-Za-z]{20,}$/.test(String(key || '').trim());
}

/* 依可用設定組出「這一次要試的供應商清單」。
   每個 provider 需要自己的 key；沒有 key 的 provider 直接不列入，
   所以館方沒設定 Groq key 時不會白白送一個 401 出去。
   pollinations 永遠在最後（免鑰保底）。

   ⚠️ 安全重點（2026-12-31）：館方的金鑰**不能**放前端或 Firebase。
   實測 Firebase RTDB 的 settings 節點是匿名可讀的
   （curl 不帶憑證就能讀到正式庫），所以寫進去的金鑰人人可拿。
   正解是館方金鑰放在 Cloudflare Worker 的 secret 裡，前端只打 Worker。
   所以這裡的「館方金鑰」參數其實是 **Worker 的網址**，
   不是金鑰本身。 */
export function buildProviderChain(opts) {
    const o = opts || {};
    const chain = [];
    const workerUrl = String(o.workerUrl || '').trim();
    const geminiKey = String(o.geminiKey || '').trim();
    const groqKey = String(o.groqKey || '').trim();
    /* 有 Worker → 館方金鑰走 Worker（最安全，也是正式路線） */
    if (workerUrl) {
        chain.push({ provider: PROVIDER_WORKER, model: 'worker' });
    }
    /* 沒有 Worker 時才用前端直連（僅供館方在自己機器上測試用；
       正式站不應該把金鑰放前端）。 */
    if (!workerUrl && geminiKey) {
        chain.push({ provider: PROVIDER_GEMINI, model: (o.geminiModel || GEMINI_MODELS[0]) });
    }
    if (!workerUrl && groqKey) {
        chain.push({ provider: PROVIDER_GROQ, model: (o.groqModel || GROQ_MODELS[0]) });
    }
    chain.push({ provider: PROVIDER_POLLINATIONS, model: (o.pollModel || POLL_KEYLESS_MODELS[0]) });
    return chain;
}

/* 這個錯誤是不是「這家 provider 的額度用完了，應該換下一家」？
   換下一家的意思是：使用者其實沒問到 → 不該扣他的次數。 */
export function shouldFallback(status, errorObj) {
    const code = String((errorObj && errorObj.code) || '');
    const msg = String((errorObj && errorObj.message) || '');
    /* 明確的額度／餘額不足 */
    if (code === 'FREE_LIMIT') return true;
    if (code === 'INSUFFICIENT_BALANCE') return true;
    if (code === 'KEY_BUDGET_EXHAUSTED') return true;
    if (code === 'QUEST_POLLEN_ONLY' || code === 'QUEST_POLLEN_RESTRICTED') return true;
    if (code === 'PERMISSION_DENIED' || code === 'PERMISSION_DENIED_ERROR') return true;
    /* Gemini 403 = key 被網域限制擋下來，或權限不足 → 換下一家 */
    if (status === 403) return true;
    /* Gemini 400 的 key 無效 → 換下一家（但要讓管理者知道 key 壞了） */
    if (status === 400 && /API key not valid|API_KEY_INVALID|API key expired/i.test(msg)) return true;
    /* Pollinations 402 = 免鑰每日額度用完 */
    if (status === 402) return true;
    /* 免鑰每日額度訊息 */
    if (/(\d+)\s*repl(?:y|ies)\s*a\s*day/i.test(msg)) return true;
    /* 429 不在這裡判：它可能是「只是太密」（該重試同一家），
       也可能是「每日額度用完」（該換下一家），
       要看訊息內容才能分 → 交給 classifyError 依順序判。
       Gemini 的 RESOURCE_EXHAUSTED 兩種都會用，所以也不能只看 code。 */
    return false;
}

/* 這個錯誤是不是「只是太密、等一下就好」？
   這種不換 provider，直接倒數自動重試同一家。 */
export function isTransient(status, errorObj) {
    const code = String((errorObj && errorObj.code) || '');
    if (code === 'RATE_LIMIT' || code === 'community_model_rate_limit') return true;
    if (status === 429) return true;
    if (status === 503) return true;
    return false;
}

/* 從錯誤訊息裡抓要等幾秒。
   - Gemini 的 429 body 有 retryDelay: "21s"
   - Groq 的 429 有 Retry-After header
   - Pollinations 的訊息是 'Retry after 28s' */
export function parseRetrySeconds(message, headerValue, fallback) {
    const dflt = Number.isFinite(Number(fallback)) && Number(fallback) > 0 ? Number(fallback) : 45;
    if (headerValue) {
        const n = parseInt(headerValue, 10);
        if (Number.isFinite(n) && n > 0) return n;
    }
    const msg = String(message || '');
    /* Gemini: "retryDelay": "21s" */
    const m1 = /retryDelay"?\s*:\s*"?(\d+)\s*s/i.exec(msg);
    if (m1) {
        const n = parseInt(m1[1], 10);
        if (Number.isFinite(n) && n > 0) return n;
    }
    /* Pollinations: 'Retry after 28s' */
    const m2 = /Retry after\s*(\d+)\s*s/i.exec(msg);
    if (m2) {
        const n = parseInt(m2[1], 10);
        if (Number.isFinite(n) && n > 0) return n;
    }
    return dflt;
}

/* 判斷是不是「每日額度用完（要等隔天）」而不是「只是太密」。
   Pollinations 會說 '30 replies a day per network' → 隔天 00:00 UTC 恢復。
   Gemini 的 429 訊息裡會出現 'requests per day' 或 'quota exceeded for ... per day'。 */
export function isDailyLimitMessage(message) {
    const msg = String(message || '');
    if (/(\d+)\s*repl(?:y|ies)\s*a\s*day/i.test(msg)) return true;
    if (/per\s+day|daily\s+quota|quota\s+exceeded.*day/i.test(msg)) return true;
    return false;
}

/* 這次失敗要跟使用者說什麼（台灣繁體用語） */
export function quotaMessage(kind, waitSec) {
    if (kind === 'daily') {
        return '神明今天的力氣用完了（免費 AI 每日額度已用完，明天會恢復），今天就不解籤了 🙏';
    }
    if (kind === 'balance') {
        return '神明今天的力氣用完了（AI 帳戶餘額不足），今天就不解籤了 🙏';
    }
    if (kind === 'keyinvalid') {
        return '神明今天的力氣用完了（AI 金鑰失效，管理者需要更新），今天就不解籤了 🙏';
    }
    /* 代理的 401：不是金鑰的問題，是這個人還沒登入 → 要引導他自己去登入 */
    if (kind === 'login') {
        return '神明要先確認你的身分，請先登入再問 🙏';
    }
    /* 代理說還沒設定金鑰 → 是管理者還沒設定好 */
    if (kind === 'nokey') {
        return '神明還沒準備好（管理者還沒設定 AI 額度），今天就不解籤了 🙏';
    }
    if (kind === 'transient') {
        return '神明正在休息中（AI 額度約每 45 秒恢復一次），' + (waitSec || 45) + ' 秒後會自動再試一次 🙏';
    }
    return '神明沒有回應，請再試一次';
}

/* 依錯誤分類，回傳 { kind, wait, retry, message, fallback }
   kind: 'daily' | 'balance' | 'keyinvalid' | 'transient' | 'unknown'
   fallback = true 表示應該換下一家 provider（不扣使用者次數） */
export function classifyError(status, errorObj, headerValue) {
    const msg = String((errorObj && errorObj.message) || '');
    const code = String((errorObj && errorObj.code) || '');

    /* ⚠️ 代理的「沒登入」要先於「金鑰失效」判：
       兩者的 HTTP 狀態可能一樣（401），但處理方式完全不同。 */
    if (code === 'NOT_AUTHENTICATED') {
        return { kind: 'login', wait: 0, retry: false, fallback: true, message: quotaMessage('login') };
    }
    if (code === 'NO_PROVIDER_KEY') {
        return { kind: 'nokey', wait: 0, retry: false, fallback: true, message: quotaMessage('nokey') };
    }
    if (code === 'ORIGIN_NOT_ALLOWED') {
        return { kind: 'unknown', wait: 0, retry: false, fallback: true, message: quotaMessage('unknown') };
    }

    /* key 本身壞掉 → 換下一家，並且讓管理者知道 */
    if (status === 400 && /API key not valid|API_KEY_INVALID|API key expired/i.test(msg)) {
        return { kind: 'keyinvalid', wait: 0, retry: false, fallback: true, message: quotaMessage('keyinvalid') };
    }
    if (status === 401) {
        return { kind: 'keyinvalid', wait: 0, retry: false, fallback: true, message: quotaMessage('keyinvalid') };
    }
    /* 餘額不足 → 是餘額問題，不是每日額度問題 */
    if (code === 'INSUFFICIENT_BALANCE' || code === 'KEY_BUDGET_EXHAUSTED'
        || code === 'QUEST_POLLEN_ONLY' || code === 'QUEST_POLLEN_RESTRICTED') {
        return { kind: 'balance', wait: 0, retry: false, fallback: true, message: quotaMessage('balance') };
    }
    /* 每日額度用完 → 不重試，換下一家。
       這個判斷必須在「太密」之前：429 同時可能是 RPM 與 RPD，
       只有訊息內容能分辨。 */
    if (isDailyLimitMessage(msg)) {
        return { kind: 'daily', wait: 0, retry: false, fallback: true, message: quotaMessage('daily') };
    }
    /* 只是太密 → 同一家倒數重試（不換 provider） */
    if (isTransient(status, errorObj)) {
        const wait = parseRetrySeconds(msg, headerValue, 45);
        return { kind: 'transient', wait: wait, retry: true, fallback: false, message: quotaMessage('transient', wait) };
    }
    /* 其他額度／權限問題 → 換下一家 */
    if (shouldFallback(status, errorObj)) {
        return { kind: 'daily', wait: 0, retry: false, fallback: true, message: quotaMessage('daily') };
    }
    return { kind: 'unknown', wait: 0, retry: false, fallback: false, message: quotaMessage('unknown') };
}

/* 組出要送給某個 provider 的請求（純邏輯，方便測試形狀）。
   回傳 { url, headers, body }。
   - Gemini: 用 x-goog-api-key header（官方建議這樣放，不要塞在 query）
   - Groq:   OpenAI 相容，用 Authorization: Bearer
   - Pollinations: 免鑰，body 要帶 referrer 與 private（不記錄提問內容） */
export function buildRequest(provider, model, systemPrompt, question, opts) {
    const o = opts || {};
    const messages = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: question },
    ];

    /* 館方 AI 代理（Cloudflare Worker）：
       金鑰在 Worker 裡，前端只帶 Firebase ID token 當身份證明。
       Worker 會自己依序試 Gemini → Groq，所以這裡只有一站。 */
    if (provider === PROVIDER_WORKER) {
        const workerUrl = String(o.workerUrl || '').trim().replace(/\/+$/, '');
        return {
            url: workerUrl,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + String(o.idToken || ''),
            },
            body: {
                question: question,
                systemPrompt: systemPrompt,
            },
        };
    }

    if (provider === PROVIDER_GEMINI) {
        const key = String(o.geminiKey || '').trim();
        return {
            url: GEMINI_BASE + '/models/' + encodeURIComponent(model) + ':generateContent',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: {
                system_instruction: { parts: [{ text: systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: question }] }],
                generationConfig: { maxOutputTokens: 300, temperature: 0.9 },
            },
        };
    }

    if (provider === PROVIDER_GROQ) {
        const key = String(o.groqKey || '').trim();
        return {
            url: GROQ_BASE + '/chat/completions',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
            body: {
                model: model,
                messages: messages,
                max_tokens: 300,
                temperature: 0.9,
            },
        };
    }

    /* 使用者自己授權的 BYOP token：走 gen.pollinations.ai，
       用他自己那把 scoped sk_（只存在他的 sessionStorage）。 */
    if (provider === 'pollinations_byop') {
        return {
            url: POLL_GEN_URL + '/v1/chat/completions',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + String(o.byopToken || '') },
            body: {
                model: model,
                messages: messages,
            },
        };
    }

    /* Pollinations 免鑰 */
    return {
        url: POLL_TEXT_BASE + '/' + encodeURIComponent(model),
        headers: { 'Content-Type': 'application/json' },
        body: {
            model: model,
            messages: messages,
            referrer: o.referrer || '',
            private: true,
        },
    };
}

/* 從 provider 的回應裡抽出文字。
   - Gemini: candidates[0].content.parts[].text
   - Groq / Pollinations: choices[0].message.content
   抽不到就回傳 null（呼叫端要自己判斷是不是有效回應）。 */
export function extractText(provider, data) {
    if (!data) return null;
    /* Worker 代理：回傳 { ok, provider, text } */
    if (provider === PROVIDER_WORKER) {
        if (data.ok !== true) return null;
        return typeof data.text === 'string' && data.text.trim() ? data.text.trim() : null;
    }
    if (provider === PROVIDER_GEMINI) {
        const cands = data.candidates;
        if (!Array.isArray(cands) || !cands.length) return null;
        const parts = cands[0].content && cands[0].content.parts;
        if (!Array.isArray(parts) || !parts.length) return null;
        let out = '';
        for (const p of parts) {
            if (p && typeof p.text === 'string') out += p.text;
        }
        return out.trim() || null;
    }
    const choices = data.choices;
    if (!Array.isArray(choices) || !choices.length) return null;
    const msg = choices[0].message;
    if (!msg || typeof msg.content !== 'string') return null;
    return msg.content.trim() || null;
}

/* 從 provider 的錯誤回應裡抽出 { code, message }。
   Gemini 的錯誤格式跟 OpenAI 相容的服務不同，要各自處理。 */
export function extractError(provider, data) {
    if (!data) return { code: '', message: '' };
    /* Worker 代理：回傳 { error, kind, wait }，
       它已經在 Worker 端分類好了，前端只要沿用它的判斷。 */
    if (provider === PROVIDER_WORKER) {
        const kind = String(data.kind || '');
        const wait = Number(data.wait);
        /* ⚠️ 代理的 401 是「你還沒登入」，不是「金鑰壞了」。
           兩者的處理訊息完全不同（前者要自己去登入，後者要管理者換金鑰）。 */
        if (data.error === 'not_authenticated') {
            return { code: 'NOT_AUTHENTICATED', message: 'not logged in', wait: 0 };
        }
        if (data.error === 'origin_not_allowed') {
            return { code: 'ORIGIN_NOT_ALLOWED', message: 'wrong origin', wait: 0 };
        }
        if (data.error === 'no_provider_key') {
            return { code: 'NO_PROVIDER_KEY', message: 'no provider key configured', wait: 0 };
        }
        return {
            code: kind === 'keyinvalid' ? 'API_KEY_INVALID'
                : kind === 'balance' ? 'INSUFFICIENT_BALANCE'
                    : kind === 'daily' ? 'FREE_LIMIT'
                        : kind === 'transient' ? 'RATE_LIMIT'
                            : String(data.error || ''),
            message: kind === 'daily' ? 'daily quota exceeded, replies a day per network'
                : kind === 'keyinvalid' ? 'API key not valid'
                    : kind === 'balance' ? 'insufficient balance'
                        : kind === 'transient' ? 'rate limit'
                            : String(data.error || ''),
            wait: Number.isFinite(wait) ? wait : 0,
        };
    }
    if (provider === PROVIDER_GEMINI) {
        const e = data.error || {};
        return {
            code: String(e.status || ''),
            message: String(e.message || ''),
        };
    }
    const e = data.error || {};
    return {
        code: String(e.code || ''),
        message: String(e.message || ''),
    };
}
