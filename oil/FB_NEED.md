# 你需要去 Facebook 拿的資料（清單）

App 已建立好（編號 `29518900174442486`，名稱「保齡球」）。
以下 **3 件事**，做完我就能把油圖自動更新接上。

---

## ① 加權限（必做）

**位置**：https://developers.facebook.com/apps/29518900174442486/permissions/

在搜尋框輸入並按「Request」／「加入」：

| 權限 | 用途 | 審查 |
|---|---|---|
| `pages_read_engagement` | 讀粉專的貼文、照片、影片 | Standard Access，不用審查 |
| `pages_show_list` | 列出 App 可管理的粉專 | Standard Access，不用審查 |

> 官方說明：`pages_read_engagement` 依賴 `pages_show_list`，**兩個都要加**。

---

## ② 確認粉專角色（必做）

**位置**：https://developers.facebook.com/apps/29518900174442486/roles/

確認列表裡有 `tigerbowlingsports`（Tiger 球の運動館）這則權限，角色是 **管理員（Admin）**。

如果沒有，需要請粉專管理員做這件事：
粉專 → 設定 → 進階版權限 → **管理應用程式** → 加上你的 App → 授予「管理員」。

---

## ③ 拿 Token（必做，兩個都拿給我）

### 3a. Client Token（優先給這個）

**位置**：https://developers.facebook.com/apps/29518900174442486/settings/basic/?section=advanced

往下找到 **Client token** → 按「顯示」→ 複製。

> 這個 token 搭配 App ID 使用，格式是 `29518900174442486|<client_token>`。
> **不會過期**，最適合長期排程。

### 3b. App Secret（備援）

同一頁的 **App secret** → 按「顯示」（會要求輸入密碼）→ 複製。

> 這個能換出 App Access Token。如果你的 App 有把粉專加進「App 擁有」的粉專清單，
> App Token 也可以直接讀貼文，而且**永不過期**。

---

## 拿到之後怎麼給我

直接貼在對話裡就行，我會用一支已寫好、已測試的腳本處理：

```
1. 換／驗證 token 能不能讀 tigerbowlingsports
2. 列出讀到的油圖貼文（確認抓得到）
3. 用 libsodium 加密寫入 GitHub Actions secret「FB_ACCESS_TOKEN」
4. 立刻觸發一次油圖更新，驗證真的抓到新油圖
```

之後網站每天 20:00（台北）就會自己去 Facebook 抓，優先於會落後的鏡像站。

---

## ⚠️ 一個提醒：你的 App 現在是「調整中」

你的截圖顯示 App 模式是 **「調整中」（Development mode）**。

影響：
- 拿到的 token 可能有效期較短（短則數小時、長則 60 天）
- 每日排程可能在 token 到期前就失效

**建議**：把 App 切到 **「正式上線」（Live）** 後再拿 token。
切換路徑：App Dashboard → 左上角「設定 → 基本設定」→ 捲到最下方 **「正式上線」（Go Live）→ 切換模式**。

不切也能先跑 —— 我跑完會用 `check_fb_token.mjs` 印出 token 的到期時間告訴你，到期時間太短的話再切 Live 重新產一次就好。
