# 資料庫規則套用步驟

## 現在為什麼要套用

目前正式資料庫規則**全開**：任何人知道網址就能讀寫全部資料（含 `admins`）。
實測：匿名寫入 `_ruleProbe.json` → 成功。

## 檔案

`backup/rtdb-rules-v2.json`（21 節點）

## 步驟

1. 開 https://console.firebase.google.com/project/bowling-team/database/bowling-team-default-rtdb/rules
2. 把 `rtdb-rules-v2.json` 的內容**整份貼上**（含最外層 `{"rules":{...}}`）
3. 按「發布」

## 套用後必須立刻驗證（未登入開無痕視窗）

| 檢查 | 預期 |
|---|---|
| 首頁圖鑑 27 筆 | 看得到 |
| 場次池 376 場 | 看得到 |
| 餐廳評價 | 看得到 |
| 未登入能否寫入 | 不行 |

若首頁空白 → 立刻「復原」回上一版規則。

## 這版修掉了舊規則的三個致命問題

1. **舊版根層 `.read = auth != null`**：前端所有監聽都沒加 `if(user)`，
   未登入就掛上 → 套用後首頁全白。新版改 `true`（公開唯讀，與現況一致）。
2. **舊版 `admins` 只有 `.read` 沒有 `.write`**：管理員無法透過 Console 之外的介面維護。
   新版明確 `write: false`，只能由 Console 維護（前端本來就不寫）。
3. **舊版 `presetTeams` 死權限**：新版移除。

## 尚未涵蓋（刻意）

- `upcomingMatchUsage` 前端無寫入，但保留規則以備未來
- 所有 `.read` 公開的節點都是「本來就給大家看」的資料
- `members`（含 email）、`admins`、`permissions`、`historyBackups`、`eventBackups`、`rookieProtectionGroups` 需登入才可讀
