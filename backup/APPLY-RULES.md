# 資料庫規則（已於 2026-11-29 套用）

## 現況

- 檔案：`backup/rtdb-rules.json`（21 節點，根層 `.read/.write` 皆 `false`）
- 已透過 Firebase Admin API 發布至正式庫
- 套用前舊規則：`{"rules":{".read":true,".write":true}}`（全開）

## 套用後實測結果

| 檢查 | 結果 |
|---|---|
| 匿名讀 historyRounds | 200 ✓ |
| 匿名讀 openEvents / matchPoolsData / restaurantReviews / settings | 200 ✓ |
| 匿名讀 members / admins / permissions / historyBackups | 401 ✓ |
| 匿名寫任意節點 | 401 ✓ |
| 前端網站載入（圖鑑 21+6、場次 376） | 正常 ✓ |

## 關鍵設計：根層必須是 false

RTDB 的 `.read` / `.write` 會**向下繼承**。

- ❌ 根層設 `"true"` → 整棵樹公開，`members`、`admins` 的 `auth != null` 等於失效
- ✅ 根層設 `"false"` → 各節點自行定義，未定義者一律拒絕

這是第一版規則（v2）的錯誤，已修正為 v3。

## 如果要回退

Console → 規則 → 貼上：

```json
{"rules":{".read":true,".write":true}}
```

（回到全開，但**不建議**）
