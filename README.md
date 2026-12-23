# 休假存摺 App

> 個人開發的開源專案（[MIT 授權](LICENSE)），**非國防部或任何單位的官方系統**。假別規則請以現行法規與單位規定為準。
> 範例姓名、電話與帳號都是虛構的。自行架設時請用自己的 Firebase 專案，並且**不要把真實名冊、單位番號、駐地或金鑰提交到公開的 repo 或 issue**。

連隊休假勤務統計報告 Mobile-First Web App。採 React 18 + TypeScript + Vite + Tailwind CSS + Firebase（Firestore／Auth／Cloud Functions v2），所有日期鎖定台灣時間（`Asia/Taipei`）動態計算，編制人數完全動態擴展（不寫死任何人數或年份上限），所有休假**只計日數、不計次數**。

- 系統需求規格：[SPEC.md](SPEC.md)
- 開發架構契約：[AGENTS.md](AGENTS.md)
- 點名簿單向資料交換契約：[docs/rollcall-sync-contract.md](docs/rollcall-sync-contract.md)
- 獨立 Firebase 專案部署與首次連長啟用指南：[docs/standalone-bootstrap.md](docs/standalone-bootstrap.md)
- Multi-site Hosting 與共用 Firestore 部署指南：[docs/deployment-multisite.md](docs/deployment-multisite.md)

> **安全隔離預設**：`.firebaserc` 預設綁定本機模擬器專案 `demo-leave-wallet`，所有測試與手機預覽皆使用假資料於本機模擬器執行，**不寫入正式點名簿、不部署正式站**。

## 本機啟動與手機預覽（Windows PowerShell）

```powershell
npm install
npm run emulators      # 終端機 1：Firestore(8080) + Auth(9099) + Functions(5001) + PubSub(8085) + 祭儀排程器
npm run seed           # 終端機 2：寫入完整假資料（六級角色、排假、外散宿、點名簿同步、處分、退伍預警）
npm run dev            # 終端機 2：http://localhost:5173/（同區網手機可開 http://<電腦區網IP>:5173/）
```

## 自動化測試與建置驗證

```powershell
npm test                      # Vitest 單元測試（全假別引擎、慰假計算機、結訓假、零碎池、換假、值星統計與部署設定）
npm run test:rules            # Firestore Emulator 六級 RBAC 越權測試、批次匯入、Phase 2~4 簽核與清點規則
npm run build                 # Functions 編譯 + tsc -b 強型別檢查 + Vite 生產建置
node scripts/e2e-mobile.mjs   # 手機視窗（390×844）端對端實測 + Firestore REST 越權攔截驗證
```

## 本人改基本資料，點名簿名冊以存摺為主

- 首頁「我的基本資料」：本人可改姓名、級職、班組，並可延後退伍日，免核定立即生效；連長與假參會收到通知。
- 有設定 `VITE_ROLLCALL_*` 時，姓名、級職、班組、性別、新增與移除會寫進點名簿專案的 `roster/{id}`；沒設定就不寫。
- 點名簿不在這個 repo。它的 `roster` 欄位是 `name`、`rank`、`category`、`squad`、`female`、`active`、`order`、`updatedAt`、`walletAt`；規則應只收 `walletAt == request.time` 的寫入，並允許存摺新增 `history`。匿名登入下這只能防誤改，不是身分驗證。
- 跨專案規則測試：把 `ROLLCALL_RULES` 設成點名簿的 `firestore.rules` 路徑後執行 `npm run test:rules`；沒設定會略過。
- 班組清單在 `src/utils/departmentOrder.ts`，改成自己單位的名稱時，`firestore.rules` 的 `selfUpdateIdentity` 要一起改。

## 近期更新

- **返營回報**：首頁大按鈕，快遲到與逾時提醒；洽公、休假、外散宿分開統計，可一鍵複製簡訊。
- **通知公告**：最近 14 天的個人通知與全連公告；提早放假有慶祝彈窗。
- **手機通知（選用）**：網頁端已完成（`public/sw.js`、`lw_push_subs` 規則）。發送端不在這個 repo，沒設定 `VITE_PUSH_PUBLIC_KEY` 就不會出現。
- **休假、洽公名冊與每日假況**：洽公可選地點；只出去幾小時的不算整天休假。
- **簽核與勤務**：一人一列名單、勤務禁止可分組與設定期間、處分可多選人員一次下達。
- **省讀取量**：手機會快取已讀資料，登出時清除。

