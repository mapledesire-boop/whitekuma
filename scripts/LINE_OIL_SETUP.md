# LINE 記事本 → 網站油圖

館內把油圖貼到 LINE 群組的「記事本（Note）」，這支程式會自動收到圖片、
轉成 WebP、寫進網站的油圖目錄，並 push 到 GitHub Pages。

## 為什麼需要這個

原本網站的油圖來源是 Facebook 貼文（`scripts/fetch_oil.mjs`），但：

- Facebook App 拿不到 `pages_read_engagement`，Graph API 讀不到貼文。
- 備援的鏡像站 `localgymsandfitness.com` 整站落後，實測最新貼文停在 2026/12/09。
- 結果：油圖期間 12/8 - 12/22 之後就沒有新油圖了。

館內自己把油圖貼到 LINE 群組，是最快、不需要任何第三方權限的來源。

## LINE 端設定

1. 到 [LINE Developers Console](https://developers.line.biz/console/) 建一個 Provider
   → 建立 Messaging API channel。
2. 記下 **Channel secret** 與 **Channel access token**（長期）。
3. 把 LINE Official Account 加進保齡球館的群組。
4. 在 Messaging API 分頁：
   - 開啟 **Use webhook**。
   - Webhook URL 填：
     ```
     https://b8edf235-8e2b-4ad7-9e82-e39f05542603.fc.clawbro.ai/_debug/3003/webhook?token=<TOKEN>
     ```
   - `token` 是 Gateway 的 auth token（`gateway.auth.token`）。
     沒有 token 會被外部 proxy 擋掉（401 missing/invalid bot token）。
   - 群組訊息預設不轉發，請在「LINE Official Account Manager → 群組」開啟
     **允許接收群組訊息**。
5. （強烈建議）另外建一個**專用油圖群組**，只有館內人員與機器人在裡面。
   設定 `OIL_GROUP_ID` 後，只有那個群組的圖片會被當成油圖，
   避免把日常照片誤判成油圖。

## 執行

```bash
cd /home/node/.openclaw/workspace/whitekuma

LINE_CHANNEL_SECRET=<channel secret> \
LINE_CHANNEL_TOKEN=<long-lived token> \
OIL_GROUP_ID=<專用群組 ID>   \
GITHUB_TOKEN=<GitHub PAT>    \
PORT=3003 \
node scripts/line_oil_intake.mjs
```

| 環境變數 | 用途 |
| --- | --- |
| `LINE_CHANNEL_SECRET` | 驗 webhook 簽章（必填，沒有就擋掉所有請求） |
| `LINE_CHANNEL_TOKEN` | 取圖用（必填） |
| `OIL_GROUP_ID` | 只收這個群組；不設則收文字含油圖關鍵字的圖片 |
| `OIL_ALWAYS_ACCEPT=1` | 不檢查關鍵字，任何圖片都當油圖 |
| `GITHUB_TOKEN` | 自動 commit + push 到網站；不設則只寫檔 |
| `PORT` | 監聽埠（預設 3003；外部 proxy 只開放 3001–3005） |
| `OIL_OUT_DIR` | 油圖輸出目錄（測試用；正式版走 `oil/taichung`） |
| `OIL_REQUIRE_WRITE=1` | 測試安全閘：沒指定 `OIL_OUT_DIR` 就不寫 |

## 怎麼用（館內人員）

1. 在油圖群組先打一行說明，例如：
   ```
   油圖期間 12/22 - 1/5
   ```
   這行文字會被記下來，套用到**接下來那張圖片**。
   （油圖圖片本身沒有日期，日期都在貼文說明裡。）
2. 然後把油圖圖片貼到群組的**記事本**。
3. 網站會自動更新，約 1～2 分鐘內生效（GitHub Pages 部署）。

順序反過來也行 —— 先貼圖再打期間，期間會套用到**下一張**圖，
所以建議固定「先講期間、再貼圖」。

## 行為細節

- 只接受**圖片訊息**；文字訊息只用來讀取期間標籤。
- 圖片內容雜湊（sha256）相同 → 不重複寫檔、不產生多餘 commit。
- **既有油圖一律不刪除**：只新增 `history/` 版本 + 更新 `current.*`。
- push 前會檢查 `git diff --cached --diff-filter=D -- oil/`，有刪除就全部還原。
- 寫入格式與既有 `scripts/fetch_oil.mjs` 完全一致
  （`current.webp` / `current.json` / `history.json` / `periods.json` / `status.json`），
  所以網站前端不用改任何東西。
- 圖片處理：animated WebP 抽第一格（不縮圖、不重編碼）；
  靜態 WebP 直接沿用；其他格式用 ffmpeg 無損轉 WebP。

## 測試

```bash
node scripts/test_line_oil_intake.mjs   # 端對端（假 LINE API + 簽章 webhook）15 項
node scripts/test_line_oil_frame.mjs    # 抽第一格驗證 8 項
```

測試會寫到暫存目錄，**不會**動到線上的油圖。

## 已知的限制

- LINE 記事本貼文**不會**整包送給 bot —— bot 收到的是一則則一般訊息。
  貼文內的每張圖會各自成為一個 image message，所以流程上可運作；
  但「貼文裡的說明文字」不會跟著圖片一起進來，因此需要上面說的
  「先講期間、再貼圖」。
- Messaging API **讀不到歷史訊息**，所以只收到啟用之後貼的圖。
- 外部 proxy 只開放 3001–3005，webhook 必須佔用其中一個 port。
