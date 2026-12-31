# Rootloom Phase 1 瀏覽器示範版對照與驗收記錄

日期：2026-12-31（Asia/Taipei）。本輪僅完成 Phase 1 的瀏覽器虛構示範與桌面既有工作區的傳輸分離；**未部署 CloudBase、未設定任何雲端認證／環境、未讀取真實 vault、未使用真實資料、未呼叫付費服務、未發送通知、未提交或推送 git**。既有桌面工作區修改（`src/`、`src-tauri/`、既有 docs）全數保留；Tauri 桌面入口與 `src-tauri` 指令未移除、未改動。

## 本輪實作範圍

- `src/lib/ipc.ts`：保留桌面 Tauri `invoke` 傳輸，依執行環境（`window.__TAURI_INTERNALS__`）選擇桌面或瀏覽器傳輸；瀏覽器不呼叫任何 Tauri command。
- `src/lib/syntheticSeed.ts`：僅內建虛構種子，**按 `src-tauri/src/db/seed.rs` 的形狀移植**（江南林氏・崇本堂、21 人、9 家庭、12 條親子關聯、6 筆大事記、建議焦點林綿安、含再婚／過繼入嗣 `heir_in`／農曆與模糊日期）；ID 為合成 `demo-*`，不連桌面 SQLite，也不讀真實 vault。
- `src/lib/browserTransport.ts`：瀏覽器內記憶體合成傳輸，實作人物／家庭／親子／事件／設定／頭像與生活照（Data URL，不上傳、不傳任意路徑）之編輯，以及搜尋、稱謂、體檢、GEDCOM 匯出與 JSON 示範快照。快捷新增父母／同輩沿用桌面 repository 語意：優先選擇生物學親子家庭（血緣優先於 `heir_in` 與更新時間），已滿的生物學家庭新增「新親」並建立收養關係。JSON 示範快照匯出時不帶媒體二進位，也不保留懸空的頭像／生活照參照與媒體中繼資料；匯入時清除缺資源參照並在驗證成功後才清空舊記憶體媒體。重新整理頁面後編輯回到內建虛構種子；僅手動排版（`manualPositionsByView` 依焦點與 treeMode 分鍵）以 `localStorage` 存在此瀏覽器，刪除人物後同步清理並持久化，還原快照時清除不可用排版與對應 localStorage 鍵（不影響其他鍵）。
- `src/lib/browserAnalysis.ts`：移植 Rust `analysis` 的稱謂 BFS／關係表與資料體檢（生卒衝突、在世卒年、壽命、字輩、生育年齡、世代差、循環血緣）；搜尋移植為已授權圖上的姓名、別名／字號、房支、地點、傳記等欄位掃描（瀏覽器無 SQLite FTS5）。
- `src/lib/gedcomExport.ts`：GEDCOM 7.0 匯出移植至瀏覽器，供下載 `.ged`。
- `src/lib/browserFiles.ts`：瀏覽器 `<input type="file">`、FileReader、Blob 下載；不接收任意桌面檔案路徑。接受圖片前以檔頭簽章檢查 PNG／JPEG／GIF／WebP（對齊桌面 `src-tauri/src/db/media.rs`），拒絕偽造 MIME 或 SVG。
- UI：`PersonEditor` 瀏覽器改用檔案選擇頭像／生活照；`ImportExportModal` 瀏覽器下載 `.ged`／SVG／PNG 與 JSON 示範快照、以瀏覽器選檔恢復 JSON 快照，並明示桌面限定項目。
- 瀏覽器隱藏破壞性桌面操作與同步：`TopToolbar` 隱藏「恢復示例家族數據」與「新建空白族譜」、以「虛構示範 · 無雲同步」取代同步入口；`App` 不掛載 `SyncCenterModal`／`ConflictModal`；`WorkspaceMenu` 的空白族譜入口不可達。瀏覽器 transport 對 reset、blank、所有同步、keychain、OAuth、桌面路徑指令一律回傳可讀的「瀏覽器示範版不提供（僅桌面版）」錯誤。
- 錯誤文案：瀏覽器載入／錯誤畫面不再顯示 SQLite／Tauri 啟動指令；搜尋提示不再宣稱 FTS5；稱謂視窗不再宣稱 Rust 後端。
- 建置：`vite.config.ts` 在 `--mode web` 使用單一 base `/rootloom/`，桌面模式維持 `/`；建置輸出到獨立且已加入 `.gitignore` 的 `dist-web/`。`scripts/serve-web.mjs` 僅本機模擬 Phase 0 觀測的 CloudBase 路由語意；`scripts/smoke-phase1.mjs` 驗證建置產物。

