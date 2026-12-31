# 館方 AI 代理（Cloudflare Worker）

求神問卜要讓「全館共用一份 AI 額度」，隊友完全不用註冊、不用授權。
但金鑰不能放前端也不能放 Firebase，所以走這一層代理。

## 為什麼需要這一層

| 做法 | 問題 |
|---|---|
| 金鑰放前端 HTML | 打開 DevTools 就看得到 → 任何人拿去用 |
| 金鑰放 Firebase `settings` | **實測：RTDB 的 settings 節點匿名可讀**，curl 不帶憑證就能讀到正式庫 → 一樣外流 |
| 用 Gemini 的網域限制 | 只有 standard key 有；auth key（AI Studio 建立的）只能用 IP 限制，純靜態站不可行（請求從隊友的 IP 出去） |
| 用 Groq 的網域限制 | **Groq 沒有這個功能**（官方只有 production key 與 rate limit） |

→ 金鑰必須放在「伺服器端、且不外流」的地方：Worker 的加密變數（secret）。

## 代理做三件事

1. **驗來源網域**：只接受館方自己的站（`Origin` / `Referer` 白名單）。
   → 別人不能把你的代理當免費 AI 中轉站。
2. **驗身份**：要求帶 Firebase ID token，並用 Google 的 JWKS 驗簽（RS256）、
   檢查 `exp` 與 `aud`。
   → 只有館方成員能消耗館方額度。
3. **帶著金鑰呼叫 AI**：金鑰只存在 Worker 的環境變數裡，永遠不會回到前端。

## 免費額度

Cloudflare Workers 免費方案：**100,000 requests/day、CPU 10ms、64MB、100 個 Worker**，
**不需要信用卡**。足夠一個保齡球館的求神問卜用量。

AI 這邊：Gemini 免費層 300 則/天、Groq 免費層 100 則/天（每模型），
代理會依序試 Gemini → Groq，最後前端還有 Pollinations 免鑰 30 則/天保底。

## 部署步驟

### 1. 建立 Worker

```bash
cd worker
npx wrangler login          # 第一次要登入 Cloudflare 帳號
npx wrangler deploy
```

deploy 完會給你一個網址，形如：
`https://whitekuma-oracle-proxy.<你的子網域>.workers.dev`

### 2. 設定金鑰（不要寫在檔案裡）

有兩條路線，**選一條**就行：

#### 路線 A：API key（最省事）

```bash
npx wrangler secret put GEMINI_KEY     # 貼上館方的 Gemini 金鑰
npx wrangler secret put GROQ_KEY       # 貼上館方的 Groq 金鑰（選用，當備援）
```

金鑰取得方式：

- **Gemini**：到 [AI Studio 的 API Keys 頁](https://aistudio.google.com/api-keys) 建立。
  > ⚠️ 2026-05-28 起 AI Studio 建出來的都是 **auth key**。
  > auth key **只有「IP 位址」一種限制**（「網站」欄位是灰的），
  > 而 Worker 的出口 IP 不固定（`workers.dev` 是 Cloudflare 共享 IP），
  > 所以**不要**設 IP 限制 —— 設了會把自己擋掉。
  > 沒關係：這把 key 已經在 Worker 的加密變數裡，
  > 而且 auth key 本身有「外流快速停用」保護，比 standard key 更難被盜用。
- **Groq**：[console.groq.com/keys](https://console.groq.com/keys) 建立 key。
  Groq **沒有網域限制功能**，但 key 在 Worker 裡就夠了。

#### 路線 B：service account（最安全，推薦）

這條路**完全沒有 API key 存在**，Worker 用 service account 的身分換 access token
（OAuth 2.0 JWT-bearer flow）。就算 Worker 被穿透，也偷不到一把能拿到處亂用的 key。

1. 到 [Google Cloud Console → IAM & 管理員 → 服務帳號](https://console.cloud.google.com/iam-admin/serviceaccounts)
2. 建立一個 service account（例如 `whitekuma-ai`）
3. 對它加角色：**Generative Language API User**
   （或專案層級的 `roles/aiplatform.user`）
4. 建立 JSON 金鑰 → 下載 `xxx.json`
5. 把整個 JSON 內容貼進 secret：
   ```bash
   npx wrangler secret put GEMINI_SERVICE_ACCOUNT_JSON
   # 貼上整個 JSON（可以用 jq -c . 壓成一行：
   #   cat xxx.json | jq -c . | wrangler secret put GEMINI_SERVICE_ACCOUNT_JSON
   # )
   ```

> 走路線 B 時**不要**再設 `GEMINI_KEY`；兩者都有會優先用 `GEMINI_KEY`。

> 免費層拿不到 key 也能用：代理會回 `no_provider_key`，
> 前端自動退回 Pollinations 免鑰（30 則/天，全館共用）。

### 3. 設定允許的網域（選用）

預設只允許 `https://mapledesire-boop.github.io`。
要加的話：

```bash
npx wrangler secret put ALLOWED_ORIGINS
# 輸入：https://mapledesire-boop.github.io,https://your-other-site.com
```

### 4. 填到後台

站進後台 → 🔮 求神問卜管理 → 把 Worker 網址貼到「館方 AI 代理」欄位 → 儲存。

前端只會存這個網址，**金鑰不會進 Firebase，也不會進版本庫**。

### 5. 驗證

```bash
# 網域不對 → 403
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "Origin: https://evil.example" \
  "https://<你的-worker>.workers.dev"
# 應為 403

# 網域對但沒帶 token → 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST \
  -H "Origin: https://mapledesire-boop.github.io" \
  -H "Content-Type: application/json" \
  -d '{"question":"hi"}' \
  "https://<你的-worker>.workers.dev"
# 應為 401
```

## 本地開發

```bash
cd worker
npx wrangler dev
# 用 .dev.vars 放本機的金鑰（不要 commit）：
#   GEMINI_KEY=AIza...
#   GROQ_KEY=gsk_...
```

注意：本地開發時瀏覽器送出的 Origin 是 `http://localhost:8788`，
要加進 `ALLOWED_ORIGINS` 才會通。

## 檔案

| 檔案 | 用途 |
|---|---|
| `oracle-proxy.js` | Worker 本體 |
| `wrangler.toml` | 部署設定（不含任何金鑰） |
| `../scripts/test_oracle_worker.mjs` | 邏輯測試（不依賴網路） |
| `../scripts/test_oracle_worker_run.mjs` | 實際執行驗證（網域／身份／不外洩） |
| `../scripts/test_oracle_worker_sa.mjs` | service account JWT 簽章驗證 |
