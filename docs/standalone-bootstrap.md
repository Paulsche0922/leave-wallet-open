# 獨立 Firebase 專案部署與「首次連長啟用」作業指南

本指南適用於將「休假存摺 App」部署至**全新獨立的 Firebase 專案**（尚未與既有點名簿或工管表串接，且可能尚未開通 Cloud Functions／Blaze 計費方案）。

---

## 1. 測試資料與正式資料庫隔離保證

1. **測試種子腳本硬鎖定（`scripts/emulator-admin.mjs`、`scripts/seed-emulator.mjs`）**：
   - `npm run seed` 僅允許寫入 `demo-*` 專案且強制檢核連線位址為 `127.0.0.1`／`localhost`，任何非 `demo-*` 專案或非本機位址皆在初始化前直接攔截中止，**測試帳號（`0911000001`～`0911000010`、`LeaveDemo#2027`）絕不會進入正式資料庫**。
2. **正式版前端徹底移除假資料入口**：
   - 當 `VITE_USE_EMULATOR=false` 時：
     - 禁止指向 `demo-*` 專案 ID；
     - 登入頁不顯示測試環境提示，批次匯入頁隱藏「一鍵產生測試名冊」按鈕；
     - 未設定 `VITE_ROLLCALL_CONNECTED=true` 時，「點名簿對應」頁、值星看板與簽核頁一致顯示**「尚未連接點名簿」**，**絕不載入測試假名冊（`ROLLCALL_ROSTER_FIXTURE`），亦不會把真實人員誤判為異常或未建檔**；
     - 未開通 Cloud Functions 排程（且資料庫無後端排程心跳）時，歲時祭儀公告面板清楚標示**「原民會背景追蹤：尚未開通」**，未發布年度維持顯示「待公告」，假參仍可手動登錄經核對之公告。

---

## 2. 獨立 Firebase 專案首次啟用四步驟

### 步驟一：於獨立 Firebase 專案啟用 Auth 與 Firestore
1. 於 Firebase Console 建立獨立專案（例：`unit-leave-wallet-prod`，**不更動既有點名簿或工管表專案**）。
2. **Authentication ➔ Sign-in method**：啟用 **Email/Password**。
3. **Firestore Database**：建立資料庫（建議區域 `asia-east1`），部署本專案安全規則與複合索引：
   ```powershell
   npx firebase deploy --only firestore:rules,firestore:indexes --project <YOUR_PROJECT_ID>
   ```

### 步驟二：產生「首位連長一次性開通碼」（寫入單一開通碼，零測試帳號）
確認已執行 `npx firebase login`（或備妥服務帳號金鑰 JSON），於終端機執行：

```powershell
npm run bootstrap:commander -- --project <YOUR_PROJECT_ID> --phone 09xxxxxxxx --hours 24
```
- 若使用服務帳號金鑰檔，可加 `--credentials ./serviceAccountKey.json`。
- 腳本會先確認該專案尚無任何連長帳號且 `lw_system/bootstrap` 尚未鎖定，亦會攔截 `09110000xx` 等測試號碼，僅寫入一組限時、一次性之 12 碼 `BOOTSTRAP_COMMANDER` 開通碼。

### 步驟三：建置並部署正式版前端
1. 複製 `.env.example` 為 `.env.production.local`，填入該獨立 Firebase 專案之 `VITE_FIREBASE_*` 參數（維持 `VITE_USE_EMULATOR=false`、`VITE_ROLLCALL_CONNECTED=false`、`VITE_CIP_BG_TRACKING_ENABLED=false`）。
2. 綁定 Hosting target 並部署前端：
   ```powershell
   npm run build
   npx firebase target:apply hosting leave-wallet <YOUR_SITE_ID> --project <YOUR_PROJECT_ID>
   npx firebase deploy --only hosting:leave-wallet --project <YOUR_PROJECT_ID>
   ```

### 步驟四：連長開啟網頁完成「首次開通」
1. 連長本人以手機或電腦開啟正式網址 ➔ 點選**「首次開通（輸入開通碼）」**。
2. 輸入步驟二綁定的連長手機號碼、12 碼一次性開通碼與自設密碼（至少 8 碼，不可含手機或末四碼）➔ 點選「驗證開通碼」。
3. 畫面顯示**「連長首位開通」**，填寫連長基本資料後按「送出開通」：
   - Firestore Rules 在同一個原子交易（Batch）中同時建立連長 `lw_accounts`、已核定 `lw_personnel`、`lw_public_roster`、標記開通碼已使用，並寫入一次性鎖定文件 `lw_system/bootstrap`（此後任何第二組首位連長開通碼皆會被 Rules 永久拒絕），接著自動初始化 `lw_system/config`。
   - 開通完成後連長即直接進入系統，可由「全連名冊／批次匯入／連長設定」建置真實單位名冊與核發人員開通碼。
