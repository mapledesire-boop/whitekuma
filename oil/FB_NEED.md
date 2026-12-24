# Facebook 油圖來源：最終可行方案

## 已實測排除的路徑（不要再試）

| 路徑 | 實測結果 |
|---|---|
| `facebook.com/tigerbowlingsports`（一般 UA） | 302 → `/login/?next=` |
| `mbasic.facebook.com/tigerbowlingsports` | HTTP 200，但 `og:title` = "Log in or sign up to view" |
| `facebookexternalhit` UA | HTTP 200，375KB HTML，`<link rel="canonical" href="/login">` |
| `m.facebook.com` | 302 → 登入頁 |
| Page Plugin（`plugins/page.php`） | 200 但內容空白 |
| `feeds/page.php?...&format=rss20` | 404 |
| Graph API `oembed_post` | 「Meta oEmbed Read」需 App Review |
| Graph API `oembed` | 缺 `pages_read_engagement` |
| Graph API App Token（App ID + App Secret） | 可換出且**永不過期**，但讀貼文回 `(#100)` 缺 `pages_read_engagement` |
| RSSHub / sotwe / picuki / tikvib | 403 或路由不存在 |
| 鏡像站 `localgymsandfitness.com` | 落後（台中市 30 家最新貼文分佈 2026/08/31～2026/12/07），且近期回 403 |

**結論**：讀粉專貼文在 FB 現行政策下**必須**具備 `pages_read_engagement` 權限 + 使用者授權取得 Page access token。沒有捷徑。

---

## 你的 App `29518900174442486` 為何不能用

「新增更多使用案例」對話框的 **「全部 (1)」只有「透�� Meta 廣告管理員建立和管理應用程式廣告」**。

Meta 官方文件（Create an App with Meta）：

> *"You can add multiple use cases to a single app, provided they are compatible with each other. For example, you can add the Access Threads API use case to an app with the Manage everything on your Page use case, but you can't add the Authenticate and request data from users with Facebook Login use case since it is incompatible."*

且：

> *"Use cases cannot be removed after you create your app."*

這個 App 是**廣告用途**建立的，粉專相關使用案例與它不相容，無法補加。

---

## ✅ 正確做法：另建一個 App（10 分鐘）

### 步驟 1：建立新 App
🔗 `https://developers.facebook.com/apps/creation/`

建立時的「使用案例」**必須選**：

> **管理粉專上的所有內容 (Manage everything on your Page)**

> 官方：「The following permissions are required for this use case and added by default:
> `business_management`, `pages_show_list`, `public_profile`.
> Click **Add** next to each additional features or permissions.」

其他選項（Facebook Login、廣告管理員）都**不要選**。

### 步驟 2：加入 `pages_read_engagement`
進入 App → 左側 **「使用案例」** → **管理粉專上的所有內容** → 權限右邊按 **「新增」(Add)** → 選 `pages_read_engagement`

（`pages_show_list` / `business_management` / `public_profile` 會自動帶）

### 步驟 3：設定重新導向網址
**應用程式設定 → 基本資訊 → 有效 OAuth 重新導向 URI** → 新增：

```
https://mapledesire-boop.github.io/whitekuma/
```

### 步驟 4：把 App ID + App Secret 給我

我會立刻跑：

```bash
node scripts/get_fb_page_token.mjs <APP_ID> <APP_SECRET> --url
```

產生授權網址給你 → 你貼到瀏覽器按「繼續」授權 → 跳轉後網址整條貼回來給我 → 我完成：

1. 換 User Token → 延長成 60 天長期 token
2. `/me/accounts` 取 `tigerbowlingsports` 的 Page access token
3. 實測讀貼文，列出油圖貼文
4. libsodium 加密寫入 GitHub Actions secret `FB_ACCESS_TOKEN`
5. 立刻觸發一次油圖更新驗證

### 步驟 5（選做，但建議）：永久 token
60 天到期後要續期。要**永久有效**就用 Business Manager 的 System User：

**Business Settings → 使用者 → 系統使用者 → 建立 → 對這個系統使用者指派「開發者應用程式」= 你的新 App**，再在粉專的「配對帳號」指派該系統使用者為粉專管理者 → 得到永久 token。

---

## 需要的資料（最終版）

| 項目 | 來源 | 必要 |
|---|---|---|
| 新 App ID | 建立新 App 後的基本資訊 | ✅ |
| 新 App Secret | 同頁「顯示」 | ✅ |
| `tigerbowlingsports` 粉專管理權限 | 粉專設定 → 進階版權限 → 管理應用程式 | ✅ |
| `pages_read_engagement` 權限 | 使用案例頁按「新增」 | ✅ |
| OAuth 重新導向 URI | 基本資訊頁 | ✅ |

---

## 附帶效益（已上線）

新 App 的審核缺項我已備好：

| 項目 | 網址 |
|---|---|
| 隱私權政策 | `https://mapledesire-boop.github.io/whitekuma/privacy.html` |
| 服務條款 | `https://mapledesire-boop.github.io/whitekuma/terms.html` |
| App 圖示 1024×1024 | `https://mapledesire-boop.github.io/whitekuma/meta/app-icon.png` |
| 資料刪除要求網址 | `https://mapledesire-boop.github.io/whitekuma/privacy.html`（同頁說明刪除流程） |

---

## 既有油圖不會被刪除

`scripts/fetch_oil.mjs` 三路徑都保留現有檔案；workflow 另有「偵測到刪除就還原」保險。
即使 Facebook 來源失效，網站仍會繼續用鏡像站來源，既有油圖一律不刪。
