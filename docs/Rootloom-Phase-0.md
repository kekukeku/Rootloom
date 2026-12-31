# Rootloom Phase 0 本機證據與檢查清單

日期：2026-12-31（Asia/Taipei, CST）。本輪僅完成 Phase 0 本機可驗證部分；未部署雲端、未讀取帳號憑證、未建立或修改任何雲端資源、未使用真實資料、未提交或推送 git。

## 隔離與邊界

- 既有桌面版修改檔（`src/`、`src-tauri/`、既有 docs）全數保留，本輪未改動。
- 新增檔案僅位於 `canary/phase0/` 與本文件。
- CloudBase 認證檔位於工作區外（`~/.config/.cloudbase/`），依指示本輪不部署，由 Codex 以 MCP／雲端控制台獨立核對。
- 合成 canary 僅使用虛構資料：命名空間固定前綴 `__rootloom_phase0_canary__<UUID>`、名稱皆有 `[fixture]`；函數會拒絕非此前綴的 namespace、文件 ID、actorId、requestId，且不同 namespace 互相隔離。
- 無外部網路、字型、登入或執行時依賴；無付費服務。

## 本機已驗證證據

### 工具與環境

| 項目 | 指令／事實 | 結果 |
| --- | --- | --- |
| CloudBase CLI | `tcb --version` | `CloudBase CLI 3.6.3` |
| Node.js | `node --version` | `v22.23.1` |
| 本機日期 | `date '+%Y-%m-%d %H:%M:%S %Z'` | `2026-12-31 09:43:45 CST` |
| cloudbase-mcp | `command -v cloudbase-mcp` | `/Users/kevinkuo/.local/bin/cloudbase-mcp` 存在；實施計劃先前記載缺少 `@cloudbase/cloudbase-mcp`、尚未讀取帳號；本輪未執行／未驗證，待 Codex 恢復工具或改用官方控制台 |

### 合成 Node 函數交易 Canary

檔案：

- `canary/phase0/functions/rootloom-phase0-canary/index.mjs`
- `canary/phase0/tests/canary.test.mjs`
- `canary/phase0/package.json`

實作內容：本地 Node 函數處理器（`createCanaryHandler` / `runCanaryTransaction`）與記憶體文件交易適配器（`createMemoryDocumentDb`，模擬 CloudBase 交易全有或全無提交）。單次交易跨 `persons`（兩人）與 `families`（兩家庭）四個文件及 `revisions`、`requests` 集合，使用伺服器注入時間與文件版本，不使用裝置時鐘排序。

已測案例：

1. 提交：兩人、兩家庭版本由 1 升到 2，關係欄位保持，寫入 1 筆修訂與 1 筆請求記錄，所有 ID 均在 fixture namespace 內。
2. 交易中途注入失敗（已寫入四文件與修訂後、提交前）：所有文件版本、關係、修訂、請求記錄完整回滾至交易前；同一 requestId 重試只提交一次。
3. 提交階段注入失敗：無部分更新；同一 requestId 重試成功，再次重試回傳完全相同結果且版本／修訂不重複增加。
4. 同 requestId 但內容不同：以 `REQUEST_ID_CONFLICT` 拒絕且不寫入任何資料。
5. 過期 baseVersion：以 `VERSION_CONFLICT` 拒絕並完整回滾；偽造非 fixture ID／namespace 以 `FIXTURE_ISOLATION_VIOLATION` 拒絕；同一記憶體 DB 內兩個 namespace 互不影響。

實際執行指令與結果（工作目錄 `canary/phase0`）：

```text
$ node --test tests/*.test.mjs
# tests 6
# pass 6
# fail 0
[exit code: 0]
```

限制：此為本地合成交易模型，**不是**實際 CloudBase 免費環境 SDK／文件庫交易證據；免費環境是否支援交易、實際交易文件數上限與錯誤行為仍待 Codex 在指定環境以 fixture 驗證。依計劃，未取得雲端交易證據前不進入 Phase 2–3 正式建置。

### 子路徑託管 Canary

檔案：

- 部署載荷（未部署）：`canary/phase0/hosting/public/rootloom-canary/index.html`、`assets/canary.js`
- 本機子路徑伺服器：`canary/phase0/hosting/serve.mjs`
- 測試：`canary/phase0/tests/subpath-hosting.test.mjs`

