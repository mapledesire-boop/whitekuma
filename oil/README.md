# Tiger 球の運動館（台中館）油圖

網站顯示檔案：

- `oil/taichung/current.webp`：目前油圖（由排程更新）
- `oil/taichung/current.json`：目前油圖資訊（更新時間、來源貼文、原始圖片網址）
- `oil/taichung/history/`：歷史油圖版本（每次圖片內容變更時保留一份，另外也會補抓鏡像站上的舊油圖）
- `oil/taichung/history.json`：歷史版本索引（含每個版本的 `period` 期間標籤，例如 `11/25 - 12/8`）
- `oil/taichung/periods.json`：檔名 → 油圖期間的對照表
- `oil/taichung/archive.json`：鏡像站上抓到的所有油圖版本（原始網址、期間、雜湊）
- `oil/taichung/last-sha.txt`：上次擷取到的圖片雜湊，用來判斷是否有更新

## 抓取方式

台中館粉專（`tigerbowlingsports`，Page ID `206052282785980`）的貼文對未登入者
全部導向「Log into Facebook」，Facebook 直連回 HTTP 400，Graph API 公開端點也拿不到貼文。

目前採用 **第三方鏡像站 + Jina Reader**：

- 來源頁：`https://www.localgymsandfitness.com/TW/Taichung/206052282785980/Tiger球の運動館`
  （該站會鏡像粉專貼文，含貼文文字、日期與原圖網址）
- 用 Jina Reader（`https://r.jina.ai/<url>`，`X-Return-Format: markdown`）讀成 Markdown。
- 從 Markdown 找出含「油圖／上油／油型」的貼文及其後最近的日期標題。
- 圖片託管在 `img3/img4/img5.localgymsandfitness.com`，一般 HTTP GET 即可下載
  （不需帶簽名參數）。**注意：實際可下載的副檔名只有 `.webp`**，Markdown 裡寫的
  `.jpg` 一律 404，所以腳本會在 `.jpg` 失敗時自動改試 `.webp`。
- 腳本會把頁面上**所有**含「油圖／上油／油型」的貼文都存成歷史版本
  （`history/v-<id>.webp`），網站就能切換舊油圖；已存在的版本不會重複下載。
- 鏡像站回傳的 `.jpg` 實為 **animated WebP**（VP8X＋ANIM＋多個 ANMF frame），
  ffmpeg / ffprobe 都無法直接解碼，所以腳本自己從 RIFF 解析 ANMF 子 chunk
  取第一個 VP8 chunk 重組成單張 WebP，再交給 ffmpeg 轉檔（長邊上限 1600px）。

腳本：`scripts/fetch_oil.mjs`

### 環境變數（都是選填）

| 變數 | 說明 |
| --- | --- |
| `JINA_API_KEY` | Jina Reader API key（免費方案 10M tokens）。沒有也能跑，只是無 key 時限速 20 RPM（每週抓一次足夠） |

Token 只存在執行環境，不入 Git、不入網站。

## 排程

每週三 20:00（Asia/Taipei）由 OpenClaw automation 執行，流程：
執行腳本 → 有變更才 `git add oil/` → commit → **用 `python3 scripts/push_gh.py main` 推送** → 檢查線上檔案。

> ⚠️ `git push` 帶 `GITHUB_TOKEN` 會回 HTTP 401「Invalid username or token」，
> 所以一律改用 `scripts/push_gh.py`（走 GitHub REST API 推送）。

離開碼：`0` = 成功或未變更、`3` = 找不到油圖（保留現有）、`1` = 其他錯誤。

## 沒有 Facebook Token 也能更新：管理員手動上傳

1. 用有「🎳 球庫管理」權限（或總管理員）的 Google 帳號登入網站
2. 進入「預定對戰圖鑑」→ 按「🛢️ 油圖」
3. 按「⬆️ 上傳油圖」→ 選擇圖片（上限 700KB）
4. 圖片會立刻顯示給全站使用者

資料存放位置（Firebase Realtime Database）：

- `bowlingBallSettings/oilPatternMeta`：`{ updatedAt, count, items: [{ key, updatedAt }] }`
- `bowlingBallSettings/oilPatternImages/<key>`：圖片本身（dataURL）

手動上傳時間比自動抓取時間新時，彈窗顯示手動上傳的版本。

## 油圖彈窗功能

- **只有油圖本身**：不顯示標題、時間、來源連結等文案，只有右上角圓形 ✖ 關閉鈕
  （管理員另有「⬆️ 上傳油圖」「🗑️ 清除油圖」）。
- **版本切換**：油圖上方有版本按鈕（依油圖期間排序，新的在最前面），
  可在目前版與歷史版之間切換。
- **放大縮小**：手機雙指縮放（1×～6×）、單指拖曳、雙擊還原；
  桌機支援滾輪縮放與拖曳。手機上油圖預設滿版（`100dvh`）顯示，不需拖曳。
- **手機滿版**：≤560px 時彈窗滿版 `100dvh`、無圓角、圖片以高度撐滿畫面。

圖片不會在開啟網頁時自動下載，只有打開油圖彈窗時才載入，避免手機流量負擔。
