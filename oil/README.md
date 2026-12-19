# Tiger 球の運動館油圖

網站顯示檔案：

- `current.webp`：目前油圖（由排程更新）
- `current.json`：目前油圖資訊
- `history/`：圖片內容更新時保留的歷史版本

Facebook 公開頁未登入時會限制程式存取，正式自動更新需要粉專的 `Page Access Token`。排程執行環境需提供 `FB_PAGE_ACCESS_TOKEN`，程式不會將 Token 寫入 Git 或網站。

## 沒有 Facebook Token 也能更新：管理員手動上傳

1. 用有「🎳 球庫管理」權限（或總管理員）的 Google 帳號登入網站
2. 進入「預定對戰圖鑑」→ 按「🛢️ 油圖」
3. 按「⬆️ 上傳油圖」→ 選擇圖片（上限 700KB）
4. 圖片會立刻顯示給全站使用者，並保留最近 5 個版本在「油圖歷史」

資料存放位置（Firebase Realtime Database）：

- `bowlingBallSettings/oilPatternMeta`：`{ updatedAt, count, items: [{ key, updatedAt }] }`
- `bowlingBallSettings/oilPatternImages/<key>`：圖片本身（dataURL）

圖片不會在開啟網頁時自動下載，只有打開油圖彈窗時才載入，避免手機流量負擔。
