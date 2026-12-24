# 台中館油圖自動更新

網站**自己**在跑，不需要人工介入，也不依賴 OpenClaw / AI 端。

- 更新頻率：**每天 20:00（台北時間）**，另加 09:00 / 15:00 / 00:00 三個保險時段
- 執行環境：GitHub Actions（`.github/workflows/oil-update.yml`）
- 既有油圖**不會被刪除**：抓取失敗或來源沒更新時保留現有油圖；workflow 另有「偵測到刪除就還原」保險

## 來源優先順序

1. **Facebook 直接來源**（需要憑證，見下方「啟用 Facebook 直接來源」）
2. **鏡像站** `localgymsandfitness.com`（免憑證，但會落後）

> 實測（2026-12-24）：鏡像站整站最新貼文停在 `2026/11/05`，台中館停在 `2026/12/09`，
> 因此 Facebook 直接來源優先；沒有憑證時仍會用鏡像站，網站照常運作。

## 啟用 Facebook 直接來源（選填，建議）

有兩種憑證，任選其一。設定完 GitHub Actions 就會自動優先使用。

> 📌 **最快路徑**：App 已建立好，詳細步驟見 [`oil/FB_SETUP.md`](FB_SETUP.md)。
> 交出 App Secret 後跑一次 `scripts/setup_fb_oil.mjs` 就全部完成。

### 方式 A：Graph API Page access token（推薦）

1. 到 [developers.facebook.com](https://developers.facebook.com/apps/) 建立 App
2. 加入 **Facebook Login** 產品
3. 在「工具 → 粉專 token」取得 `tigerbowlingsports` 的 Page access token
4. 設成 GitHub Actions secret：

```
FB_ACCESS_TOKEN = EAAxxxxx
```

程式會走 `GET /v21.0/206052282785980/posts?fields=id,message,created_time,full_picture,attachments{...}`
只挑文字含「油圖 / 上油 / 油型」的貼文，並優先取 `attachments` 裡的原圖（不縮圖）。

### 方式 B：登入態 cookie（備援）

若拿不到 Page token，可用自己登入後瀏覽器裡的 cookie 字串：

```
FB_COOKIE = c_user=xxx; xs=xxx; datr=xxx; fr=xxx
```

程式會讀 `mbasic.facebook.com/tigerbowlingsports` 的貼文頁 HTML 解析。
cookie 失效時會自動記錄錯誤並退回鏡像站。

> 設定方式（GitHub 網頁）：Repository → Settings → Secrets and variables → Actions → New repository secret

## 檔案結構

| 檔案 | 說明 |
|---|---|
| `oil/taichung/current.webp` | 網站顯示的最新油圖（單張 WebP，原畫質） |
| `oil/taichung/current.json` | 顯示時間、貼文連結、原始圖片網址、來源種類 |
| `oil/taichung/history.json` | 歷史版本索引（網站版本切換用） |
| `oil/taichung/history/` | 每個期間的歷史油圖（永久保留） |
| `oil/taichung/status.json` | 自動更新狀態（上次檢查時間／結果／錯誤） |
| `oil/taichung/archive.json` | 來源網址對照表（重出原畫質用） |
| `oil/taichung/periods.json` | 檔名 → 油圖期間對照 |

## 油圖管理

- 查看油圖：主站「🛢️ 油圖」按鈕（只顯示油圖本身，支援版本切換與手機縮放）
- 手動上傳／清除：只有「🛢️ 油圖管理」（`oiladmin`）權限者可操作，與球庫管理權限分開
- 管理後台會顯示自動更新狀態（上次檢查時間、成功／失敗、目前油圖期間）

## 測試

```bash
node tests/test-oil-pipeline.mjs          # 排程、保護、狀態記錄
node tests/test-oil-facebook-source.mjs   # Facebook 來源解析
```
