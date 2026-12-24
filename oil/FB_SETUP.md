# Facebook 油圖來源設定（一次設定，之後全自動）

網站已經幫你把整條管道做好了：App Token 換取 → 驗證 → 加密寫入 GitHub Actions secret → 立刻觸發一次油圖更新。
你只要做一件事：**把 App Secret 給我**，我跑一次就完成。

## 你需要準備的

App 已建立（編號 `29518900174442486`，名稱「保齡球」）。還需要兩件事：

### 1. 加入權限

到 App Dashboard → 「權限與功能」加入：

- `pages_read_engagement`（讀粉專貼文／照片／影片）
- `pages_show_list`（列出可管理的粉專）

> 官方說明：`pages_read_engagement` 依賴 `pages_show_list`，兩個都要加。
> 這兩個權限屬於 **Standard Access**，粉專管理員自己用不需要 App Review。

### 2. 粉專角色

App Dashboard → 「角色設定」→ 確認「保齡球」App 對 `tigerbowlingsports` 粉專有 **管理員** 權限。
（沒有的話請粉專管理員在「粉專設定 → 進階版權限 → 管理應用程式」把你加進去）

### 3. 拿到 App Secret

App Dashboard → 「設定 → 基本設定 → 顯示 App Secret」（需要輸入密碼）

## 交給我之後會發生什麼

我會跑這支腳本（已放在 `scripts/setup_fb_oil.mjs`）：

1. `POST /oauth/access_token?grant_type=client_credentials` 換 App Token
2. 驗證能不能讀到 `tigerbowlingsports` 的貼文，並列出其中的油圖貼文
3. 用 libsodium 把 token 加密（`crypto_box_seal`），寫進 GitHub Actions secret `FB_ACCESS_TOKEN`
4. 立刻觸發一次油圖更新 workflow，確認真的抓到新油圖

完成後，網站每天 20:00（台北）會自動從 Facebook 抓最新油圖，優先於會落後的鏡像站。

## 手動做（如果你想自己來）

```bash
# 驗證 token
node scripts/check_fb_token.mjs <token>

# 加密寫入 GitHub secret（value 從 stdin 讀，不留 shell history）
read -rs T && node scripts/set_gh_secret.mjs FB_ACCESS_TOKEN - <<< "$T"

# 或直接一次做完（App ID + App Secret）
node scripts/setup_fb_oil.mjs 29518900174442486 <APP_SECRET>
```

## ⚠️ 關於「調整中」（Development mode）

App 在調整中時，token 有效期較短，**每日排程可能在到期前就失效**。
跑 `check_fb_token.mjs` 會直接印出到期時間：

- 到期時間顯示「永不過期」或 60 天 → 排程可以長期運作
- 到期時間在 24 小時內 → 需要把 App 切到「正式上線」（Live），再重新產 token

## 查狀態

油圖管理後台（主站 → 油圖管理）會顯示：

- 自動更新：成功／失敗
- 上次檢查時間
- 目前油圖期間
- **資料來源**：`facebook-graph` = 來自 Facebook；`mirror` = 來自鏡像站（會落後）

也可以直接看線上的 `oil/taichung/status.json`。