## 測試帳號（僅本機模擬器）

密碼一律為：`LeaveDemo#2027`

| 手機帳號 | 姓名 | 角色／職務 | 測試重點 |
| :--- | :--- | :--- | :--- |
| `0911000001` | 林志遠 | `commander`（連長） | 角色與值星指派、三級處分、越級直批、7.0 日營長兩段鎖、離職離退審認 |
| `0911000002` | 陳柏翰 | `manager`（管理者） | 全連檢視、代建檔、連長不在營時代理複審准假（無處分與核定離退權） |
| `0911000003` | 張國強 | `sub_manager`（副管理者） | 全連檢視、協辦初審剔退、今晚外散範例 |
| `0911000004` | 黃怡君 | `hr`（假參）＋本週**值星班長** | 批次匯入、月表分梯排假、初審剔退、原民會公告背景追蹤核對、值星看板 |
| `0911000005` | 王小明 | `member`（一般） | 原住民歲時祭儀假、慰假計算機、請假／結訓假／零碎時數、換假、今晚外宿 |
| `0911000006` | 李大華 | `member`（一般） | 退伍欠假紅燈警告（自動鎖預假）、禁足管制留守、退伍結算二次確認 |
| `0911000007` | 吳建宏 | `member`＋本週**值星官** | **值星專屬動態看板**（放收假分梯、`08:00` 警示、收假清點打勾、外散宿分流、點名簿對齊與一鍵複製回報文字）、換假乙方確認 |
| `0911000008` | 鄭雅文 | `member`（自助待核定） | 未核定前強制套用駐地縣市／非原民／無外宿／0 日額度保底 |
| `0911000009` | 周啟明 | `member`（調出封存） | 離職調出封存（不計入應到母數）➔ 回鍋復歸抓舊身分並強制重填攜入假數 |

開通碼：`DEMQACT23456`（代建檔人員 `0911000010`）、`NVTEQ2345678`（自助邀請）、`EXPDQ2345678`（已過期）。

## 四階段完成架構總覽

1. **Phase 1（系統地基、動態年度、不限人數批次匯入與透明存摺）**：限時一次性開通碼、可設期限的全連共用邀請碼、六級角色與輪替值星分離、600+ 筆 CSV 自動分塊匯入、2026 歷史日數補登與動態跨年確認結轉、三級處分、退伍欠假紅燈警告。
2. **Phase 2（週／月／年三視角、全連共用放假行事曆、慰假計算機與原民會背景追蹤）**：逐日跨週跨月拆分、CKPage 慰假本人驗算與沙盤試算、原民會歲時祭儀 Cloud Functions 後端排程追蹤、假參分梯排表、初審剔退／代理複審／連長直批、公開行事曆物理資料遮罩與 `rollcall_leave_sync` 單向同步。
3. **Phase 3（平日防呆請假／外散宿、7.0 日營長兩段鎖、零碎池月結、換假與離職離退）**：結訓假撞例假直接吃掉、`0.5~3.5h` 零碎假時池月底滿 `4h` 進位 `0.5 日`、代理人雙向防撞期、`>=7.0 日` 呈營長批示兩段鎖、雙方確認換班／換假、調出回鍋重填假數與退伍永久封存。
4. **Phase 4（值星純檢視動態看板、收假現場清點、點名簿留守統計回報文字與 Multi-site 部署設定）**：今日放假分梯（含 `08:00` 取消提早假警示）、收假分梯與現場清點打勾（`lw_duty_checkoffs`）、外散／外宿分流名單、動態對齊 `ACTIVE` 現員與 `rollcall_leave_sync` 之留守編組統計、去敏化一鍵複製回報文字、全連週份放假一覽表，以及 Multi-site Hosting 與共用 Firestore Rules 設定。
