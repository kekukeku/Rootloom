# Rootloom（溯脈）macOS 安裝與建置報告

- **安裝時間**：2026-12-30（Asia/Taipei, UTC+8）
- **執行代理**：Antigravity（小A）
- **目標專案**：[https://github.com/phantom9999/Rootloom](https://github.com/phantom9999/Rootloom)
- **本機儲存庫路徑**：`/Users/kevinkuo/Library/Mobile Documents/com~apple~CloudDocs/Documents/Github project/Rootloom`

---

## 1. 環境預檢結果（Preflight）

| 檢查項目 | 指令 | 預檢結果 | 狀態 |
| --- | --- | --- | --- |
| CPU 架構 | `uname -m` | `arm64`（Apple Silicon） | 通過 |
| 可用磁碟空間（安裝前） | `df -h /` | `93Gi` 可用（總容量 `460Gi`，遠高於 10 GB 門檻） | 通過 |
| Node.js | `node -v` | `v22.23.1`（符合 `>= 20` 需求） | 已就緒 |
| Xcode Command Line Tools | `xcode-select -p` | `/Library/Developer/CommandLineTools`（Apple clang `21.0.0`） | 已就緒 |
| pnpm / Corepack | `pnpm -v` / `corepack -v` | 預檢時未在 `~/.local/bin` 啟用（Node 內建 `corepack 0.34.6` 位於 `~/.hermes/node/bin/corepack`） | 需啟用 |
| Rust / Cargo | `rustc -V` | 預檢時未安裝（`~/.cargo/bin` 不存在） | 需安裝 |

---

## 2. 工具鏈安裝與版本（Toolchain Versions Installed）

未安裝 Homebrew 或任何額外未要求之套件；所有開發工具鏈完整保留供後續修改開發使用：

- **Corepack**：`0.34.6`（連結至 `/Users/kevinkuo/.local/bin/corepack`）
- **pnpm**：`12.31.0`（透過 `corepack enable --install-directory ~/.local/bin pnpm` 與 `corepack prepare pnpm@latest --activate` 啟用）
- **Rustup**：`rustup 1.29.4 (373310ae7 2026-12-15)`（以官方 `https://sh.rustup.rs` 搭配 `--profile default` 安裝，並自動寫入 `~/.zshenv` 載入 `$HOME/.cargo/env`）
- **Rust 編譯器（rustc）**：`rustc 1.101.0 (4fe83d837 2026-12-22)`（`stable-aarch64-apple-darwin`）
- **Cargo**：`cargo 1.101.0 (6b5fa4792 2026-12-16)`
- **Rustfmt**：`rustfmt 1.12.0-stable (4fe83d837d 2026-12-22)`
- **Clippy**：`clippy 0.1.101 (4fe83d837d 2026-12-22)`

---

## 3. 儲存庫複製資訊（Repository Clone）

- **遠端來源**：`https://github.com/phantom9999/Rootloom`
- **本機路徑**：`/Users/kevinkuo/Library/Mobile Documents/com~apple~CloudDocs/Documents/Github project/Rootloom`
- **HEAD Commit Hash**：`a5d0dc87d6356cf8c7b523f72759122929945b46`
- **Commit 摘要**：`ci: build macOS arm64 only`（2026-12-27 21:51:36 +0800）
- **原始碼完整性**：未修改任何應用程式原始碼，未執行 commit / push / deploy。

---

## 4. 相依安裝與建置結果（Build Result）

1. **前端相依套件安裝（`pnpm install`）**
   - 使用 `pnpm v12.31.0` 安裝完成，共解析並加入 `195` 個套件（耗時 `15.5s`），並建置 `esbuild@0.25.12`。
2. **前端編譯與 Tauri 發行版打包（`pnpm tauri build`）**
   - 前端 `tsc --noEmit && vite build`（Vite `v6.4.6`）：1,663 個模組轉換成功（耗時 `962ms`），產出 `dist/index.html`（0.41 kB）、`dist/assets/index-DsDtOCn8.css`（35.49 kB）、`dist/assets/index-IKErZ5Ey.js`（479.25 kB）。
   - Rust 後端 `release` 最佳化編譯（含 `tauri v2.13.1`、`wry v0.58.2`、`rusqlite v0.32.1` bundled SQLite 等）：編譯成功（耗時 `1m 42s`）。
   - 打包產物：
     - `src-tauri/target/release/bundle/macos/Rootloom.app`（`17.01 MiB`，Mach-O 64-bit executable `arm64`，adhoc linker-signed）
     - `src-tauri/target/release/bundle/dmg/Rootloom_0.1.0_aarch64.dmg`（`5.72 MiB`）

---

## 5. 應用程式安裝與啟動驗證（Installation & Launch Verification）

- **安裝路徑**：`/Applications/Rootloom.app`
  - 執行檔：`/Applications/Rootloom.app/Contents/MacOS/rootloom`（`Mach-O 64-bit executable arm64`，`17,782,448` bytes）
  - Bundle Identifier：`com.rootloom.app`（Product Name：`Rootloom`，Version：`0.1.0`）
- **常駐執行狀態驗證**：
  - 以 `open /Applications/Rootloom.app` 啟動並保持開啟供使用者直接使用。
  - `ps` 與 `lsappinfo` 實測驗證：
    - `PID`：`72838`（`PPID = 1`，常駐執行中，RSS 約 `97.4 MB`）
    - `lsappinfo`：`bundleID="com.rootloom.app"`、`bundle path="/Applications/Rootloom.app"`
- **首次啟動內建範例族譜載入驗證**：
  - 應用程式已自動建立本地資料目錄 `/Users/kevinkuo/Library/Application Support/com.rootloom.app/vault/` 與 SQLite WAL 資料庫 `rootloom.db`（含 `rootloom.db-wal`、`rootloom.db-shm` 及 `assets/`）。
  - 以唯讀模式查詢 `rootloom.db` 實證已載入內建範例族譜：
    - `genealogy_meta`：`family_name = "江南林氏"`、`hall_name = "崇本堂"`、`ancestral_home = "江苏苏州吴县"`、`generation_poem = "德泽延绵世，忠孝传家远"`
    - `persons`（未刪除）：`21` 筆
    - `families`（未刪除）：`9` 筆
    - `family_children`：`12` 筆
    - `events`：`6` 筆

---

## 6. 目錄與產物大小統計（Size Report）

保留所有開發工具鏈、快取與建置目錄，實測 `du -sh` 結果如下：

| 路徑 | `du -sh` 大小 | 保留狀態 |
| --- | --- | --- |
| `/Users/kevinkuo/.rustup` | `1.3G` | 已保留（含 `rustfmt`、`clippy`） |
| `/Users/kevinkuo/.cargo` | `258M` | 已保留（含 Cargo binary 與 crates 快取） |
| `.../Rootloom/node_modules` | `163M` | 已保留 |
| `.../Rootloom/src-tauri/target` | `1.0G` | 已保留 |
| `/Applications/Rootloom.app` | `17M` | 已安裝並保持開啟 |

- **安裝後系統可用磁碟空間（`df -h /`）**：`90Gi` 可用。