已測：`/rootloom-canary` 308 導向 `/rootloom-canary/`；根路徑 `/` 回 404 不誤掛；`/rootloom-canary/` 與 `/rootloom-canary/?fixture=1` 回 200 同一 HTML 且無 `http(s)://` 外部引用；腳本資產使用 `/rootloom-canary/assets/canary.js` 子路徑；深層路徑（如 `/rootloom-canary/nested/deep/route`）回 404，不再以 SPA fallback 假裝成功；缺少資產回 404。

限制：僅本機模擬，實際 CloudBase 靜態託管子路徑、系統網址提示頁、微信內建瀏覽器／一般瀏覽器、登入安全網域與工作階段恢復均待外部網路與裝置實測。

## Phase 0 待辦與待驗項目（須雲端／外部證據）

| 項目 | 目前狀態 | 待驗內容／負責 |
| --- | --- | --- |
| 既有環境權益與免費期限 | 先前觀察（非本輪量測）：上海 gitee 試用環境到期 **2027-01-18**、無超額、每月 **3,000** 資源點。以本機日期 2026-12-31 計距到期少於 30 天。 | Codex 獨立核對指定環境 ID、地區、已部署內容、套餐、到期日、續期與超額／自動扣費設定；立即安排續期與離線備份檢查。 |
| 系統網址提示頁、根路徑、子路徑、重整、微信／一般瀏覽器、登入來源與工作階段 | 未量測（僅本機子路徑 canary 通過） | Codex／實機量測系統網址各項；正式使用資格須官方確認，平台允許正式使用與網址能打開分開判定；不自行升級或遷真資料。 |
| 兩省份、兩家電信、台灣早晚各 5 次（停用 VPN） | 未量測 | 記錄提示頁、登入、重開、圖、照片、儲存結果；各網路至少 9/10 完成，持續阻斷須解決。 |
| 用量基準 | 未量測 | 實測 10 次冷開頁、20 次修改、10 次縮圖與原圖瀏覽、1 次備份前後用量差額；預估用量 >70% 縮小試用，>90% 停上傳編輯並限制讀取，頻寬仍增即停站；到期前 30 天再核對續期與離線備份。 |
| 雲端文件庫交易 Canary | 本地合成通過；雲端未驗證 | Codex 部署／執行隔離 canary（fixture 唯一前綴）並獨立核對：交易提交、注入失敗回滾、相同 requestId 重試只產生一筆、修訂與版本一致；測最大交易文件數上限；清理 fixture 資料。 |
| 靜態託管子路徑 Canary | 本地模擬通過；雲端未部署 | Codex 上傳 `canary/phase0/hosting/public/rootloom-canary/` 至專屬子路徑（不覆蓋先前小網站），核對根路徑、子路徑、重整、資產路徑與登入網域。 |
| 正式使用資格 | **待定**（未經官方確認） | 若系統網址不符正式條件，僅交付本機版與線上示範，桌面為主庫，不遷真實資料。 |
| 外部網路／裝置實測 | **待量測** | 未量測前維持 pending，不以本機結果宣稱通過。 |

## Codex 獨立核對清單

- [ ] 核對指定環境 ID、地區、套餐、到期日 2027-01-18、續期、3000 點與超額／自動扣費設定；於到期前 30 天內完成續期與離線備份確認。
- [ ] 恢復 `cloudbase-mcp`（或改用官方控制台）並確認指定環境已部署內容，不覆蓋先前小網站。
- [ ] 以 fixture 唯一前綴部署／執行 `canary/phase0/functions/rootloom-phase0-canary/index.mjs` 對應雲端函數與交易，留存提交、回滾、重試、上限證據，結束後清理 fixture。
- [ ] 部署子路徑 hosting canary 並留存系統網址根／子路徑、重整、資產、微信與一般瀏覽器、登入與工作階段恢復證據。
- [ ] 執行外部網路矩陣與用量基準（10 冷開頁、20 修改、10 縮圖／原圖、1 備份），記錄用量差額與 70%／90% 門檻判定。
- [ ] 確認無真實資料、無密鑰外洩、無未授權 commit／push；正式使用資格仍待官方確認前不切換主庫。

## 實際雲端證據（2026-12-31）

本節更新上列待辦。使用已修復的 CloudBase MCP 2.40.0，目標環境 gitee，上海，正常，文件資料庫及 SCF。體驗版每月 3,000 點，開測前用量 1.23 點，2027-01-18 23:59:59 到期，無超額、自動續費未開。未送出續期。官方資料將系統網址限定在開發測試，正式資格仍未取得。