## 功能對照矩陣（以 `src/lib/ipc.ts` 指令為單位）

圖例：**共用**＝同一 UI／元件／演算法沿用到兩邊；**替換**＝瀏覽器以等價的本機合成傳輸／瀏覽器檔案 API 取代桌面路徑或 SQLite；**桌面限定**＝瀏覽器不提供、UI 隱藏或明示，transport 拒絕且不宣稱對等；**待對照**＝功能已可執行但桌面 vs 瀏覽器實機截圖／操作逐項比對尚未完成。

| 指令／功能 | 桌面版 | 瀏覽器示範版 | 分類與證據 |
| --- | --- | --- | --- |
| `load_graph`／`get_meta`／`update_meta` | SQLite | 記憶體內建虛構種子／本頁合成資料 | 替換；單元測試覆蓋形狀與 meta 更新 |
| `reset_with_sample` | 清空並重載範例 | 不提供；按鈕隱藏、transport `BROWSER_DESKTOP_ONLY` | 桌面限定；測試拒絕 |
| `create_blank_genealogy` | 清空並建始祖 | 不提供；入口隱藏、transport 拒絕 | 桌面限定；測試拒絕 |
| `create_person`／`update_person`／`soft_delete_person` | SQLite＋軟刪墓碑 | 合成記憶體；軟刪先更新相關家庭時間戳再清空配偶與親子關聯；頭像／生活照以 Data URL 存本頁 | 替換；測試覆蓋新增、別名清空、圖片簽章、頭像／照片、軟刪時間戳與排版持久化清理 |
| `search_persons` | SQLite FTS5＋LIKE fallback | 已授權圖欄位掃描（姓名、別名／字號、房支、地點、傳記等） | 替換；測試姓名、字號、房支、空查詢；FTS5 分詞差異不宣稱相同 |
| `preview_avatar_file`／`preview_image_file` | 桌面路徑讀圖 | 改用瀏覽器檔案選擇＋FileReader；IPC 路徑指令拒絕 | 替換；不傳任意檔案路徑 |
| `get_media_data_url` | 桌面媒體目錄 | 本頁 Data URL 對照表；缺資源回「媒體資源不可用」 | 替換；測試頭像讀回 |
| `create_family`／`update_family`／`add_quick_relation`／`link_child`／`unlink_child` | SQLite | 合成記憶體移植（父母／配偶／子女／同輩） | 替換；測試配偶、子女、世代字輩、血緣家庭優先與「新親」收養語意 |
| `create_event`／`update_event`／`delete_event` | SQLite | 合成記憶體 | 替換；測試新增與刪除 |
| `compute_kinship` | Rust BFS／關係表 | TS 移植 BFS／關係表 | 共用 UI、替換演算法；測試曾祖父／曾孫與嗣親標示；桌面實機逐項對照待補 |
| `validate_genealogy` | Rust 體檢 | TS 移植體檢 | 共用 UI、替換演算法；測試種子無錯誤／循環偵測；桌面實機逐項對照待補 |
| `export_gedcom_to_path`／`import_gedcom_from_path` | 桌面路徑 GEDCOM 7.0 匯出／匯入 | 瀏覽器只提供下載 `.ged`（`exportGedcomText`）；GEDCOM 匯入不提供 | 匯出替換（測試內容）；匯入桌面限定（UI 明示） |
| `export_gdz_to_path`／`import_gdz_from_path` | 桌面 `.gdz` 含媒體包 | 不提供；UI 明示桌面限定，transport 拒絕 | 桌面限定；測試拒絕 |
| `export_snapshot_zip`／`restore_snapshot_zip` | 桌面 `.rootloom.zip`（SHA-256 清單＋媒體） | 不提供；改為下載／選檔恢復 **JSON 合成示範快照**（不含媒體二進位與懸空媒體參照、格式不同、不互通） | 桌面限定；JSON 為明示替代，不宣稱 ZIP 對等；測試 round-trip、媒體排除、匯入正規化與驗證成功後清舊媒體 |
| `write_binary_file` | 桌面路徑寫入 | 不提供；SVG／PNG／GED／JSON 以下載 Blob 觸發 | 替換（下載）；路徑指令桌面限定 |
| `get_sync_status`／`save_sync_config`／`set_sync_secret`／`clear_sync_secret`／`test_sync_connection`／`run_sync_now` | 同步中心與系統 keychain | 不提供；入口與視窗隱藏，transport 全部拒絕，store 不輪詢同步狀態 | 桌面限定；測試拒絕 sync/secret |
| `start_oauth_pkce`／`start_github_device_flow`／`poll_github_device_flow` | 桌面 OAuth／裝置流程 | 不提供；transport 拒絕 | 桌面限定 |
| 世系圖（hourglass／pagoda）、扇形圖、歐式／蘇式譜表、時間軸 | 既有 React／D3 元件與版面 | **共用同一元件與版面**，未改方向／排版演算法 | 共用；既有測試通過；Chrome／Safari／手機與桌面截圖逐項對照待驗 |
| 焦點、縮放、平移、收合、每視圖本機拖移 | 既有畫布＋`manualPositionsByView` | 共用；額外以 `localStorage` 保存此瀏覽器的每視圖手動排版 | 共用＋瀏覽器本機保存；拖曳逐幀更新／放開寫入沿用既有 store |
| 抽屜編輯（檔案、親屬、事件）與錯誤提示 | 共用 UI | 共用 UI；編輯走合成傳輸；檔案選擇／下載錯誤與桌面限定訊息為瀏覽器可讀文案 | 共用 UI、替換傳輸；待實機瀏覽器操作對照 |
| 匯出 SVG／PNG、列印譜表 PDF | 既有序列化與列印 | 共用序列化；瀏覽器以下載 Blob 取代桌面另存對話框；列印用瀏覽器 `window.print()` | 替換檔案輸出；未改 `canvasExport` 嵌入頭像之演算法（頭像授權嵌入屬後續照片階段） |

