# Tiger 球の運動館油圖

網站顯示檔案：

- `current.webp`：目前油圖（由排程更新）
- `current.json`：目前油圖資訊（更新時間、來源貼文、原始圖片網址）
- `history/`：每次圖片內容變更時保留一份歷史版本
- `history.json`：歷史版本索引
- `last-fbid.txt`：上次擷取到的圖片雜湊，用來判斷是否有更新

## 抓取方式

Facebook 對未登入的直連請求會回 HTTP 400，`curl` 與 Graph API 公開端點都拿不到貼文內容。
目前採用 **Jina Reader**（`https://r.jina.ai/<url>`）把粉專頁面轉成 Markdown：

- 必須使用 `X-Engine: browser` 引擎，Facebook 貼文是 JS 動態載入的，`direct` 引擎只會拿到導覽列。
- 從 Markdown 中找含「油圖／上油」關鍵字的貼文，抓該貼文的 `scontent-*.fbcdn.net` 圖片網址。
- fbcdn 圖片網址的查詢參數是簽名的一部分，必須完整保留，否則會回 403。
- 下載後用 ffmpeg 轉成 WebP（長邊最大 1600px）。

腳本：`scripts/fetch_tiger_oil.mjs`

### 環境變數（都是選填）

| 變數 | 說明 |
| --- | --- |
| `JINA_API_KEY` | Jina Reader API key。沒有也能跑，只是無 key 時限速 20 RPM（每週抓一次足夠） |
| `OIL_PAGE_SLUG` | 粉專 slug，預設 `tigerbowlingsport` |
| `OIL_PAGE_LABEL` | 顯示名稱，預設 `Tiger 球の運動館` |

Token 只存在執行環境，不入 Git、不入網站。

## 排程

每週三 20:00（Asia/Taipei）由 OpenClaw automation 執行，流程：
執行腳本 → 有變更才 `git add oil/` → commit → push → 檢查線上檔案。

## 沒有 Facebook Token 也能更新：管理員手動上傳

1. 用有「🎳 球庫管理」權限（或總管理員）的 Google 帳號登入網站
2. 進入「預定對戰圖鑑」→ 按「🛢️ 油圖」
3. 按「⬆️ 上傳油圖」→ 選擇圖片（上限 700KB）
4. 圖片會立刻顯示給全站使用者，並保留最近 5 個版本在「油圖歷史」

資料存放位置（Firebase Realtime Database）：

- `bowlingBallSettings/oilPatternMeta`：`{ updatedAt, count, items: [{ key, updatedAt }] }`
- `bowlingBallSettings/oilPatternImages/<key>`：圖片本身（dataURL）

圖片不會在開啟網頁時自動下載，只有打開油圖彈窗時才載入，避免手機流量負擔。