- 託管只上傳兩個虛構示範檔至原本空的 `/rootloom-canary/`。系統網址根路徑回 200，子目錄的 HTML 與 JS 都回 200 且與本機檔一致，未知深層路徑回 404。使用 Chrome 實測，首次顯示騰訊雲測試域名提示。點確定後可見腳本輸出，重新整理成功。未變更環境的首頁或路由規則。
- 四個 `rl_phase0_*` 集合均為新增，已設 ADMINONLY。Event 函數部署在 `functions/rootloom-phase0-canary/`，Node 20，無 trigger 或 HTTP 路由。獨立跑本機測試共 9 項全部通過。
- 第一次真實 SCF 呼叫成功執行，但函數回傳 `ok:false`。fixture 建立與計數正確，最終清理成功。rollbackProbeTriggered 為 false，rollbackRevisionAbsent 與 rollbackRequestAbsent 為 false，沒有到達正常提交或重送。需查清 SDK 真實錯誤。此輪未證明雲端交易可用。
- 族人登入、微信、跨省／跨電信、用量差額及正式使用資格尚未驗證。未上傳真實資料。


## Phase 0 修正（2026-12-31，Antigravity review 1 RED_PHASE_0）

本輪只修正本機 `functions/rootloom-phase0-canary` 與 hosting canary、測試與本文件；未使用密鑰、未部署、未操作雲端管理、未提交推送、未觸碰既有桌面版檔案。實際部署與呼叫仍由 Codex 執行。

### 根因與 SDK 行為（`@cloudbase/node-sdk` 4.3.0 原始碼核對）

- 首次真實 SCF 回傳 `ok:false` 且 `rollbackProbeTriggered=false`、`rollbackRevisionAbsent=false`、`rollbackRequestAbsent=false`：舊版以 `doc(id).get()` 讀取不存在的 request/revision。4.3.0 gateway 對單文件 GET 的 404 會轉成錯誤（預設 `throw` 為 true），因此交易初始讀取 missing request 時直接拋錯，後續缺席檢查也拋錯，從未進到 rollback probe / commit。
- SDK 對缺失文件可能拋出錯誤、回傳 `{}` 或 soft `{code,message}`；本版不對缺失文件使用 `doc.get()` 作為存在性判斷。

### 修正後行為

1. **讀取**：非交易期間所有存在性／內容讀取改用 `collection.where({_id, namespace}).limit(1).get()`，缺失回空 list、不觸發單文件 404；並驗證回傳必為 list 與 SDL result code。交易內只使用官方支援的 `doc()` 單文件操作，且只讀取已 provision 的四個 entity，不在交易內讀 missing request；重試冪等改由交易前以 `where` 複合條件檢查既有 request 記錄，不 seed 假 request/revision，也不吞任何非預期錯誤或 unexpected absence。
2. **交易**：改用明確 `db.startTransaction()` / `tx.commit()` / `tx.rollback()`，檢查 start 結果與 transaction id、commit/rollback result code、`tx.commited===true`；rollback 以交易後重新讀取的 persisted entity 版本／notes、revision/request 計數與缺席狀態確認，rollback 呼叫本身失敗時仍保留原始 callback 錯誤（例如 `INTERNAL_ROLLBACK_PROBE`），並以 `ROLLBACK_NOT_CONFIRMED` 回報未確認回滾。
3. **失敗消毒**：回傳新增頂層 `failure`（`{step, code}` 或 `null`）與固定 `transactionSizeProbe` metadata；不包含任意 message、namespace、log、stack、SDK 原始 keys 或文件內容。錯誤碼只接受安全識別字格式，其餘正規化為 `UNKNOWN/SDK_ERROR`。SDK 拋錯、soft `{code,message}`、`{}` 或不完整寫入結果一律視為失敗，不誤報成功；cleanup 失敗亦回報 `CLEANUP_FAILED`。
4. **交易大小探針**：新增固定 upper-bound probe，於單一交易對四個既有隔離集合（persons/families/revisions/requests）各寫入 5 個 probe 文件（共 20 個文件）後拋出專用錯誤並 rollback，再以持久化 namespace 計數確認全部消失。**已驗證 bound：20 文件／4 集合**；**實際平台限制**依官方 CloudBase 事務文件：交易僅支援單文件 `doc` 操作、不明列讀寫次數上限、單一交易執行時間上限 10 秒（故正式 mutation 仍保持短小，單次業務交易為 4 個 entity update + revision + request = 6 文件／4 集合）。雲端實際環境是否接受此 20 文件 bound 仍待 Codex 部署呼叫確認。
5. **Hosting**：單一 base `/rootloom-canary/`，只以 query/hash 做探針（`?fixture=1`、`location.hash`），不再使用深層路徑；本機伺服器移除 SPA fallback，深層未知路徑回 404 以鏡像實際 CloudBase 行為；保留舊根路徑隔離（`/` 仍不誤掛、不覆蓋原環境首頁）。
6. **真實登入工作階段**：本輪不執行、不冒充已驗證。後續 roll-forward 僅使用**現有試用方案**另案驗證真實 auth session（登入、重開、工作階段恢復），不啟用任何付費功能、不操作或改寫全域 auth 設定；未取得證據前維持待驗。