## 可執行檢查與實際輸出

在 repo 根目錄執行：

```text
$ pnpm typecheck
[exit code: 0]

$ pnpm test
 ✓ src/lib/canvasExport.test.ts (2 tests)
 ✓ src/lib/syncHelpers.test.ts (3 tests)
 ✓ src/lib/traditionalLayout.test.ts (1 tests)
 ✓ src/canvas/layout/fanLayout.test.ts (2 tests)
 ✓ src/lib/fuzzyDateParser.test.ts (6 tests)
 ✓ src/canvas/layout/dagLayout.test.ts (11 tests)
 ✓ src/lib/browserFiles.test.ts (2 tests)
 ✓ src/lib/ipcRuntime.test.ts (2 tests)
 ✓ src/lib/browserTransport.test.ts (11 tests)
 ✓ src/store/useGenealogyStore.test.ts (2 tests)
 Test Files  10 passed (10)
      Tests  42 passed (42)
[exit code: 0]

$ pnpm build:web && pnpm smoke:phase1
dist-web/index.html                   0.42 kB
dist-web/assets/index-vzSSNkmv.css   37.34 kB
dist-web/assets/index-DR6GT1wD.js   573.20 kB
Phase 1 web smoke passed: /rootloom/ single entry, assets, 404 semantics, synthetic fixture bundle
[exit code: 0]
```

`pnpm smoke:phase1` 驗證：`/rootloom?fixture=1` → 308 `/rootloom/?fixture=1`；`/` → 404；`/rootloom/` → 200 HTML 且引用 `/rootloom/assets/*.js`、HTML 無外部 `http(s)://`；該 JS 資產 200 且含虛構種子字串（`江南林氏`／`demo-p-17`／`虛構示範`）；`/rootloom/nested/deep` → 404；`/rootloom/?fixture=1` 與 `/rootloom/` 同一 HTML；另確認缺少 `dist-web/index.html` 時 `serve:web` 伺服器建立即明確錯誤。`dist-web/` 已加入 `.gitignore`。本機可另以 `pnpm serve:web` 啟動 `http://127.0.0.1:4173/rootloom/` 手動檢視。

