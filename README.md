# 溯脈 · Rootloom

**溯脈（Rootloom）** 是一款本地優先（Local-First）、支援自帶多雲端儲存（BYOS）與中西兼顧專業體驗的跨平臺桌面端視覺化族譜軟體。

## 核心理念

1. **本地優先（Local-First）**：完全離線可用，基於 SQLite（`WAL` 模式 + `FTS5` 全文檢索）實現毫秒級回應，媒體附件以 SHA-256 內容定址儲存於本地 `assets/` 目錄。
2. **自帶多雲端儲存（BYOS）**：內建統一的 `StorageAdapter` 同步抽象層，支援 **本地目錄 / iCloud / Syncthing**、**GitHub 私有儲存庫**、**Google Drive**、**Microsoft OneDrive**，並預留 WebDAV / S3 擴充介面。憑證託管於系統原生鑰匙圈，可選用 **Argon2id + AES-256-GCM** 端到端加密。
3. **中西兼顧的專業族譜體驗**：相容國際 **GEDCOM 7.0**（及 5.5.1 讀取）標準，深度支援中式字輩詩、公曆／農曆與模糊年號日期、再婚／過繼入嗣、扇形祖先圖、歐式五世橫行表與蘇式垂珠體列印級譜表。

## 技術架構

| 層級 | 技術選型 |
| --- | --- |
| 桌面框架 | Tauri v2（Rust 後端 + WebView 前端） |
| 前端框架 | React 19 + TypeScript（嚴格模式、零 `any`）+ Vite 6 + Tailwind CSS v4 |
| 狀態與圖示 | Zustand + Lucide Icons |
| 視覺化引擎 | D3.js（React 管狀態 + Ref 移交 SVG 畫布給 D3）+ 純 TS DAG / 扇形佈局演算法 |
| 本地儲存 | `rusqlite`（SQLite WAL + FTS5 CJK 分詞索引）+ SHA-256 內容定址 `assets/` |
| 多雲端同步 | `StorageAdapter` Trait、`reqwest`（rustls）、`keyring`、`argon2` + `aes-gcm` |
| 資料互通 | GEDCOM 7.0 / 5.5.1 編解碼、`.gdz` / `.rootloom.zip`（`zip` crate） |

## 快速開始

### 環境需求

- Node.js ≥ 20 與 pnpm
- Rust / Cargo（1.78+，目前建置已透過 Rust 1.100.1 驗證）
- macOS Xcode Command Line Tools（Windows 需 WebView2，Linux 需 WebKitGTK）

### 常用指令

```bash
# 安裝前端相依套件
pnpm install

# 啟動 Tauri 桌面開發環境
pnpm tauri dev

# 型別檢查、前端單元測試與正式環境建置
pnpm typecheck
pnpm test
pnpm build

# Rust 後端單元測試與靜態檢查
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml

# 打包跨平臺桌面發行版
pnpm tauri build
```

> 首次啟動會自動載入內建的四世書香世家範例資料 **「江南林氏 · 崇本堂」**（21 人、9 個家庭單元，含再婚、過繼入嗣、農曆與模糊日期及家族大事記），可在頂部工具列下拉選單中隨時新建空白族譜或重新載入範例。

## 文件索引

| 文件 | 內容簡介 |
| --- | --- |
| [系統架構與 IPC 設計](docs/architecture.md) | 前後端分層架構圖、目錄結構、React ↔ D3 繪製邊界與完整 IPC 指令清單 |
| [領域資料模型與儲存設計](docs/data-model.md) | INDI + FAM 雙實體關聯模型、ER 圖、SQLite 資料表結構、`FlexDate` 與 FTS5 分詞 |
| [多雲端同步協定與安全加密](docs/sync-and-security.md) | 規範目錄協定、三方欄位合併、E2EE 加密格式、鑰匙圈管理與四大雲端來源設定指南 |
| [GEDCOM 互通與匯出備份](docs/gedcom-and-export.md) | GEDCOM 7.0 / 5.5.1 擴充標籤對應、高畫質 PNG/SVG/PDF 匯出與 `.rootloom.zip` 快照 |
| [使用者指南](docs/user-guide.md) | 互動世系圖、扇形圖、歐／蘇式譜表、時間軸、農曆模糊日期與智慧體檢操作說明 |
| [開發與測試指南](docs/development.md) | 環境建置、測試清單（17 項 Rust + 20 項前端）、編碼規範與擴充指引 |

## 授權條款

請參閱 [LICENSE](LICENSE)。