### 本輪本機測試與具體輸出

工作目錄 repo 根：

```text
$ node --test functions/rootloom-phase0-canary/test/*.test.cjs
# tests 6
# pass 6
# fail 0
[exit code: 0]
```

涵蓋：完整 commit／rollback／size probe／重試冪等／cleanup；commit 失敗後 finally 清理；soft SDK code 與 `{}` 讀取結果消毒失敗；soft commit code 檢查；rollback 本身失敗時保留 callback 錯誤並回報 `ROLLBACK_NOT_CONFIRMED`；CommonJS SCF 套件 pin 檢查。

工作目錄 `canary/phase0`：

```text
$ node --test tests/*.test.mjs
# tests 6
# pass 6
# fail 0
[exit code: 0]
```

Hosting 測試已改為驗證 `/rootloom-canary/?fixture=1` 回同一 HTML、`/rootloom-canary/nested/deep/route?fixture=1` 回 404、`/rootloom-canary/index.html` 與資產回 200、缺少資產回 404、根路徑 `/` 維持 404。

### 待 Codex 部署驗證

- 部署更新後的 `functions/rootloom-phase0-canary`，真實 SCF 呼叫應回傳 `ok:true`、`failure:null`、全部 assertions 為 true、`transactionSizeProbe` 為 4 集合 × 5 文件 = 20 文件，且 fixture 清理完成；若仍失敗，請回報消毒後的 `failure.step` 與 `failure.code` 以定位 SDK/雲端差異。
- 更新 hosting canary 兩個靜態檔（不覆蓋原環境首頁或其他 root 內容），確認 query/hash 下的子路徑可開、深層路徑 404 與雲端一致。
- 真實 auth session 與工作階段恢復另案驗證；不啟用付費功能、不改全域 auth 設定。

### 修正 1 的實際重測

- 小A首次 `RED_PHASE_0`，小D依回饋修正真實 SDK 的缺失文件及顯式回滾、20 筆測試界線與單入口路由。已獨立重跑 12 項本機測試，全通過。
- 更新後確認 SCF 為 Active。首次呼叫所有交易斷言通過，僅當次清理計數未回報成功。隨即以管理 MCP 逐集合確認四個測試集合均為 0 筆。再呼叫一次，回傳 `ok:true`、所有斷言為 true、`failure:null`，4 集合 × 5 文件共 20 筆回滾成功。20 是已驗證的負載，沒有宣稱是平台上限。實作正式寫入時須在同交易內處理重送記錄和版本，canary 測的是相同請求循序重送。
- CloudBase Auth 配置已核對，帳密啟用，匿名、郵件與手機關閉。獨立測試帳號與瀏覽器登入／工作階段恢復仍待執行。免費續期入口可見，官方說明需分享 CloudBase 相關內容並通過審核才會延長六個月，本案未提交申請。
- 請小A複審是否放行後續虛構示範開發。正式流量、用量、大陸各網路、微信裝置以及正式網址資格維持待驗。

### 小A第二輪判定

`GREEN_PHASE_0`。放行 Phase 1 與後續示範開發，資料限虛構。正式切換仍須驗證真實登入／撤權、用量、跨省／電信與微信、續期及正式網域資格、加密備份和退出演練。Phase 3 併發重送須在交易中保護請求記錄，遇衝突再比對已提交記錄，並以單文件版本判斷一致性。

### 測試保留方式

Phase 1 第二輪按 Ponytail 審查整併。本文舊 `canary/phase0/` 路徑是歷史證據，並非現行程式入口。保留真實 SDK 交易程式與 6 項測試（`node --test functions/rootloom-phase0-canary/test/*.test.cjs`）。託管以 `pnpm build:web && pnpm smoke:phase1` 驗證，無需維護第二套本機伺服器。雲端原有探針尚可重看。
