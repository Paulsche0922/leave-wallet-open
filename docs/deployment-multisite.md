# Firebase Hosting Multi-Site ＆ 共用 Firestore 安全部署檢核指南（Phase 4）

> **重要聲明**：本專案預設在 `.firebaserc` 鎖定本機模擬器專用專案 `demo-leave-wallet`，所有開發與自動化驗收皆以假資料於本機執行，**絕不自動連線或寫入正式點名簿資料庫，亦不自動部署正式站**。日後經人工驗收核准準備上線時，請嚴格依本指南執行。

---

## 1. 與「點名簿 App」共用同一座 Firebase 專案之集合隔離架構

| 子系統 | Hosting Target | 使用之 Firestore 頂層集合 | 寫入端 | 讀取端 |
| :--- | :--- | :--- | :--- | :--- |
| **點名簿 App** | 點名簿既有站台 | `roster`、`reports`、`history`、`meta`、`batches` | 點名簿 App | 點名簿 App（休假存摺**絕不讀寫**此區集合） |
| **休假存摺 App** | `leave-wallet` | `lw_system`、`lw_activations`、`lw_accounts`、`lw_personnel`、`lw_public_roster`、`lw_duty`、`lw_leave_history`、`lw_opening_balances`、`lw_carryovers`、`lw_punishments`、`lw_weekly_schedules`、`lw_public_calendar`、`lw_unit_tasks`、`lw_absence_records`、`lw_seniority_requests`、`lw_ritual_notices`、`lw_rule_status`、`lw_leave_requests`、`lw_fractional_settlements`、`lw_separations`、`lw_return_refills`、`lw_swap_requests`、`lw_duty_checkoffs` | 休假存摺 App（六級 RBAC 驗證） | 休假存摺 App |
| **單向同步橋接** | — | `rollcall_leave_sync` | **僅限**休假存摺連長／代理複審核准流程（白名單 11 欄位） | 休假存摺值星／幹部 ＋ 點名簿 App（`advisoryOnly: true`，僅提示、不覆蓋人工點名與歷史） |

---

## 2. Firebase Hosting Multi-site 設定步驟

`firebase.json` 已設定 `"hosting": [{ "target": "leave-wallet", ... }]`，確保部署前端時只會發布至休假存摺專屬子站台，**不會覆蓋點名簿的預設 Hosting 站台**。

正式上線前設定步驟（將 `<SHARED_PROJECT_ID>` 與 `<LEAVE_WALLET_SITE_ID>` 換成實際專案與站台代號）：

```powershell
# 1. 在共用 Firebase 專案新增獨立 Hosting site（僅首次需要）
npx firebase hosting:sites:create <LEAVE_WALLET_SITE_ID> --project <SHARED_PROJECT_ID>

# 2. 將本機 target "leave-wallet" 綁定至該 Hosting site
npx firebase target:apply hosting leave-wallet <LEAVE_WALLET_SITE_ID> --project <SHARED_PROJECT_ID>

# 3. 僅建置並部署休假存摺前端站台（不動點名簿站台）
npm run build
npx firebase deploy --only hosting:leave-wallet --project <SHARED_PROJECT_ID>
```

---

## 3. 共用 Firestore Rules 與 Indexes 合併鐵律（嚴禁直接單邊覆蓋）

同一座 Firestore 資料庫全專案**只有一份生效的 `firestore.rules` 與 `firestore.indexes.json`**：

1. **Authentication 啟用檢查**：
   - 點名簿若原本僅啟用 Anonymous 登入，須於 Firebase Console ➔ Authentication ➔ Sign-in method 額外啟用 **Email/Password**（供休假存摺 `{phone}@leave-wallet.invalid` 帳號驗證），並保留點名簿既有登入方式。
2. **`firestore.rules` 合併檢查**：
   - 嚴禁在未合併點名簿規則前直接執行 `firebase deploy --only firestore:rules`！
   - 請將點名簿既有 `match /roster/{...}`、`match /reports/{...}`、`match /history/{...}`、`match /meta/{...}`、`match /batches/{...}` 區塊，與本專案 `firestore.rules` 內所有 `lw_*` 及 `rollcall_leave_sync` 區塊合併於同一份 `service cloud.firestore { match /databases/{database}/documents { ... } }` 內。
   - 在點名簿側讀取 `rollcall_leave_sync` 時，可將 `match /rollcall_leave_sync/{syncId}` 的 `allow read` 擴充為 `allow read: if live() || <點名簿讀取條件>;`，**寫入條件維持不變**（僅限休假存摺 `canFinalApprove()`／`isStaff()` 取消提示，確保點名簿與一般同袍無法竄改同步狀態）。
3. **`firestore.indexes.json` 合併檢查**：
   - 將本專案 `firestore.indexes.json` 中的 5 組 `lw_*` 複合索引併入共用索引檔後，再部署 `firestore:indexes`。

---

## 4. Cloud Functions v2（原民會歲時祭儀背景定期追蹤）部署

`functions/` 內含 `asia-east1` 區域之三支 Cloud Functions v2：
- `scheduledSyncCipRitualNotices`：每 24 小時（`Asia/Taipei`）於後端自動巡檢原民會歲時祭儀專區新公告與更正，關閉 App 亦持續追蹤。
- `triggerCipRitualSync`：假參／管理者／連長手動觸發立即同步（`onCall`，驗證 `canProxy` 角色）。
- `cipRitualFeedHttp`：配合 Hosting `/api/cip-ritual-feed` Rewrite 提供同源公告代理。

部署指令（需專案已啟用 Cloud Functions / Cloud Scheduler）：

```powershell
npx firebase deploy --only functions --project <SHARED_PROJECT_ID>
```