單元測試（`src/lib/browserTransport.test.ts` 等）覆蓋：Rust 種子形狀（21/9/12/6、`heir_in`、widowed、農曆）、搜尋、稱謂（含嗣親）、體檢與循環、編輯／快捷關係／事件／頭像與生活照、血緣家庭優先與「新親」收養、圖片簽章（PNG／JPEG／GIF／WebP）、刪除家庭時間戳、桌面限定拒絕、GEDCOM 匯出、JSON 快照 round-trip 與錯誤格式、媒體排除／匯入正規化／舊媒體清除、瀏覽器 IPC 延遲初始化（桌面不建構合成種子）、排版持久化清理與 scoped localStorage 鍵。測試僅使用合成資料，未讀真實 vault。

### 舊版輸出紀錄（修正前保留供對照）

```text
$ pnpm typecheck
[exit code: 0]

$ pnpm test
 ✓ src/lib/canvasExport.test.ts (2 tests)
 ✓ src/lib/syncHelpers.test.ts (3 tests)
 ✓ src/lib/traditionalLayout.test.ts (1 tests)
 ✓ src/canvas/layout/fanLayout.test.ts (2 tests)
 ✓ src/lib/fuzzyDateParser.test.ts (6 tests)
 ✓ src/canvas/layout/dagLayout.test.ts (11 tests)
 ✓ src/lib/browserTransport.test.ts (7 tests)
 Test Files  7 passed (7)
      Tests  32 passed (32)
[exit code: 0]

$ pnpm build:web && pnpm smoke:phase1
dist-web/index.html                   0.42 kB
dist-web/assets/index-vzSSNkmv.css   37.34 kB
dist-web/assets/index-CZnTS-Tl.js   571.89 kB
Phase 1 web smoke passed: /rootloom/ single entry, assets, 404 semantics, synthetic fixture bundle
[exit code: 0]
```

## 明確差異與待驗（不宣稱對等）

1. **本輪修正未部署或操作任何 CloudBase 環境**；`dist-web/` 只是本機建置產物，單一 `/rootloom/` 路徑與 404 語意由本機 `scripts/serve-web.mjs` 模擬 Phase 0 觀測結果，實際 CloudBase 靜態託管、系統網址提示頁、微信／一般瀏覽器、工作階段仍待外部驗證。
2. **瀏覽器編輯僅存在目前分頁記憶體**，重新整理回到內建虛構種子；只有手動排版存在該瀏覽器 `localStorage`。未做雲端資料庫、帳號、成員、修訂或多人協作（屬 Phase 2–3）。
3. **瀏覽器檔案互通未達桌面等價**：只支援 GEDCOM 匯出、SVG／PNG 下載與 JSON 示範快照；不支援 GEDCOM/GDZ 匯入、GDZ 匯出、`.rootloom.zip` 快照、桌面路徑寫入。JSON 快照不含媒體二進位與媒體中繼資料，匯入時正規化掉不存在的頭像／生活照參照，且格式與桌面 ZIP 不同。桌面完整快照與媒體遷移仍以桌面流程為準。
4. **演算法對照尚未做桌面 vs 瀏覽器實機差分**：稱謂／體檢／搜尋由 Rust 移植並以同一虛構種子寫單元測試，但尚未以桌面實際輸出逐案例比對全部稱謂與體檢訊息；FTS5 與欄位掃描在分詞／排序上可能有差異。完成實機逐項對照前不宣稱完全一致。
5. **畫面與裝置實測待補**：本輪修正未重新啟用 Chrome／Safari／手機實機或截圖對照；Codex 第一輪已於 Chrome 操作 6 種檢視模式與虛構編輯，沿用既有 React／D3 元件與版面，本輪 42 項測試通過，但 tree hourglass／pagoda、fan、traditional 歐／蘇式、timeline 與抽屜操作的實際視覺／觸控／截字仍待人工逐項驗收。
6. **頭像匯出嵌入**：既有 `canvasExport.ts` 行為保留未擴充；本輪瀏覽器示範尚未新增頭像資料嵌入 SVG／PNG 的後續工作（依計劃屬照片階段再驗）。
7. **未發送桌面通知、未執行 git commit/push、未設定雲端認證、未使用任何真實資料或付費服務。**

