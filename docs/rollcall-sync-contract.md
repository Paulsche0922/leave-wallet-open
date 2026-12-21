# 點名簿 ⇄ 休假存摺 資料交換契約（v1，Phase 1 定稿、Phase 2 啟用）

## 分工
| 系統 | 負責 | 不負責 |
| --- | --- | --- |
| 點名簿 | 人員主名冊 `roster/{personId}`、實際出勤點名 `reports`、回報歷史 `history`、`batches` | 假單、核准、額度 |
| 休假存摺（本專案） | 假單、核准流程、各假別額度、歷史補登、三級處分 | 點名紀錄、出勤事故 |

- 點名簿的出勤或事故紀錄**不會**被讀成休假帳；休假存摺的歷史補登**不會**回寫或修改點名簿任何歷史。

## 人員對應
- 主鍵：點名簿 `roster` 文件 ID（`lw_personnel.rollcallPersonId`）。不以姓名對應，改名不影響。
- 休假存摺自有 `personId`（Firestore 自動 ID，不隨姓名變動）作為備援鍵。
- Phase 1 只以測試名冊（`src/utils/rollcallMapping.ts` 的 `ROLLCALL_ROSTER_FIXTURE`）驗證：已對應、未對應、點名簿查無、重複對應、點名簿已停用、點名簿有但存摺未建檔。

## 同步集合 `rollcall_leave_sync/{syncId}`（單向：休假存摺 ➔ 點名簿）
`syncId` = 休假存摺假單 ID。欄位白名單（多一個欄位即拒寫）：

| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `schemaVersion` | `1` | 契約版本 |
| `syncId` | string | 假單 ID |
| `rollcallPersonId` | string | 點名簿 roster 文件 ID |
| `walletPersonId` | string | 休假存摺人員 ID |
| `rollcallStatus` | `LEAVE` \| `NIGHT_PASS` \| `NIGHT_STAY` | 點名所需狀態（病假等一律 `LEAVE`，不揭露假別） |
| `startAt` / `endAt` | ISO 8601（+08:00） | 實際離營／收假時間（含取消提早假 08:00 的結果，不含處分細節） |
| `state` | `ACTIVE` \| `AMENDED` \| `CANCELLED` | 狀態 |
| `revision` | number | 每次更正或取消 +1 |
| `notice` | string \| null | 給點名人員的提示，例如「假單已取消，請人工確認點名」 |
| `advisoryOnly` | `true` | 僅供參考，不代表已點名 |

### 推送規則（`decideSync()`，已有單元測試）
1. 只推**已核准且生效**的假單；`PENDING`、退件不推。
2. 已推送的假單被取消或退回 → 同一文件 `state=CANCELLED`、`revision+1`、附提示。
3. 已推送的假單時段更正 → `state=AMENDED`、`revision+1`、附提示。
4. 已結束超過 1 日、且從未推送過的假單不補推（避免回改點名歷史）。
5. 未對應點名簿 ID 的人員不推。

### 點名簿端義務（Phase 2 於點名簿實作）
- 只**讀取**並顯示提示；**不得**據此自動送出點名、**不得**覆蓋已完成的人工點名、**不得**回改 `reports`/`history`。

### 不得同步的資料
電話、病因、處分細節與事由、個人假別餘額、外宿地址、緊急聯絡人。`assertSyncDocSafe()` 會阻擋白名單以外的欄位與疑似手機號碼。

## Rules
- Phase 1：`rollcall_leave_sync` 讀寫全部拒絕。
- Phase 2 規劃：寫入限休假存摺的連長／代理管理者核准流程；讀取開放給點名簿使用者；欄位白名單同上。
- ⚠️ 兩個 App 共用同一座 Firestore 時，只能有一份 `firestore.rules`。正式部署前必須把本專案的 `lw_*` 與 `rollcall_leave_sync` 規則**合併**進點名簿現有規則，不可互相覆蓋。另需在同一專案啟用 Email/Password 登入（點名簿目前只啟用匿名登入）。