## Codex 獨立驗證（第一輪）

- 重新執行型別檢查、32 項 Vitest、Web 建置與靜態 smoke，全數通過。Vite 報告 JS 主檔 571.89 kB（gzip 171.45 kB）並有體積提示。
- 隔離桌面測試以 Tauri 設定覆蓋 app identifier 為 `com.rootloom.phase1.qa`，編譯成功並在新的 app data 目錄建立內建種子。以唯讀 SQLite 與瀏覽器種子比對人物姓名、性別、世代共 **21** 筆、家庭／配偶及關係類型 **9** 筆、親子／類型與排行 **12** 筆，逐項相符（21/9/12 對照一致）；尚無畫面像素或所有稱謂的對照。
- Chrome 實際載入本機單入口，看到 21 位成員和示範提示，並逐一操作 **6 種檢視模式**：世系圖沙漏（hourglass）、世系圖寶塔（pagoda）、扇形圖、歐式譜表、蘇式譜表及時間軸。新增虛構人物後改名，畫面顯示新姓名與儲存成功（虛構編輯成功）。尚未進行 Safari、手機與跨網路操作。
- CloudBase 上海體驗環境的原空目錄 `/rootloom/` 已部署三個 Web 建置檔，且**僅部署合成示範建置與虛構資料**（21 人示範種子，無真實族譜資料）。Chrome 實際載入 21 人、示範標章及世系圖，重新整理通過。獨立測試副本與原有小網站的根設定分開。本階段仍僅分頁內編輯；本輪修正未再執行任何雲端操作。

## Phase 1 Fix 1（RED 修正與回歸）

- 快捷新增：`browserTransport` 的父母／同輩選擇家庭時生物學關係優先於更新時間與 `heir_in`；對已滿的生物學家庭新增「新親」並建立 `adopted` 親子關聯，對齊 `repository.rs`。
- JSON 示範快照：匯出省略懸空媒體參照與媒體中繼資料；匯入清除不存在的媒體參照／中繼資料並通過驗證後，才清空舊的記憶體媒體；失敗的匯入不影響現有資料與媒體。瀏覽器選圖以 PNG／JPEG／GIF／WebP 檔頭簽章檢查（對齊 `db/media.rs`），無新增依賴。
- 刪除與排版：軟刪先更新相關家庭 `updatedAt` 再清空配偶 ID；刪除人物後同步清理並持久化 `manualPositionsByView`；快照還原清除不可用排版與對應 `localStorage` 鍵，且只清 scoped 鍵、保留其他鍵。
- 啟動防護：`serve:web` 於 `dist-web/index.html` 缺失時啟動即明確失敗；`browserTransport` 改為延遲初始化 Proxy，桌面執行期不建構瀏覽器合成種子。
- 本輪已重新執行 `pnpm typecheck`、`pnpm test`（10 檔／42 項通過）、`pnpm build:web`、`pnpm smoke:phase1` 全數通過。未執行雲端操作、未提交／推送 git、未發送通知、未讀取或使用真實資料。

### 第二輪紅燈後的程式碼收斂

小A已確認上一輪功能缺陷修復，第二輪紅燈針對重複程式。Codex 移出 Phase 0 已被替代的本機交易實作及伺服器，保留可部署的 SCF 版本、6 項對應測試、現有 Web smoke。瀏覽器 fixture 改成同一份資料的靜態 JSON 與 structuredClone，無手動建構程序，21/9/12/6 與字輩詩納入測試。桌面 seed.rs 原樣保留。桌面路徑指令由同一拒絕函式處理，分支直接選擇 transport，無 Proxy 或無用桌面端瀏覽器 API。姓名格式、Base64 解碼、媒體快取清除共用既有程式。未新增依賴。壓縮後 Web JS 由 171.79 kB 變為 171.99 kB，資料常值重複造成未壓縮大小增加，待 Phase 2 核對實際載入量。

小A第三輪 `GREEN_PHASE_1`。放行 Phase 2 虛構資料開發，後續核對 Web 實際載入量。
